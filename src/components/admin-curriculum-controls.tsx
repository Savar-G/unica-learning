"use client";
// The Curriculum page's controls (UNI-284): the save controller, a founder's mark, a missing sheet's toggle, and the
// head's level tabs and "Approve all" button. One controller (CurriculumSaveProvider, around the whole frame) holds the
// tab's one save at a time, so while any write is in flight every control on the page waits, the head's bulk button
// too. A founder's own mark is a button; the other founder's mark is a status only, since the server records approval
// only for the signed-in founder. After a save the page reads again.
import { useRouter } from "next/navigation";
import { createContext, useContext, useState, useTransition, type ReactNode } from "react";
import { FOUNDER_NAME, type CurriculumAction, type CurriculumFounder, type Signed } from "@/lib/admin-curriculum";
import "./admin-curriculum.css";

export const CURRICULUM_API = "/api/admin/curriculum";

/** The tab's lock: one save at a time. A second save before the first ends is refused at once, before any request. */
export function createSaveGate() {
  let held: string | null = null;
  return {
    take(key: string) {
      if (held !== null) return false;
      held = key;
      return true;
    },
    release() { held = null; },
    get held() { return held; },
  };
}

export interface CurriculumSave {
  save: (key: string, body: CurriculumAction, nextHref?: string) => void;
  /** The control that saves now, or null. */
  busy: string | null;
  /** A save is in flight or the page reads again: every control waits. */
  waiting: boolean;
  error: string | null;
  errorKey?: string;
}

export const CurriculumSaveContext = createContext<CurriculumSave | null>(null);

export function CurriculumSaveProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  const [gate] = useState(createSaveGate);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  async function run(key: string, body: CurriculumAction, nextHref?: string) {
    const from = window.location.href;
    setBusy(key);
    setFailure(null);
    try {
      const r = await fetch(CURRICULUM_API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = (await r.json().catch(() => null)) as { ok?: unknown; reason?: unknown; error?: unknown } | null;
      if (!r.ok || data?.ok !== true) {
        const text = typeof data?.reason === "string" ? data.reason : typeof data?.error === "string" ? data.error : null;
        setFailure({ key, message: text ?? "Could not save. Try again." });
        return;
      }
      start(() => {
        if (nextHref && window.location.href === from) router.push(nextHref);
        else router.refresh();
      });
    } catch {
      setFailure({ key, message: "Could not reach the server. Check the connection and try again." });
    } finally {
      gate.release();
      setBusy(null);
    }
  }
  const save = (key: string, body: CurriculumAction, nextHref?: string) => {
    if (refreshing || !gate.take(key)) return;
    void run(key, body, nextHref);
  };
  return <CurriculumSaveContext value={{ save, busy, waiting: busy !== null || refreshing, error: failure?.message ?? null, errorKey: failure?.key }}>{children}</CurriculumSaveContext>;
}

/** The page's save controller. Every control of the page is inside CurriculumSaveProvider. */
export function useCurriculumSave(): CurriculumSave {
  const save = useContext(CurriculumSaveContext);
  if (!save) throw new Error("useCurriculumSave needs CurriculumSaveProvider");
  return save;
}

const CHECK = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "America/Vancouver" });
};

/**
 * One founder's mark on something they approve. `you`: the signed-in founder, or null. `what`: read aloud, for
 * example "topic 3-6". `label`: the visible text (the founder's name by default).
 */
export function FounderMark({ founder, you, signed, what, label, disabled, onToggle }: {
  founder: CurriculumFounder; you: CurriculumFounder | null; signed: Signed | null; what: string; label?: string; disabled?: boolean; onToggle?: (approved: boolean) => void;
}) {
  const name = FOUNDER_NAME[founder];
  const text = label ?? name;
  const dot = <span className={`adm-cu-dot is-${founder}`} aria-hidden="true">{signed ? CHECK : name.charAt(0)}</span>;
  if (founder !== you || !onToggle) {
    const state = signed ? `${name} approved ${what}${when(signed.at) ? ` on ${when(signed.at)}` : ""}` : `Waiting for ${name} to approve ${what}`;
    return <span className={`adm-cu-disc is-static${signed ? " is-checked" : ""}`} title={`${state}. Only ${name} can change this.`}>
      {dot}{text}<span className="adm-sr">: {signed ? "approved" : "not approved yet"}</span>
    </span>;
  }
  return <button type="button" className={`adm-cu-disc${signed ? " is-checked" : ""}`} aria-pressed={signed !== null} disabled={disabled}
    aria-label={`${text}: ${signed ? `approved. Remove your approval of ${what}` : `not approved. Approve ${what}`}`}
    title={signed ? `You approved ${what}. Press to remove your approval.` : `Approve ${what} as ${name}`}
    onClick={() => onToggle(signed === null)}>
    {dot}{text}
  </button>;
}

