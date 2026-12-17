"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { NewMarksView } from "@/lib/next-book-refresh";

// #314: the buttons that approve a draft and mark a workbook printed, then shipped. D-308: before approving a next-book
// draft, "Update with new marks" and the "Update first?" question. One confirm each; the server checks
// again and answers why it refused. After a change the page reloads its data (approval opens the stored workbook).

const LOST = "The response was lost. Reload the page to see whether it changed.";

async function post(url: string, body: unknown): Promise<{ status: number; result: Record<string, unknown> | null }> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, result: res.status === 404 ? null : await res.json() };
}

/**
 * UNI-383: the child was placed lower after this workbook was drafted. Staff type the placed level to go on, so closing a
 * warning by habit never approves or ships the book. `words` is the server's ("Level 2"); it compares them again.
 */
function ConfirmPlacedLevel({ words, action, busy, onConfirm, onCancel }: {
  words: string; action: "Approve" | "Ship"; busy: boolean; onConfirm: (typed: string) => void; onCancel: () => void;
}) {
  const [typed, setTyped] = useState("");
  const matches = typed.trim().toLowerCase() === words.toLowerCase();
  return <form role="dialog" aria-labelledby="placed-level-title" className="adm-note adm-wb-full" onSubmit={(e) => { e.preventDefault(); if (matches && !busy) onConfirm(typed.trim()); }}>
    <p id="placed-level-title"><b>This child&apos;s newest test placed them in {words}.</b> This workbook is for a higher level. {action === "Ship" ? "Don't ship it" : "Don't approve it"} unless you are sure it is still right for them.</p>
    <label>Type {words} to {action.toLowerCase()} it anyway <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" disabled={busy} /></label>{" "}
    <button type="submit" className="btn adm-btn" disabled={busy || !matches}>{action} anyway</button>{" "}
    <button type="button" className="btn adm-btn" onClick={onCancel} disabled={busy}>Cancel</button>
  </form>;
}

/** POST to "Update with new marks" (D-308): one status line back. `onDone` runs after every answer the server gave. */
function useUpdateWithNewMarks(runId: string) {
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState("");
  async function update(onDone?: (ok: boolean) => void) {
    if (busy) return;
    setBusy(true);
    setLine("");
    try {
      const { status, result } = await post(`/api/admin/workbooks/runs/${runId}/update-marks`, {});
      if (!result) { setLine(status === 404 ? "This draft is unavailable or your admin access has ended." : LOST); return; }
      setLine(typeof result.line === "string" ? result.line : "It could not be updated. Try again later.");
      // A failed press may still have written a revision: the caller reads the check again to show the true state.
      onDone?.(result.ok === true);
    } catch { setLine(LOST); }
    finally { setBusy(false); }
  }
  return { busy, line, update };
}

/**
 * D-308: the marks of the current book this next-book draft's pages were not drawn from, with "Update with new marks".
 * `view` is the server's check (GET .../new-marks); `onChanged` reads it again after a press.
 */
export function NewMarksNotice({ runId, view, onChanged }: { runId: string; view: NewMarksView; onChanged: () => void }) {
  const { busy, line: status, update } = useUpdateWithNewMarks(runId);
  if (view.state === "unavailable") return <p className="adm-note adm-wb-full" role="note">New marks status is unavailable.</p>;
  if (view.state !== "new") return null;
  return <div className="adm-note adm-wb-full" role="note">
    <p><b>{view.line}.</b> This draft was planned before these pages were marked.</p>
    {view.updated !== null && <p>Plan updated with the new marks (plan version {view.updated}). The pages are not drawn again yet.</p>}
    {view.unfinished !== null && <p>Plan version {view.unfinished} was saved but not planned yet. Press Update with new marks again.</p>}
    {view.canUpdate && <button type="button" className="btn adm-btn" onClick={() => void update(() => onChanged())} disabled={busy || !view.ready}>{busy ? "Updating..." : "Update with new marks"}</button>}
    {!view.ready && view.canUpdate && <p>The planner is not ready yet.</p>}
    {status && <p role="status">{status}</p>}
  </div>;
}

/** The question before an approval: new marks ("Update first?") or a check that could not be read. */
type Ask = { line: string; unavailable: boolean; confirmed: boolean };

/**
 * "Approve for print" on a run's draft, at the revision the admin sees. `newMarks`: the page's own D-308 check; the
 * server checks again and answers `askUpdate` when marks arrived since, or when it cannot check (`checkUnavailable`).
 */
