"use client";
// The writes of the sheet review page (UNI-268): a comment, the resolve of a comment, and a decision on the revision the
// page shows (with the hash of the pages shown). Each posts to the sheet's review route, which records the signed-in admin as the author; after a save
// the page reads again, so a comment or decision shows in the list and the history at once.
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { DECISION_TEXT, memoryKeyStore, requestKeyFor, requestKeyName, type KeyStore } from "@/lib/workbook-v2-review/decision-text";
import type { ReviewDecision } from "@/lib/workbook-v2-bank/types";

export const reviewApi = (sheetId: string): string => `/api/admin/bank/sheets/${encodeURIComponent(sheetId)}/review`;

/** Where each comment can point: the whole sheet, or one seed's front or back. */
export const COMMENT_PLACES = [
  { value: "", label: "The whole sheet" },
  ...[1, 2, 3].flatMap((seed) => (["front", "back"] as const).map((side) => ({ value: `${seed}-${side}`, label: `Seed ${seed}, ${side}` }))),
] as const;

/** The seed and side of a place value: "" is neither. */
export function placeOf(value: string): { seed: 1 | 2 | 3 | null; side: "front" | "back" | null } {
  const match = /^([123])-(front|back)$/.exec(value);
  return match ? { seed: Number(match[1]) as 1 | 2 | 3, side: match[2] as "front" | "back" } : { seed: null, side: null };
}

function useReviewPost(sheetId: string) {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function post(action: { action: "comment" | "resolve" | "decide" } & Record<string, unknown>): Promise<boolean> {
    if (busy || refreshing) return false;
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(reviewApi(sheetId), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(action) });
      const data = (await r.json().catch(() => null)) as { ok?: unknown; error?: unknown } | null;
      if (!r.ok || data?.ok !== true) {
        setError(typeof data?.error === "string" ? data.error : "Could not save. Try again.");
        return false;
      }
      start(() => router.refresh());
      return true;
    } catch {
      setError("Could not reach the server. Check the connection and try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { post, waiting: busy || refreshing, error };
}

export function CommentForm({ sheetId, revision, faceIds = [] }: { sheetId: string; revision: number; faceIds?: readonly string[] }) {
  const { post, waiting, error } = useReviewPost(sheetId);
  const [body, setBody] = useState("");
  const [place, setPlace] = useState("");
  const faceId = faceIds.find((id) => place === `face-${id}`);
  const prefix = faceId ? `Supplemental face ${faceId}\n` : "";
  return (
    <form className="sr-form" onSubmit={async (e) => {
      e.preventDefault();
      const sent = body;
      // Text typed while the save runs stays: only the text that was saved is cleared.
      if (await post({ action: "comment", revision, body: prefix + sent, ...placeOf(place) })) setBody((now) => (now === sent ? "" : now));
    }}>
      <label className="sr-label" htmlFor="sr-comment">Comment on revision {revision}</label>
      <textarea id="sr-comment" className="sr-text" rows={3} maxLength={4000 - prefix.length} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What should change, and where?" />
      <div className="sr-form-row">
        <label className="sr-label" htmlFor="sr-place">About</label>
        <select id="sr-place" value={place} onChange={(e) => setPlace(e.target.value)}>
          {COMMENT_PLACES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          {faceIds.map((id) => <option key={id} value={`face-${id}`}>Supplemental face {id}</option>)}
        </select>
        <button type="submit" className="adm-btn" disabled={waiting || body.trim() === ""}>Add comment</button>
      </div>
      {error ? <p className="sr-error" role="alert">{error}</p> : null}
    </form>
  );
}

export function ResolveButton({ sheetId, commentId }: { sheetId: string; commentId: number }) {
  const { post, waiting, error } = useReviewPost(sheetId);
  return (
    <span className="sr-resolve">
      <button type="button" className="adm-btn is-quiet" disabled={waiting} onClick={() => void post({ action: "resolve", commentId })}>Resolve</button>
      {error ? <span className="sr-error" role="alert">{error}</span> : null}
    </span>
  );
}

const DECISIONS: readonly ReviewDecision[] = ["approved", "changes_requested", "rejected"];

/** sessionStorage when the browser allows it, else a store in memory that lives as long as the form. */
function sessionKeys(fallback: KeyStore): KeyStore {
  try {
    window.sessionStorage.setItem("sheet-review-probe", "1");
    window.sessionStorage.removeItem("sheet-review-probe");
    return window.sessionStorage;
  } catch {
    return fallback;
  }
}

/**
 * `inputs` is the hash of the pages shown and `engine` the engine version that drew them: the server refuses the decision when the pages have changed since. Approve
 * is offered only when every page was drawn and shown (`canApprove`); the server checks it again. The same decision
 * sent again before it is saved keeps its request key (requestKeyFor), so a retry after a lost answer stores one
 * decision. The key outlives a reload only when the browser allows sessionStorage; without it, a reload makes a new key,
 * and a retry after the reload can add the same decision to the history a second time.
 */
export function DecisionForm({ sheetId, revision, inputs, engine, canApprove }: { sheetId: string; revision: number; inputs: string; engine: string; canApprove: boolean }) {
  const { post, waiting, error } = useReviewPost(sheetId);
  const [note, setNote] = useState("");
  const [memory] = useState(() => memoryKeyStore());
  return (
    <div className="sr-form">
      <label className="sr-label" htmlFor="sr-note">Note with the decision (optional)</label>
      <textarea id="sr-note" className="sr-text" rows={2} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="sr-form-row">
        {DECISIONS.map((decision) => (
          <button key={decision} type="button" className={`adm-btn${decision === "approved" ? "" : " is-quiet"}`} disabled={waiting || (decision === "approved" && !canApprove)}
            onClick={async () => {
              const sent = note;
              const ask = { revision, inputs, engine, decision, note: sent.trim() === "" ? null : sent.trim() };
              const keys = sessionKeys(memory);
              if (!(await post({ action: "decide", ...ask, request: requestKeyFor(keys, sheetId, ask, () => crypto.randomUUID()) }))) return;
              try { keys.removeItem(requestKeyName(sheetId)); } catch { /* nothing kept */ }
              setNote((now) => (now === sent ? "" : now));
            }}>
            {DECISION_TEXT[decision].button} revision {revision}
          </button>
        ))}
      </div>
      {canApprove ? null : <p className="adm-sub">Approve needs every page drawn and shown. Reload the page to draw them again; you can still ask for changes or reject.</p>}
      {error ? <p className="sr-error" role="alert">{error}</p> : null}
    </div>
  );
}
