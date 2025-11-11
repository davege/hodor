// index.js (CommonJS, Node 22.x)
const { default: Resolver } = require('@forge/resolver');
const api = require('@forge/api');
const { requestJira, route, storage, webTrigger } = api;
const crypto = require('crypto');

// Używaj process.env zamiast @forge/runtime env
async function getVar(name) {
  return process.env[name];
}

async function getTenantWebhookUrl() {
  const triggers = await webTrigger.list();
  const t = triggers.find(t => t.key === 'github-webhook');
  if (!t?.url) throw new Error('No webtrigger URL for github-webhook');
  return t.url;
}

async function ghReqWithInstallation(installationId, path, init={}) {
  const token = await getInstallationToken(installationId);
  const res = await api.fetch(`https://api.github.com${path}`, {
    method: init.method || 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'forge-pr-gate',
      'Content-Type': 'application/json'
    },
    body: init.body ? JSON.stringify(init.body) : undefined
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status} ${path}`);
  return res.status === 204 ? null : res.json();
}

async function ensureRepoWebhook(installationId, owner, repo, targetUrl, secret) {
  const hooks = await ghReqWithInstallation(installationId, `/repos/${owner}/${repo}/hooks?per_page=100`);
  const existing = (hooks || []).find(h => h.config?.url === targetUrl);

  const desired = {
    name: 'web',
    active: true,
    events: ['pull_request', 'pull_request_review', 'check_suite', 'status'],
    config: {
      url: targetUrl,
      content_type: 'json',
      insecure_ssl: '0',
      secret: secret || undefined
    }
  };

  if (existing) {
    await ghReqWithInstallation(installationId, `/repos/${owner}/${repo}/hooks/${existing.id}`, {
      method: 'PATCH',
      body: {
        active: true,
        events: desired.events,
        config: desired.config
      }
    });
    return { created: false, id: existing.id };
  } else {
    const created = await ghReqWithInstallation(installationId, `/repos/${owner}/${repo}/hooks`, {
      method: 'POST',
      body: desired
    });
    return { created: true, id: created.id };
  }
}

/* ---------------- Jira helpers ---------------- */

const ISSUE_KEY_REGEX = /\b[A-Z][A-Z0-9]+-\d+\b/g;
const resolver = new Resolver();

async function getIssueKeyFromText(text) {
  const m = text ? text.match(ISSUE_KEY_REGEX) : null;
  return m ? m[0] : null;
}

async function setGate(issueKey, gate) {
  if (!issueKey) return;
  await requestJira(route`/rest/api/3/issue/${issueKey}/properties/pr-gate`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(gate),
  });
}

async function getGate(issueKey) {
  if (!issueKey) return null;
  const r = await requestJira(route`/rest/api/3/issue/${issueKey}/properties/pr-gate`);
  if (r.status === 200) return (await r.json()).value;
  return null;
}

/* ---------------- GitHub App auth ---------------- */
async function getAppConfig() {
  const appId   = await getVar('GITHUB_APP_ID');
  const appSlug = await getVar('GITHUB_APP_SLUG');
  const pem     = await getVar('GITHUB_APP_PRIVATE_KEY');

  if (!appId || !appSlug || !pem) {
    throw new Error('Missing GitHub App secrets (GITHUB_APP_ID / GITHUB_APP_SLUG / GITHUB_APP_PRIVATE_KEY).');
  }
  return { appId, appSlug, pem };
}

function signAppJwt(appId, pem) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId })).toString('base64url');
  const toSign = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(toSign);
  const signature = signer.sign(pem, 'base64url');
  return `${toSign}.${signature}`;
}

async function getInstallationToken(installationId) {
  const { appId, pem } = await getAppConfig();
  const jwt = signAppJwt(appId, pem);
  const res = await api.fetch(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'forge-pr-gate'
    }
  });
  if (!res.ok) throw new Error(`getInstallationToken failed: ${res.status}`);
  const json = await res.json();
  return json.token;
}

async function ghFetchWithToken(token, path) {
  const res = await api.fetch(`https://api.github.com${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'forge-pr-gate'
    }
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status} ${path}`);
  return res.json();
}

/* ---------------- Compute "gate" from GH data ---------------- */

function computeGate(state) {
  const issues = [];
  if (state.openCount > 0) issues.push(`Open PRs: ${state.openCount}`);
  if (state.approvals < state.requiredApprovals) issues.push(`Approvals ${state.approvals}/${state.requiredApprovals}`);
  if (state.ciStatus !== 'passed') issues.push(`CI: ${state.ciStatus}`);
  const ok = issues.length === 0;
  return { ok, summary: ok ? 'READY' : 'BLOCKED', issues };
}

async function buildGateForIssueWithToken(issueKey, token) {
  const q = encodeURIComponent(`${issueKey} type:pr state:open`);
  const search = await ghFetchWithToken(token, `/search/issues?q=${q}`);
  const openItems = search.items || [];

  let approvals = 0;
  let requiredApprovals = 1;
  let ciStatus = 'unknown';
  const branchNames = [];
  const prNumbers = [];
  let oldest;

  for (const it of openItems) {
    const prUrl = it.pull_request?.url;
    if (!prUrl) continue;
    const m = prUrl.match(/repos\/(.+?)\/(.+?)\/pulls\/(\d+)/);
    if (!m) continue;
    const [, owner, repo, numStr] = m;
    const num = parseInt(numStr, 10);
    prNumbers.push(num);

    const pr   = await ghFetchWithToken(token, `/repos/${owner}/${repo}/pulls/${num}`);
    const revs = await ghFetchWithToken(token, `/repos/${owner}/${repo}/pulls/${num}/reviews`);

    const approvers = new Set();
    for (const r of revs) if (r.state === 'APPROVED' && r.user?.login) approvers.add(r.user.login);
    approvals += approvers.size;

    try {
      const rules = await ghFetchWithToken(token, `/repos/${owner}/${repo}/branches/${pr.base.ref}/protection`);
      const req = rules.required_pull_request_reviews?.required_approving_review_count;
      requiredApprovals = Math.max(requiredApprovals, req || 1);
    } catch (_) {}

    try {
      const checks = await ghFetchWithToken(token, `/repos/${owner}/${repo}/commits/${pr.head.sha}/status`);
      const s = checks?.state;
      ciStatus = s === 'success' ? 'passed' : s === 'failure' ? 'failed' : 'pending';
    } catch (_) {}

    if (pr?.head?.ref) branchNames.push(pr.head.ref);
    if (!oldest || new Date(it.created_at) < new Date(oldest)) oldest = it.created_at;
  }

  return {
    openCount: openItems.length,
    approvals,
    requiredApprovals,
    ciStatus,
    oldestOpenPrCreatedAt: oldest,
    branchNames,
    prNumbers,
  };
}

/* ---------------- Resolver API (UI + validator) ---------------- */

resolver.define('getGate', async (req) => {
  const issueKey = req.payload?.issueKey;
  return await getGate(issueKey);
});

resolver.define('validateTransition', async (req) => {
  const issueKey = req.payload?.issueKey || req.payload?.issueIdOrKey || req.payload?.issue?.key;
  const gate = await getGate(issueKey);
  if (!gate) return { valid: true };
  const v = gate.verdict || {};
  return v.ok ? { valid: true } : { valid: false, message: `PR Gate: ${v.issues?.join(' • ')}` };
});

/* -------- Admin: GitHub App connect + status + test -------- */

resolver.define('github_beginInstall', async () => {
  const { appSlug } = await getAppConfig();
  const state = Buffer.from(JSON.stringify({ ts: Date.now() })).toString('base64url');
  const url = `https://github.com/apps/${appSlug}/installations/new?state=${state}`;
  return { url };
});

