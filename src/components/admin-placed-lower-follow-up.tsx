"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { FOLLOW_UP_MAX } from "@/lib/admin-placed-lower";

/**
 * Saves what staff told the family as a private contact note on the child, which marks the row followed up (UNI-383). With
 * `reopen`, saves why a follow-up was a mistake, which puts the row back. Either way it sends nothing to the family. A retry
 * keeps its request id, so a save whose answer was lost is stored once.
 */
export function PlacedLowerFollowUp({ parentId, childId, child, resultId, reopenId }: {
  parentId: string; childId: string; child: string; resultId: string; reopenId?: string;
}) {
  const reopen = reopenId !== undefined;
  const router = useRouter(), request = useRef<string | null>(null);
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || !text.trim()) return;
    request.current ??= crypto.randomUUID();
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/customer-activity", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parent: parentId, child: childId, note: text, request: request.current, followUp: { resultId, reopenId } }) });
      if (response.status === 409) {
        setMessage("This follow-up changed. The page is checking the latest result.");
        router.refresh();
        return;
      }
      const body = await response.json().catch(() => null) as { ok?: unknown } | null;
      if (!response.ok || body?.ok !== true) throw new Error("save");
      setMessage(reopen ? "Moved back." : "Follow-up saved."); router.refresh();
    } catch { setMessage("The save was not confirmed. Your text stays here. Try again."); }
    finally { setBusy(false); }
  }
  return <form onSubmit={save} className="adm-filters">
    <label>{reopen ? "What was wrong with it" : `What you told ${child}'s family`}<textarea required rows={2} maxLength={FOLLOW_UP_MAX} value={text} disabled={busy}
      onChange={(event) => { setText(event.target.value); request.current = null; }} /></label>
    <button className="btn ghost adm-btn" disabled={busy || !text.trim()}>{busy ? "Saving..." : reopen ? "Move back to not followed up" : "Save follow-up"}</button>
    <p role="status">{message}</p>
  </form>;
}
