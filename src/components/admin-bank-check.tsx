"use client";

// Workbooks > Bank check (UNI-270): runs the bank check on the whole level, a topic or a sheet, one request for each step
// (the level step, then each topic), and lists every problem in plain words with the capacity of each sheet. Every step
// names the version of the working copy that the page read; when the level changes between steps, the check stops. A
// report shows only while the page shows the copy that it checked. When the form closes (another level, or another
// page), the running check is aborted, so it sends no more steps.
import { useCallback, useRef, useState } from "react";
import type { CheckChoice } from "@/lib/admin-bank-check";
import type { SheetCapacity } from "@/lib/workbook-v2/build/freeze-bank";

interface StepAnswer { ok?: boolean; error?: string; problems?: string[]; capacity?: SheetCapacity[]; drawnSheets?: number }
/** `copy` is the working copy that the check read: the page shows the report only beside that copy. */
interface Result { copy: string; problems: string[]; capacity: SheetCapacity[]; drawn: number; stopped: string | null }

const attempts = (n: number) => `${n} ${n === 1 ? "attempt" : "attempts"}`;

export function CapacityTable({ capacity }: { capacity: readonly SheetCapacity[] }) {
  if (capacity.length === 0) return null;
  const warned = capacity.filter((s) => s.warnings.length > 0).length;
  return <>
    <p>{warned === 0 ? "No sheet repeats a question before its second attempt." : `${warned} ${warned === 1 ? "sheet repeats" : "sheets repeat"} a question before the second attempt.`}</p>
    <table className="adm-table">
      <thead><tr><th scope="col">Sheet</th><th scope="col">Attempts before a question repeats</th><th scope="col">Warning</th></tr></thead>
      <tbody>{capacity.map((s) => <tr key={s.sheet}>
        <th scope="row">{s.sheet}</th>
        <td>{s.exact ? attempts(s.attemptsWithoutRepeat) : `At most ${attempts(s.attemptsWithoutRepeat)}`}</td>
        <td>{s.warnings.length > 0 ? <ul className="rec-warn">{s.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul> : <span className="rec-quiet">None</span>}</td>
      </tr>)}</tbody>
    </table>
  </>;
}

export function AdminBankCheck({ levelId, copyVersion, choices }: { levelId: string; copyVersion: string; choices: CheckChoice[] }) {
  const [value, setValue] = useState(choices[0]?.value ?? "");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [checked, setChecked] = useState<Result | null>(null);
  const live = useRef<AbortController | null>(null);
  // A ref cleanup runs when the form leaves the page; the callback is stable, so a rerender never aborts the check.
  const abortOnClose = useCallback(() => () => live.current?.abort(), []);
  // After a refresh loads another working copy, a report of the old copy never shows beside the new copy's freeze.
  const result = checked?.copy === copyVersion ? checked : null;
  // After a refresh removes the picked sheet or topic, the pick falls back to the first choice (the whole level), so the
  // selector and the button always name the same choice.
  const picked = choices.some((c) => c.value === value) ? value : (choices[0]?.value ?? "");
  const run = async () => {
    const choice = choices.find((c) => c.value === picked);
    if (!choice) return;
    const ctrl = new AbortController();
    live.current = ctrl;
    setBusy(true);
    setChecked(null);
    const problems = new Set<string>(choice.problems);
    const capacity = new Map<string, SheetCapacity>();
    let [drawn, stopped] = [0, null as string | null];
    for (const [i, step] of choice.steps.entries()) {
      if (ctrl.signal.aborted) return;
      setProgress(`Step ${i + 1} of ${choice.steps.length}: ${step.kind === "level" ? "the whole level, without drawing" : `${step.sheets.length} ${step.sheets.length === 1 ? "sheet" : "sheets"}, drawn`}.`);
      try {
        const res = await fetch("/api/admin/bank-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "check", levelId, copyVersion, sheets: step.kind === "level" ? null : step.sheets }), signal: ctrl.signal });
        const answer = await res.json().catch(() => null) as StepAnswer | null;
        if (!res.ok || !answer?.ok) { stopped = answer?.error ?? `Step ${i + 1} did not work (${res.status}).`; break; }
        for (const p of answer.problems ?? []) problems.add(p);
        for (const s of answer.capacity ?? []) capacity.set(s.sheet, s);
        drawn += answer.drawnSheets ?? 0;
      } catch {
        if (ctrl.signal.aborted) return;
        stopped = `The answer to step ${i + 1} was lost. Run the check again.`;
        break;
      }
    }
    if (ctrl.signal.aborted) return;
    setChecked({ copy: copyVersion, problems: [...problems], capacity: [...capacity.values()], drawn, stopped });
    setProgress("");
    setBusy(false);
  };
  return <div ref={abortOnClose}>
    <div className="adm-filters" role="group" aria-label="What to check">
      <label>What to check
        <select value={picked} disabled={busy} onChange={(e) => setValue(e.target.value)}>{choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
      </label>
      <button type="button" className="btn adm-btn" disabled={busy || choices.length === 0} onClick={run}>{busy ? "Checking" : "Run the check"}</button>
    </div>
    {progress && <p role="status">{progress} A topic can take a few minutes.</p>}
    {result && <section aria-label="Check result">
      {result.stopped && <p role="alert" className="adm-note">The check stopped: {result.stopped}</p>}
      {result.problems.length === 0
        ? !result.stopped && <p role="status">No problems. {result.drawn} {result.drawn === 1 ? "sheet was" : "sheets were"} planned with every seed, and sample questions were drawn.</p>
        : <><p role="status"><b>{result.problems.length} {result.problems.length === 1 ? "problem" : "problems"}</b> to fix before the level can freeze:</p>
          <ul>{result.problems.map((p) => <li key={p}>{p}</li>)}</ul></>}
      <CapacityTable capacity={result.capacity} />
    </section>}
  </div>;
}