resolver.define('github_status', async () => {
  const id = await storage.get('GITHUB_INSTALLATION_ID');
  return { connected: !!id, installationId: id || null };
});

resolver.define('settings_testGithubApp', async () => {
  const id = await storage.get('GITHUB_INSTALLATION_ID');
  if (!id) return { ok: false, error: 'No installation' };
  const token = await getInstallationToken(id);
  const res = await api.fetch('https://api.github.com/rate_limit', {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'forge-pr-gate' }
  });
  if (!res.ok) return { ok: false, error: `GitHub API ${res.status}` };
  const json = await res.json();
  return { ok: true, core: json?.resources?.core };
});

/* -------- Admin: repo picker (per installation) -------- */

async function ghAppFetch(installationId, path) {
  const token = await getInstallationToken(installationId);
  return ghFetchWithToken(token, path);
}

resolver.define('github_listRepos', async () => {
  const installationId = await storage.get('GITHUB_INSTALLATION_ID');
  if (!installationId) return { repos: [], selected: [] };
  const data = await ghAppFetch(installationId, '/installation/repositories?per_page=100');
  const repos = (data.repositories || []).map(r => ({
    id: r.id, name: r.name, full_name: r.full_name, private: r.private
  }));
  const selected = (await storage.get('GITHUB_SELECTED_REPO_IDS')) || [];
  return { repos, selected };
});

