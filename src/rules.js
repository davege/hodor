const ISSUE_KEY_REGEX = /\b[A-Z][A-Z0-9]+-\d+\b/g; // e.g. PROJ-123

function computeGate(state) {
  const issues = [];

  if (state.openCount > 0) issues.push(`Open PRs: ${state.openCount}`);
  if (state.approvals < state.requiredApprovals) {
    issues.push(`Approvals ${state.approvals}/${state.requiredApprovals}`);
  }
  if (state.ciStatus !== 'passed') issues.push(`CI: ${state.ciStatus}`);

  const ok = issues.length === 0;
  const summary = ok ? 'READY' : 'BLOCKED';

  return { ok, summary, issues };
}

module.exports = { ISSUE_KEY_REGEX, computeGate };
