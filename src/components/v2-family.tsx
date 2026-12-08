"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * UNI-408: the "v2 workbooks" switch on the family page. A family on the v2 list gets v2 workbooks and stays a real family
 * everywhere else: shown with Show test families off, and counted. A test family gets v2 workbooks without the list.
 */
export function V2Family({ parentId, listed, test }: { parentId: string; listed: boolean; test: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function toggle() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/parents/${parentId}/v2`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: !listed }) });
      if (res.status === 409) {
        // A refusal says why (a v2 workbook still to go out); anything else is a failed save.
        const body: unknown = await res.json().catch(() => null);
        const reason = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : "";
        setError(reason || "The change did not save. Try again.");
        return;
      }
      if (!res.ok) { setError("The change did not save. Try again."); return; }
      router.refresh();
    } catch {
      setError("The change did not save. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  const state = listed
    ? test ? "On: this family gets v2 workbooks. It is also a test family, so it stays hidden and out of every number until it is unmarked as a test."
      : "On: this family gets v2 workbooks. It is still a real family: every number counts it."
    : test ? "Off, but this is a test family, so it gets v2 workbooks anyway." : "Off: this family gets v1 workbooks.";
  return (
    <div className="adm-row">
      <span className="adm-note">{state}</span>
      <button type="button" className="btn adm-btn" onClick={toggle} disabled={busy}>{busy ? "Saving..." : listed ? "Turn v2 workbooks off" : "Turn v2 workbooks on"}</button>
      {error && <span role="alert" className="adm-note">{error}</span>}
    </div>
  );
}