/** A missing opening sheet: still needed (warm dot) or sent (green check). Any admin can change it. */
export function SheetToggle({ sheet, code, sent, label, disabled, onToggle }: {
  sheet: string; code: string; sent: boolean; label?: string; disabled?: boolean; onToggle: (sent: boolean) => void;
}) {
  return <button type="button" className={`adm-cu-disc${sent ? " is-checked" : ""}`} aria-pressed={sent} disabled={disabled}
    aria-label={`Sheet ${sheet}, topic ${code}: ${sent ? "sent. Mark it as still needed" : "still needed. Mark it as sent"}`}
    onClick={() => onToggle(!sent)}>
    <span className={`adm-cu-dot${sent ? "" : " is-hot"}`} aria-hidden="true">{sent ? CHECK : "•"}</span>{label ?? sheet}
  </button>;
}

export interface LevelTab { id: string; label: string; ready: boolean }

/** The head of the page: the level tabs, who is signed in, and "Approve all" (with a confirmation) for the signed-in founder. */
export function CurriculumHeadActions({ levels, level, you, signedByYou, topics, expectedUpdatedAt }: {
  levels: readonly LevelTab[]; level: string; you: CurriculumFounder | null; signedByYou: number; topics: number;
  /** The latest of your topic rows the page saw: the server refuses "Approve all" when it changed since. */
  expectedUpdatedAt: string | null;
}) {
  const { save, busy, waiting } = useCurriculumSave();
  const [confirming, setConfirming] = useState(false);
  const remaining = Math.max(0, topics - signedByYou);
  return <div className="adm-cu-head">
    <div className="adm-cu-tabs" role="group" aria-label="Level">
      {levels.map((l) => l.ready
        ? <button key={l.id} type="button" className="adm-cu-tab is-on" aria-pressed={l.id === level}>{l.label}</button>
        : <button key={l.id} type="button" className="adm-cu-tab" disabled title={`Level ${l.id} is coming soon: its pages are not prepared yet.`}>
          {l.label}<span className="adm-sr"> (coming soon)</span>
        </button>)}
    </div>
    <span className="adm-cu-you">{you ? <>Signed in as <b>{FOUNDER_NAME[you]}</b></> : "Signed in as a team member: founders sign off"}</span>
    {you && (remaining === 0
      ? <span className="adm-chip is-ok">All {topics} approved as {FOUNDER_NAME[you]}</span>
      : confirming
        ? <span className="adm-cu-confirm" role="group" aria-label={`Approve all as ${FOUNDER_NAME[you]}`}>
          <span>Confirm the teaching method and page order for all {remaining} remaining {remaining === 1 ? "topic" : "topics"} as {FOUNDER_NAME[you]}. Level sign-off is a separate step.</span>
          <button type="button" className="btn adm-btn" disabled={waiting}
            onClick={() => { setConfirming(false); save("all", { action: "approve-all-topics", level, founder: you, expectedUpdatedAt }); }}>Confirm</button>
          <button type="button" className="btn ghost adm-btn" onClick={() => setConfirming(false)}>Cancel</button>
        </span>
        : <div className="adm-cu-bulk">
          <button type="button" className="btn adm-btn" aria-describedby="cu-bulk-help" disabled={waiting} onClick={() => setConfirming(true)}>
            {busy === "all" ? "Approving…" : `Approve all as ${FOUNDER_NAME[you]}`}
          </button>
          <span className="adm-sub" id="cu-bulk-help">Use after you review every topic.</span>
        </div>)}
  </div>;
}
