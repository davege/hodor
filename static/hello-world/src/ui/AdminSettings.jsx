import React, { useEffect, useState } from "react";
import { invoke } from "@forge/bridge";

function AdminSettings() {
  const [status, setStatus] = useState({ connected: false, installationId: null });
  const [out, setOut] = useState("");
  const [installUrl, setInstallUrl] = useState("");
  const [manualId, setManualId] = useState("");

  async function load() {
    const s = await invoke("github_status");
    setStatus(s);
    try {
      const { url } = await invoke("github_beginInstall");
      setInstallUrl(url);
    } catch (e) {
      console.error(e);
    }
  }
  useEffect(() => { load(); }, []);

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(installUrl);
      setOut("Link copied to clipboard ✅");
    } catch {
      setOut("Copy failed — copy manually.");
    }
  }

  async function onVerify() {
    setOut("Verifying…");
    const r = await invoke("settings_testGithubApp");
    setOut(r.ok ? `✓ Connected — rate ${r.core?.remaining}/${r.core?.limit}` : `✗ ${r.error}`);
    const s = await invoke("github_status");
    setStatus(s);
  }

  async function onSetManualId() {
    if (!manualId.trim()) {
      setOut("❌ Enter Installation ID");
      return;
    }
    setOut("Setting...");
    try {
      const r = await invoke("github_setInstallationId", { id: manualId.trim() });
      if (r.ok) {
        setOut(`✓ Installation ID set to ${r.id}`);
        await load();
      } else {
        setOut(`✗ ${r.error}`);
      }
    } catch (e) {
      setOut(`✗ ${e.message}`);
    }
  }

  async function onAutodetect() {
    setOut("Detecting...");
    try {
      const r = await invoke("github_autodetectInstallation");
      if (r.ok && r.saved) {
        setOut(`✓ Auto-detected and saved: ${r.saved}`);
        await load();
      } else if (r.ok && r.installations) {
        setOut(`Found ${r.installations.length} installation(s): ${r.installations.map(i => `${i.id} (${i.account})`).join(', ')}`);
      } else {
        setOut(`✗ ${r.error}`);
      }
    } catch (e) {
      setOut(`✗ ${e.message}`);
    }
  }

  return (
    <div style={{ padding: 16, maxWidth: 760, margin: "0 auto" }}>
      <h1 style={{ fontSize: 20, fontWeight: 700, marginBottom: 16 }}>Hodor PR Gate Settings</h1>

      <div style={{ marginBottom: 12 }}>
        <b>Status:</b>{" "}
        {status.connected
          ? `✅ Connected (installation ${status.installationId})`
          : "❌ Not connected"}
      </div>

      {!status.connected && (
        <>
          {/* Metoda 1: Auto-detect */}
          <div style={{ border: "1px solid #3b82f6", borderRadius: 8, padding: 12, marginBottom: 12, background: "#eff6ff" }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Method 1 — Auto-detect (easiest)</div>
            <div style={{ fontSize: 12, color: "#1e40af", marginBottom: 8 }}>
              If you've already installed the GitHub App, click below to automatically detect it.
            </div>
            <button onClick={onAutodetect}
              style={{ padding: "10px 14px", border: "1px solid #2563eb", background: "#3b82f6", color: "#fff", borderRadius: 8 }}>
              Auto-detect Installation
            </button>
          </div>

          {/* Metoda 2: Manual ID */}
          <div style={{ border: "1px solid #10b981", borderRadius: 8, padding: 12, marginBottom: 12, background: "#ecfdf5" }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Method 2 — Manual Installation ID</div>
            <div style={{ fontSize: 12, color: "#047857", marginBottom: 8 }}>
              1. Go to <a href="https://github.com/settings/installations" target="_blank" rel="noopener" style={{color: "#0891b2", textDecoration: "underline"}}>GitHub → Settings → Installations</a><br/>
              2. Click "Configure" next to your app<br/>
              3. Copy the number from URL: <code>installations/<b>12345678</b></code>
            </div>
            <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
              <input
                type="text"
                placeholder="Installation ID (numbers only)"
                value={manualId}
                onChange={(e) => setManualId(e.target.value)}
                style={{ flex: 1, padding: "8px 10px", border: "1px solid #d1d5db", borderRadius: 6 }}
              />
              <button onClick={onSetManualId}
                style={{ padding: "8px 16px", border: "1px solid #059669", background: "#10b981", color: "#fff", borderRadius: 6 }}>
                Set ID
              </button>
            </div>
          </div>

          {/* Metoda 3: Install via link */}
          <div style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 12, marginBottom: 12 }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Method 3 — Install GitHub App (if not installed yet)</div>
            <div style={{ fontSize: 12, color: "#4b5563", marginBottom: 8 }}>
              Open this link in a new tab to install the GitHub App:
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
              <input
                type="text"
                readOnly
                value={installUrl}
                style={{ flex: 1, padding: "8px 10px", border: "1px solid #d1d5db", borderRadius: 6, fontSize: 12 }}
                onFocus={(e) => e.target.select()}
              />
              <button onClick={onCopy}
                style={{ padding: "8px 12px", border: "1px solid #d1d5db", background: "#fff", borderRadius: 6 }}>
                Copy
              </button>
            </div>
          </div>
        </>
      )}

      {status.connected && (
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <button
            onClick={onVerify}
            style={{ padding: "10px 14px", border: "1px solid #d1d5db", background: "#fff", color: "#111827", borderRadius: 8 }}>
            Test Connection
          </button>
        </div>
      )}

      <div style={{ 
        color: out.startsWith("✓") ? "#059669" : out.startsWith("✗") || out.startsWith("❌") ? "#dc2626" : "#6b7280", 
        fontSize: 12,
        marginTop: 12,
        padding: 8,
        background: "#f9fafb",
        borderRadius: 4
      }}>
        {out || "Ready"}
      </div>
    </div>
  );
}

export default AdminSettings;