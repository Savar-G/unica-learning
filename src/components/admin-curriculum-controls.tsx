"use client";
// The Curriculum page's controls (UNI-284): the save call, a founder's mark, a missing sheet's toggle, and the head's
// level tabs and "Approve all" button. A founder's own mark is a button; the other founder's mark is a status only,
// since the server records approval only for the signed-in founder. After a save the page reads again.
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FOUNDER_NAME, type CurriculumAction, type CurriculumFounder, type Signed } from "@/lib/admin-curriculum";
import "./admin-curriculum.css";

export const CURRICULUM_API = "/api/admin/curriculum";

/** One save at a time: `busy` names the control that saves, and every control waits while one saves or the page reads again. */
export function useCurriculumSave() {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function save(key: string, body: CurriculumAction) {
    setBusy(key);
    setError(null);
    try {
      const r = await fetch(CURRICULUM_API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = (await r.json().catch(() => null)) as { error?: unknown } | null;
      if (!r.ok) {
        setError(typeof data?.error === "string" ? data.error : "Could not save. Try again.");
        return;
      }
      start(() => router.refresh());
    } catch {
      setError("Could not reach the server. Check the connection and try again.");
    } finally {
      setBusy(null);
    }
  }
  return { save, busy, waiting: busy !== null || refreshing, error };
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

/** The head of the page: the level tabs, who is signed in, and "Approve all" for the signed-in founder. */
export function CurriculumHeadActions({ levels, level, you, signedByYou, topics }: {
  levels: readonly LevelTab[]; level: string; you: CurriculumFounder | null; signedByYou: number; topics: number;
}) {
  const { save, busy, waiting, error } = useCurriculumSave();
  const allSigned = signedByYou >= topics;
  return <div className="adm-cu-head">
    <div className="adm-cu-tabs" role="group" aria-label="Level">
      {levels.map((l) => l.ready
        ? <button key={l.id} type="button" className="adm-cu-tab is-on" aria-pressed={l.id === level}>{l.label}</button>
        : <button key={l.id} type="button" className="adm-cu-tab" disabled title={`Level ${l.id} is coming soon: its pages are not prepared yet.`}>
          {l.label}<span className="adm-sr"> (coming soon)</span>
        </button>)}
    </div>
    <span className="adm-cu-you">{you ? <>Signed in as <b>{FOUNDER_NAME[you]}</b></> : "Signed in as a team member: founders sign off"}</span>
    {you && <button type="button" className="btn adm-btn" disabled={waiting || allSigned}
      onClick={() => save("all", { action: "approve-all-topics", level, founder: you })}>
      {busy === "all" ? "Approving…" : allSigned ? `All ${topics} approved as ${FOUNDER_NAME[you]}` : `Approve all as ${FOUNDER_NAME[you]}`}
    </button>}
    {error && <p className="adm-cu-error" role="alert">{error}</p>}
  </div>;
}
