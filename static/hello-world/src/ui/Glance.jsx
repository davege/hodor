import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom";
import { invoke, view } from "@forge/bridge";

function Badge({ children }) {
  return (
    <span
      style={{
        padding: "2px 8px",
        borderRadius: 6,
        border: "1px solid #ddd",
        marginRight: 6,
      }}
    >
      {children}
    </span>
  );
}

function Glance() {
  const [gate, setGate] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const ctx = await view.getContext();
        const issueKey =
          ctx?.extension?.issue?.key || // nowszy shape
          ctx?.extension?.context?.issue?.key ||
          ctx?.platformContext?.issueKey || // starszy shape
          ctx?.extension?.issueKey;

        if (!issueKey) throw new Error("No issueKey in context");

        const g = await invoke("getGate", { issueKey });
        setGate(g);
      } catch (e) {
        console.error("Glance load error", e);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) return <div>Loading…</div>;
  if (!gate)
    return (
      <div>
        No PR data yet. Create or update a PR referencing this issue key.
      </div>
    );

  const v = gate.verdict || { summary: "UNKNOWN", issues: [] };

  return (
    <div>
      <div style={{ marginBottom: 8 }}>
        <Badge>{v.summary}</Badge>
        <Badge>Open PRs: {gate.openCount}</Badge>
        <Badge>
          Approvals: {gate.approvals}/{gate.requiredApprovals}
        </Badge>
        <Badge>CI: {gate.ciStatus}</Badge>
      </div>

      {Array.isArray(gate.branchNames) && gate.branchNames.length > 0 && (
        <div>
          <b>Branches:</b> {gate.branchNames.join(", ")}
        </div>
      )}

      {gate.oldestOpenPrCreatedAt && (
        <div>
          Oldest open PR:{" "}
          {new Date(gate.oldestOpenPrCreatedAt).toLocaleString()}
        </div>
      )}

      {!v.ok && v.issues && v.issues.length > 0 && (
        <div style={{ marginTop: 8, color: "#c12" }}>
          <b>Blocking issues:</b> {v.issues.join(" • ")}
        </div>
      )}
    </div>
  );
}

export default Glance;
