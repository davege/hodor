import React, { useEffect, useState } from "react";
import { view } from "@forge/bridge";

import Glance from "./ui/Glance";
import AdminSettings from "./ui/AdminSettings";

import "./styles.css";

export function App() {
  const [ctx, setCtx] = useState(null); // 'admin' | 'glance'

  useEffect(() => {
    view.getContext().then(setCtx);
  }, []);
  console.log(ctx, 'ctx')
  if (!ctx) return <div style={{ padding: 16 }}>Loading…</div>;
  return ctx.moduleKey === "pr-gate-admin" ? <AdminSettings /> : <Glance />;
}

export default App;
