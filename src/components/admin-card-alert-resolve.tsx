"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const FAILED = "This alert could not be marked resolved. Refresh this page before you try again.";

/** Marks one card alert resolved after the team followed up. One press, then the page reloads its list. No polling. */
export function CardAlertResolve({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function resolve() {
    if (busy) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/card-alerts/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const body = await response.json().catch(() => null) as { ok?: unknown; message?: unknown } | null;
      if (response.ok && body?.ok === true) router.refresh();
      else setMessage(typeof body?.message === "string" ? body.message : FAILED);
    } catch { setMessage(FAILED); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className="btn adm-btn" disabled={busy} onClick={resolve}>{busy ? "Saving..." : "Mark resolved"}</button>
    {message && <p role="status">{message}</p>}
  </>;
}
