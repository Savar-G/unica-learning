"use client";

// The pages-a-day choice on the Workbooks tab (UNI-225): three radio rows (more, fewer, keep as is), when the choice takes
// effect, and one Save button. The wording is `child-pace-copy.ts` (proposed, not approved: the card only renders while
// PACE_CHOICE_ENABLED is on). The server checks the choice and the book again (src/app/api/account/children/[id]/pace).
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MOST_PAGES_A_DAY } from "@/lib/workbook-v2/assemble/level-config";
import type { PaceChoiceState } from "@/lib/child-pace";
import { PACE_CHOICE_COPY as COPY } from "@/lib/child-pace-copy";
import type { PaceChoice } from "@/lib/workbook-v2/assemble/pace-choice";
import "./pace-choice-card.css";

export function PaceChoiceCard({ childId, name, state }: { childId: string; name: string; state: PaceChoiceState }) {
  const router = useRouter();
  const [choice, setChoice] = useState<PaceChoice>(state.selected);
  const [saved, setSaved] = useState<PaceChoice | null>(state.saved ? state.selected : null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    let status = 0;
    try {
      const res = await fetch(`/api/account/children/${childId}/pace`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ choice, book: state.book }) });
      status = res.status;
    } catch {}
    setBusy(false);
    if (status === 401) { router.push(`/sign-in?next=${encodeURIComponent(location.pathname)}`); return; }
    if (status === 200) { setSaved(choice); router.refresh(); return; }
    setSaved(null);
    if (status === 409) { setFailed(true); router.refresh(); return; } // A book was planned since this page opened: the page shows the newer one.
    setFailed(true);
  };

  return (
    <section className="pa-card pc" aria-labelledby={`pc-${childId}`}>
      <h2 id={`pc-${childId}`}>{COPY.title(name)}</h2>
      <p className="pc-note">{COPY.intro}</p>
      <fieldset className="pc-set" disabled={busy}>
        <legend>{COPY.legend(name)}</legend>
        {Object.values(state.options).map((o) => {
          if (o.pagesPerDay > MOST_PAGES_A_DAY) return null;
          const c = o.choice;
          return (
            <label key={c} className={`pc-row${choice === c ? " is-on" : ""}`}>
              <input type="radio" name={`pace-${childId}`} value={c} checked={choice === c} onChange={() => setChoice(c)} />
              <span className="pc-text">
                <b>{COPY.labels[c]}</b>
                <span>{COPY.detail(c, o.outcome, o.pagesPerDay, state.current)}</span>
                {c === "more" && o.overLimit && o.outcome === "more" && <span className="pc-warn">{COPY.longDay}</span>}
              </span>
            </label>
          );
        })}
      </fieldset>
      <p className="pc-note">{COPY.effect(state.book, name)}</p>
      <div className="pc-foot">
        <button type="button" className="pc-save" onClick={() => void save()} disabled={busy || choice === saved || state.options[choice].pagesPerDay > MOST_PAGES_A_DAY} aria-busy={busy}>{busy ? COPY.saving : COPY.save}</button>
        {saved !== null && choice === saved && !failed && <p className="pc-ok" role="status">{COPY.saved(state.book, state.options[saved].pagesPerDay)}</p>}
        {failed && <p className="pc-err" role="alert">{COPY.failed}</p>}
      </div>
    </section>
  );
}