export function ApproveDraft({ runId, revision, workbookPath, child, pending, newMarks = null, onMarksChanged }: {
  runId: string; revision: number; workbookPath: string; child: string; pending: number; newMarks?: NewMarksView | null; onMarksChanged?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [askPending, setAskPending] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  /** UNI-383: the placed level the server asks for, then the words typed, kept for the questions after it. */
  const [level, setLevel] = useState<{ words: string; despiteNewMarks: boolean } | null>(null);
  const [placedLevel, setPlacedLevel] = useState<string | undefined>();
  const [errors, setErrors] = useState<string[]>([]);
  const updater = useUpdateWithNewMarks(runId);
  /** `confirmed`: the admin already confirmed this approval before the server's question. */
  async function approve(despiteNewMarks = false, confirmed = false, typed = placedLevel) {
    if (busy || (!confirmed && !window.confirm(`Approve this version of ${child}'s workbook for print? It is stored as the workbook to print, and any later edit needs approval again.`))) return;
    setBusy(true);
    setErrors([]);
    try {
      const { status, result } = await post(`/api/admin/workbooks/runs/${runId}/approve`, { revision, ...(despiteNewMarks && { despiteNewMarks }), ...(typed && { placedLevel: typed }) });
      if (!result) { setErrors([status === 404 ? "This draft is unavailable or your admin access has ended." : LOST]); return; }
      if (result.ok) { router.push(workbookPath); return; }
      if (typeof result.confirmLevel === "string") { setLevel({ words: result.confirmLevel, despiteNewMarks }); return; }
      setLevel(null);
      if (typeof result.askUpdate === "string") { setAsk({ line: result.askUpdate, unavailable: result.checkUnavailable === true, confirmed: true }); return; }
      setErrors(Array.isArray(result.reasons) ? result.reasons.map(String) : [result.error === "unavailable" ? "The database is unavailable. Try again later." : "It was not approved."]);
    } catch { setErrors([LOST]); }
    finally { setBusy(false); }
  }
  /** After the comments question: ask first when the page already knows of new marks, or could not check them. */
  const next = () => {
    if (newMarks?.state === "new") setAsk({ line: newMarks.line, unavailable: false, confirmed: false });
    else if (newMarks?.state === "unavailable") setAsk({ line: "The new marks could not be checked", unavailable: true, confirmed: false });
    else void approve();
  };
  const ready = newMarks && newMarks.state !== "none" ? newMarks.ready : true;
  const canUpdate = newMarks?.state === "new" ? newMarks.canUpdate : true;
  const updateFirst = () => void updater.update((ok) => { if (ok) setAsk(null); onMarksChanged?.(); });
  return <>
    <button type="button" className="btn adm-btn" onClick={() => pending ? setAskPending(true) : next()} disabled={busy}>{busy ? "Approving..." : `Approve version ${revision} for print`}</button>
    {askPending && <div role="dialog" aria-modal="true" aria-labelledby="unsent-comments-title" className="adm-note adm-wb-full">
      <p id="unsent-comments-title">There {pending === 1 ? "is 1 unsent comment" : `are ${pending} unsent comments`}. Send {pending === 1 ? "it" : "them"} first?</p>
      <button type="button" className="btn adm-btn" onClick={() => setAskPending(false)}>Return to comments</button>{" "}
      <button type="button" className="btn adm-btn" onClick={() => { setAskPending(false); next(); }}>Continue to approval</button>
    </div>}
    {ask && <div role="dialog" aria-modal="true" aria-labelledby="update-first-title" className="adm-note adm-wb-full">
      {ask.unavailable
        ? <p id="update-first-title"><b>Approve anyway?</b> {ask.line}. The approval is noted as made without the check.</p>
        : <p id="update-first-title"><b>Update first?</b> {ask.line}. This draft does not use them yet.</p>}
      {!ask.unavailable && canUpdate && <><button type="button" className="btn adm-btn" onClick={updateFirst} disabled={updater.busy || !ready}>{updater.busy ? "Updating..." : "Update with new marks"}</button>{" "}</>}
      <button type="button" className="btn adm-btn" onClick={() => { const a = ask; setAsk(null); void approve(true, a.confirmed); }} disabled={busy}>Approve anyway</button>{" "}
      <button type="button" className="btn adm-btn" onClick={() => setAsk(null)}>Cancel</button>
      {!ask.unavailable && !ready && <p>The planner is not ready yet.</p>}
      {updater.line && <p role="status">{updater.line}</p>}
    </div>}
    {level && <ConfirmPlacedLevel words={level.words} action="Approve" busy={busy} onCancel={() => setLevel(null)}
      onConfirm={(typed) => { setPlacedLevel(typed); void approve(level.despiteNewMarks, true, typed); }} />}
    {errors.length > 0 && <div role="alert" className="adm-note adm-wb-full">Not approved: <ul className="adm-wb-list">{errors.map((e) => <li key={e}>{e}</li>)}</ul></div>}
  </>;
}

/**
 * D-308, a next-book draft not yet approved: the new marks check, read once when the page opens and again after
 * "Update with new marks", never on the page's refresh loop (it reads the book's marks with the service key). Until it
 * answers, the approval works as before: the server checks again.
 */
export function NextBookApproval(props: { runId: string; revision: number; workbookPath: string; child: string; pending: number }) {
  const [view, setView] = useState<NewMarksView | null>(null);
  const [reads, setReads] = useState(0);
  const reload = useCallback(() => setReads((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    fetch(`/api/admin/workbooks/runs/${props.runId}/new-marks`, { cache: "no-store" })
      .then(async (res) => (res.status === 200 ? await res.json() as NewMarksView : { state: "unavailable", ready: true } as const))
      .catch(() => ({ state: "unavailable", ready: true } as const))
      .then((v) => { if (live) setView(v); });
    return () => { live = false; };
  }, [props.runId, reads]);
  return <>
    {view && <NewMarksNotice runId={props.runId} view={view} onChanged={reload} />}
    <ApproveDraft {...props} newMarks={view} onMarksChanged={reload} />
  </>;
}

/**
 * UNI-408: "Approve" on a v2 book's draft. The v2 book job stores the book as a draft with its PDF and no run, so it
 * has no run page to approve it on. One confirm; the server checks again that it is a v2 draft and answers why not.
 */
export function ApproveV2Book({ workbookId, number, child }: { workbookId: string; number: number; child: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [level, setLevel] = useState<string | null>(null);
  async function approve(placedLevel?: string) {
    if (busy || (!placedLevel && !window.confirm(`Approve ${child}'s workbook ${number} for print? Check the PDF first: after approval it can be printed and shipped.`))) return;
    setBusy(true);
    setError("");
    try {
      const { status, result } = await post(`/api/admin/workbooks/${workbookId}/approve`, placedLevel ? { placedLevel } : {});
      if (!result) { setError(status === 404 ? "This workbook is unavailable or your admin access has ended." : LOST); return; }
      if (result.ok) { router.refresh(); return; }
      if (typeof result.confirmLevel === "string") { setLevel(result.confirmLevel); return; }
      setError(typeof result.reason === "string" ? `Not approved: ${result.reason}.` : "The database is unavailable. Try again later.");
    } catch { setError(LOST); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className="btn adm-btn" onClick={() => void approve()} disabled={busy}>{busy ? "Approving..." : "Approve for print"}</button>
    {level && <ConfirmPlacedLevel words={level} action="Approve" busy={busy} onConfirm={(typed) => void approve(typed)} onCancel={() => setLevel(null)} />}
    {error && <p role="alert" className="adm-note adm-wb-full">{error}</p>}
  </>;
}

const MARK = {
  printed: { label: "Mark printed", busy: "Saving...", confirm: (n: number) => `Mark workbook ${n} printed? After this, the workbook cannot change.` },
  shipped: { label: "Mark shipped", busy: "Saving...", confirm: (n: number) => `Mark workbook ${n} shipped? The family sees it in their account, but their desk opens it only after you save its delivery receipt.` },
} as const;

/** "Mark printed" on an approved workbook, "Mark shipped" on a printed one. */
export function MarkWorkbook({ workbookId, to, number }: { workbookId: string; to: "printed" | "shipped"; number: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [level, setLevel] = useState<string | null>(null);
  async function mark(placedLevel?: string) {
    if (busy || (!placedLevel && !window.confirm(MARK[to].confirm(number)))) return;
    setBusy(true);
    setError("");
    try {
      const { status, result } = await post(`/api/admin/workbooks/${workbookId}/status`, placedLevel ? { to, placedLevel } : { to });
      if (!result) { setError(status === 404 ? "This workbook is unavailable or your admin access has ended." : LOST); return; }
      if (result.ok) { router.refresh(); return; }
      if (typeof result.confirmLevel === "string") { setLevel(result.confirmLevel); return; }
      setError(typeof result.reason === "string" ? (result.reason.endsWith(".") ? result.reason : `Not changed: ${result.reason}.`) : "The database is unavailable. Try again later.");
    } catch { setError(LOST); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className="btn adm-btn" onClick={() => void mark()} disabled={busy}>{busy ? MARK[to].busy : MARK[to].label}</button>
    {level && <ConfirmPlacedLevel words={level} action="Ship" busy={busy} onConfirm={(typed) => void mark(typed)} onCancel={() => setLevel(null)} />}
    {error && <p role="alert" className="adm-note adm-wb-full">{error}</p>}
  </>;
}
