"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const LOST = "The response was lost. Reload the page to see whether it changed.";
const REASON_MAX = 500;

async function send(url: string, body: unknown, gone: string): Promise<{ changed: boolean; line: string }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (res.status === 404 && !(res.headers.get("content-type") ?? "").includes("json")) return { changed: false, line: gone };
    const result: unknown = await res.json();
    if (typeof result !== "object" || result === null || typeof (result as { line?: unknown }).line !== "string") return { changed: false, line: LOST };
    const { ok, line } = result as { ok?: unknown; line: string };
    return { changed: ok === true, line };
  } catch {
    return { changed: false, line: LOST };
  }
}

function useControl() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState("");
  const [failed, setFailed] = useState(false);
  async function run(url: string, body: unknown, gone: string) {
    if (busy) return;
    setBusy(true);
    setLine("");
    const answer = await send(url, body, gone);
    setLine(answer.line);
    setFailed(!answer.changed);
    setBusy(false);
    if (answer.changed) router.refresh();
  }
  return { busy, line, failed, run };
}

const Answer = ({ line, failed }: { line: string; failed: boolean }) =>
  line ? <p className="adm-note adm-wb-full" role={failed ? "alert" : "status"}>{line}</p> : null;

export function VoidWorkbook({ workbookId, number, child }: { workbookId: string; number: number; child: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const { busy, line, failed, run } = useControl();
  const id = `void-${workbookId}`;
  if (!open) return <div className="adm-row adm-ctl-row">
    <button type="button" className="btn adm-btn ghost" onClick={() => setOpen(true)}>Void this workbook</button>
  </div>;
  return <form className="acct-form" aria-label={`Void workbook ${number}`} onSubmit={(e) => {
    e.preventDefault();
    if (!window.confirm(`Void ${child}'s workbook ${number}? Check with fulfillment first. Voiding cannot recall downloaded PDFs or stop print jobs. This cannot be undone.`)) return;
    void run(`/api/admin/workbooks/${workbookId}/void`, { reason }, "This workbook is unavailable or your admin access has ended.");
  }}>
    <div className="fld">
      <label htmlFor={id}>Why is it voided?</label>
      <textarea id={id} rows={2} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: replaced by a v2 book" />
      <span className="hint">Saved in the audit log with your email.</span>
    </div>
    <div className="adm-row adm-ctl-row">
      <button type="submit" className="btn adm-btn" disabled={busy || reason.trim() === ""}>{busy ? "Voiding..." : `Void workbook ${number}`}</button>
      <button type="button" className="btn adm-btn ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
    </div>
    <Answer line={line} failed={failed} />
  </form>;
}

export function MakeLevelLive({ levelId, levelName, expected, snapshotId, snapshotVersion }: {
  levelId: string; levelName: string; expected: string; snapshotId: string; snapshotVersion: number;
}) {
  const { busy, line, failed, run } = useControl();
  return <>
    <div className="adm-row adm-ctl-row">
      <button type="button" className="btn adm-btn" disabled={busy} onClick={() => {
        if (!window.confirm(`Make ${levelName} live from frozen version ${snapshotVersion}? Families' new v2 workbooks are then made from it.`)) return;
        void run(`/api/admin/bank-levels/${encodeURIComponent(levelId)}/live`, { expected, snapshotId, snapshotVersion },
          "This level is unavailable or your admin access has ended.");
      }}>{busy ? "Making it live..." : "Make this level live"}</button>
    </div>
    <Answer line={line} failed={failed} />
  </>;
}

export function SetStartSheet({ childId, child, levels }: { childId: string; child: string; levels: { id: string; name: string }[] }) {
  const [picked, setPicked] = useState(levels[0]?.id ?? "");
  const levelId = levels.some((l) => l.id === picked) ? picked : levels[0]?.id ?? "";
  const [topicId, setTopicId] = useState("");
  const { busy, line, failed, run } = useControl();
  if (levels.length === 0) return <p className="adm-note">No bank level is live yet, so there is no start sheet to set.</p>;
  return <form className="acct-form" aria-label="Set start sheet" onSubmit={(e) => {
    e.preventDefault();
    const topic = topicId.trim();
    if (!window.confirm(`Start ${child} at the first sheet of topic ${topic}, with no placement test? This is for test families only.`)) return;
    void run(`/api/admin/children/${childId}/start-sheet`, { levelId, topicId: topic }, "This child is unavailable or your admin access has ended.");
  }}>
    <div className="fld">
      <label htmlFor={`start-level-${childId}`}>Live level</label>
      <select id={`start-level-${childId}`} value={levelId} onChange={(e) => setPicked(e.target.value)}>
        {levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
    </div>
    <div className="fld">
      <label htmlFor={`start-topic-${childId}`}>Topic code</label>
      <input id={`start-topic-${childId}`} value={topicId} maxLength={16} onChange={(e) => setTopicId(e.target.value)} placeholder="For example: 3-7" autoComplete="off" />
      <span className="hint">The child starts at the topic&apos;s first sheet. Saved in the audit log with your email.</span>
    </div>
    <div className="adm-row adm-ctl-row">
      <button type="submit" className="btn adm-btn" disabled={busy || topicId.trim() === "" || levelId === ""}>{busy ? "Setting..." : "Set start sheet"}</button>
    </div>
    <Answer line={line} failed={failed} />
  </form>;
}