resolver.define('github_saveRepos', async (req) => {
  const { repoIds } = req.payload || {};
  const arr = Array.isArray(repoIds) ? repoIds.map(Number).filter(Boolean) : [];

  await storage.set('GITHUB_SELECTED_REPO_IDS', arr);

  const installationId = await storage.get('GITHUB_INSTALLATION_ID');
  if (!installationId) return { ok: false, error: 'Not connected to GitHub App' };

  const targetUrl = await getTenantWebhookUrl();

  // Generuj sekret per-tenant jeśli nie istnieje
  let secret = await storage.getSecret('TENANT_WEBHOOK_SECRET');
  if (!secret) {
    secret = crypto.randomBytes(32).toString('hex');
    await storage.setSecret('TENANT_WEBHOOK_SECRET', secret);
  }

  const data = await ghAppFetch(installationId, '/installation/repositories?per_page=100');
  const byId = new Map((data.repositories || []).map(r => [r.id, r]));
  const chosen = arr.map(id => byId.get(id)).filter(Boolean);

  const results = [];
  for (const r of chosen) {
    const [owner, repo] = r.full_name.split('/');
    const res = await ensureRepoWebhook(installationId, owner, repo, targetUrl, secret);
    results.push({ id: r.id, full_name: r.full_name, ...res });
  }

  return { ok: true, count: arr.length, hooks: results };
});

/* ---------------- Webtrigger handler (unified) ---------------- */

async function webtriggerHandler(event, context) {
  try {
    const ghEvent = event.headers && event.headers['x-github-event'];
    
    if (ghEvent) {
      // Webhook od GitHub - weryfikuj podpis
      const sig = event.headers['x-hub-signature-256'] || '';
      const body = event.body || '';
      
      // Pobierz sekret per-tenant
      const tenantSecret = await storage.getSecret('TENANT_WEBHOOK_SECRET');
      if (!tenantSecret) {
        console.error('No TENANT_WEBHOOK_SECRET - configure repos first');
        return { statusCode: 401, body: 'no tenant webhook secret configured' };
      }

      const expected = 'sha256=' + crypto.createHmac('sha256', tenantSecret).update(body).digest('hex');
      const ok = (() => {
        const A = Buffer.from(sig || '');
        const B = Buffer.from(expected || '');
        return A.length === B.length && crypto.timingSafeEqual(A, B);
      })();
      
      if (!ok) {
        console.error('Invalid webhook signature');
        return { statusCode: 401, body: 'invalid signature' };
      }

      const payload = JSON.parse(body);
      const installationId = payload.installation?.id;
      if (!installationId) return { statusCode: 204 };

      // Filtr repo (picker)
      const repoId = payload.repository?.id;
      const selected = (await storage.get('GITHUB_SELECTED_REPO_IDS')) || [];
      if (selected.length > 0 && repoId && !selected.includes(repoId)) {
        return { statusCode: 204 };
      }

      // Klucz Jiry z tytułu/brancha
      const title   = payload.pull_request?.title || payload.issue?.title || '';
      const headRef = payload.pull_request?.head?.ref || '';
      const text    = `${title} ${headRef}`;
      const issueKey = await getIssueKeyFromText(text);
      if (!issueKey) return { statusCode: 204 };

      // Token instalacyjny + wyliczenie "gate"
      const token = await getInstallationToken(installationId);
      const state = await buildGateForIssueWithToken(issueKey, token);
      const gate  = Object.assign({}, state, { verdict: computeGate(state) });
      await setGate(issueKey, gate);

      return { statusCode: 200 };
    }

    // Callback po instalacji GitHub App (Setup URL)
    const qs = event.queryString || '';
    const params = Object.fromEntries(new URLSearchParams(qs));
    if (params.installation_id) {
      await storage.set('GITHUB_INSTALLATION_ID', params.installation_id);
      return {
        statusCode: 200,
        headers: { 'content-type': 'text/html' },
        body: `<html><body style="font-family:system-ui;padding:24px">
          <h2>GitHub connected ✅</h2>
          <p>Installation ID: ${params.installation_id}</p>
          <p>You can close this tab and return to Jira.</p>
        </body></html>`
      };
    }

    return { statusCode: 204 };
  } catch (e) {
    console.error('webtrigger error', e);
    return { statusCode: 500, body: String(e?.message || e) };
  }
};

exports.handler = resolver.getDefinitions();