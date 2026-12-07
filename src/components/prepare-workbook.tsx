"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { adminWorkbookPath, adminWorkbookRunPath } from "@/lib/admin-view";

/**
 * #312: "Prepare next workbook" on a child. One confirm, then the run starts in the background and the run's page opens
 * with its progress. When a run is active already, that run's page opens. D-200: with the Mac runner the run is queued
 * for the workbook worker on Savar's Mac. The Production page shows the same control on a child with no workbook yet
 * (`label`: the button's words there). UNI-260: a test family with the v2 switch on gets the v2 book at once, and its
 * workbook page opens.
 */
export function PrepareWorkbook({ childId, child, runner = "server", label = "Prepare next workbook" }: { childId: string; child: string; runner?: "mac" | "server"; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function start() {
    const where = runner === "mac" ? "It is made on the workbook computer, on the Claude subscription. The paid API is used only when the subscription cannot make it." : "It is made on the server with the paid API.";
    if (busy || !window.confirm(`Prepare ${child}'s next workbook? The AI writes every page, so it takes a while. ${where}`)) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/children/${childId}/workbook-runs`, { method: "POST" });
      if (res.status === 404) { setError("This child is unavailable or your admin access has ended."); return; }
      const result = await res.json() as { ok: boolean; runId?: string; workbookId?: string; error?: string };
      if (result.runId) { router.push(adminWorkbookRunPath(result.runId)); return; }
      if (result.workbookId) { router.push(adminWorkbookPath(result.workbookId)); return; }
      setError(result.error === "unavailable" ? "The database is unavailable. Try again later." : result.error?.endsWith(".") ? result.error : `It did not start: ${result.error ?? "unknown error"}.`);
    } catch { setError("The response was lost. Reload the page to see whether a run started."); }
    finally { setBusy(false); }
  }
  return <div className="adm-row">
    <button type="button" className="btn adm-btn" onClick={start} disabled={busy}>{busy ? "Starting..." : label}</button>
    {error && <p role="alert" className="adm-note">{error}</p>}
  </div>;
}
