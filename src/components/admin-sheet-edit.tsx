"use client";
// The edit form of the sheet review page (UNI-269): each side's instruction, the caption of its worked example, its rows
// (how many questions, and each limit as the field its shape reads), and the defined questions of its word problem rows
// with their solver results. A save posts to the sheet's edit route, which checks it with the bank import's own check
// and writes a new revision of what changed; the page then reads again and shows the new revision, not reviewed.
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { fieldText, limitsFromFields, phrasingsFromLines, typedNumber, type EditPhrasing, type FieldText } from "@/lib/workbook-v2-review/sheet-edit-fields";
import type { SheetEdit, SheetEditView, Solved } from "@/lib/workbook-v2-review/sheet-edit";

export const editApi = (sheetId: string): string => `/api/admin/bank/sheets/${encodeURIComponent(sheetId)}/edit`;

interface RowState { id: string; shape: string; items: string; fields: FieldText[]; limits: unknown }
interface SideState { side: "front" | "back"; instruction: string; method: string; hasExample: boolean; template: string; example: Solved | null; rows: RowState[] }
interface SlotState { name: string; min: string; max: string; multipleOf: string }
interface QuestionState {
  id: string; revision: number; usedBy: string[]; slots: SlotState[]; unit: string; difficulty: string; solver: string;
  phrasings: EditPhrasing[] | null; phrasingsJson: string; results: Solved[];
}

export function startState(view: SheetEditView): { sides: SideState[]; questions: QuestionState[] } {
  return {
    sides: view.sides.map((s) => ({
      side: s.side, instruction: s.instruction, method: s.method ?? "", hasExample: s.hasExample, template: s.template, example: s.example,
      rows: s.rows.map((r) => ({ id: r.id, shape: r.shape, items: String(r.items), fields: r.fields.map(fieldText), limits: r.limits })),
    })),
    questions: view.questions.map((q) => ({
      ...q, difficulty: String(q.difficulty),
      slots: q.slots.map((s) => ({ name: s.name, min: String(s.min), max: String(s.max), multipleOf: String(s.multipleOf) })),
    })),
  };
}

/**
 * The edit the form sends, or the first field that does not read as JSON. A row whose limit fields were not edited sends
 * its limits as stored, and only the questions that were edited are sent, so a save never rewrites what nobody touched
 * (a typed field reads back in a canonical form: a word without spaces at its ends, a slot step of 1 left out).
 */
export function editOf(view: SheetEditView, sides: SideState[], questions: QuestionState[]): { ok: true; edit: SheetEdit } | { ok: false; problem: string } {
  const start = startState(view);
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const out: Partial<SheetEdit["sides"]> = {};
  for (const s of sides) {
    const rows: SheetEdit["sides"]["front"]["rows"] = [];
    for (const [k, r] of s.rows.entries()) {
      const before = start.sides.find((one) => one.side === s.side)?.rows[k];
      if (before && same(before.fields, r.fields)) {
        rows.push({ id: r.id, items: typedNumber(r.items), limits: r.limits });
        continue;
      }
      const read = limitsFromFields(r.fields);
      if (!read.ok) return { ok: false, problem: `Row "${r.id}": ${read.problem}` };
      rows.push({ id: r.id, items: typedNumber(r.items), limits: read.limits });
    }
    out[s.side] = { instruction: s.instruction, method: s.method.trim() === "" ? null : s.method, rows };
  }
  const qs: SheetEdit["questions"] = [];
  for (const q of questions) {
    if (same(start.questions.find((one) => one.id === q.id), q)) continue;
    let solver: unknown, phrasings: unknown;
    try { solver = JSON.parse(q.solver); } catch { return { ok: false, problem: `Question "${q.id}": the solver is not valid JSON.` }; }
    if (q.phrasings) phrasings = phrasingsFromLines(q.phrasings);
    else {
      try { phrasings = JSON.parse(q.phrasingsJson); } catch { return { ok: false, problem: `Question "${q.id}": the phrasings are not valid JSON.` }; }
    }
    const slots = Object.fromEntries(q.slots.map((s) => [s.name, { min: typedNumber(s.min), max: typedNumber(s.max), ...(s.multipleOf.trim() === "1" ? {} : { multipleOf: typedNumber(s.multipleOf) }) }]));
    qs.push({ id: q.id, slots, unit: q.unit, difficulty: typedNumber(q.difficulty), solver, phrasings });
  }
  return { ok: true, edit: { version: view.version, revision: view.revision, sides: out as SheetEdit["sides"], questions: qs } };
}

function SolvedLines({ solved }: { solved: Solved }) {
  return <p className="se-solved"><b>{solved.label}</b>{solved.lines.length > 0 ? `: ${solved.lines.join("; ")}` : ""}{solved.answer ? <> → <b>{solved.answer}</b></> : null}</p>;
}

function Field({ field, at, onChange }: { field: FieldText; at: string; onChange: (next: FieldText) => void }) {
  const id = `${at}-${field.name || "limits"}`;
  const label = field.name || "Limits (JSON)";
  if (field.kind === "range") {
    return (
      <div className="se-field">
        <span className="sr-label">{label}</span>
        <span className="se-range">
          <input aria-label={`${label} min`} inputMode="numeric" value={field.text} onChange={(e) => onChange({ ...field, text: e.target.value })} />
          <span aria-hidden="true">to</span>
          <input aria-label={`${label} max`} inputMode="numeric" value={field.max ?? ""} onChange={(e) => onChange({ ...field, max: e.target.value })} />
        </span>
      </div>
    );
  }
  const hint = field.kind === "numbers" ? "whole numbers, rising, with commas" : field.kind === "words" ? "ids, with commas" : null;
  return (
    <div className={`se-field${field.kind === "json" ? " is-wide" : ""}`}>
      <label className="sr-label" htmlFor={id}>{label}{hint ? <span className="se-hint"> ({hint})</span> : null}</label>
      {field.kind === "json"
        ? <textarea id={id} className="sr-text se-mono" rows={4} value={field.text} onChange={(e) => onChange({ ...field, text: e.target.value })} />
        : <input id={id} inputMode={field.kind === "number" ? "numeric" : undefined} value={field.text} onChange={(e) => onChange({ ...field, text: e.target.value })} />}
    </div>
  );
}

export function SheetEditForm({ view }: { view: SheetEditView }) {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  const [busy, setBusy] = useState(false);
  const [{ sides, questions }, setState] = useState(() => startState(view));
  const [problems, setProblems] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  // A save refreshes the page with the new revision and level version: the form starts again from what was saved, and
  // keeps the message of the save (state set while rendering, as React advises for a prop that changes).
  const formKey = `${view.revision}-${view.version}`;
  const [shownKey, setShownKey] = useState(formKey);
  if (shownKey !== formKey) {
    setShownKey(formKey);
    setState(startState(view));
  }
  const waiting = busy || refreshing;

  const setSide = (i: number, next: Partial<SideState>) => setState((s) => ({ ...s, sides: s.sides.map((one, j) => (j === i ? { ...one, ...next } : one)) }));
  const setRow = (i: number, r: number, next: Partial<RowState>) => setState((s) => ({
    ...s, sides: s.sides.map((one, j) => (j === i ? { ...one, rows: one.rows.map((row, k) => (k === r ? { ...row, ...next } : row)) } : one)),
  }));
  const setQuestion = (i: number, next: Partial<QuestionState>) => setState((s) => ({ ...s, questions: s.questions.map((one, j) => (j === i ? { ...one, ...next } : one)) }));

  async function save() {
    if (waiting) return;
    const built = editOf(view, sides, questions);
    setSaved(null);
    if (!built.ok) { setProblems([built.problem]); return; }
    setBusy(true);
    setProblems([]);
    try {
      const r = await fetch(editApi(view.sheetId), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(built.edit) });
      const data = (await r.json().catch(() => null)) as { ok?: unknown; error?: unknown; problems?: unknown; revision?: unknown; unchanged?: unknown } | null;
      if (!r.ok || data?.ok !== true) {
        const listed = Array.isArray(data?.problems) ? data.problems.filter((p): p is string => typeof p === "string") : [];
        setProblems([typeof data?.error === "string" ? data.error : "Could not save. Try again.", ...listed]);
        return;
      }
      const message = data.unchanged === true ? "Nothing changed, so nothing was saved."
        : "Saved. What changed is at its next revision and needs a new review; earlier decisions stay on their own revision.";
      setSaved(message);
      start(() => router.refresh());
    } catch {
      setProblems(["Could not reach the server. Check the connection and try again."]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sr-panel se-panel" aria-labelledby="se-title">
      <h2 id="se-title">Edit revision {view.revision}</h2>
      <p className="adm-sub">A save is checked like the bank import, and makes the next revision of what changed. It needs approval again; earlier decisions stay on their own revision.</p>
      {view.problem ? <p className="sr-error" role="status">{view.problem}</p> : null}
      {sides.map((s, i) => (
        <fieldset key={s.side} className="se-side">
          <legend>{s.side === "front" ? "Front" : "Back"} <span className="se-hint">template {s.template}</span></legend>
          <label className="sr-label" htmlFor={`se-${s.side}-instruction`}>Instruction</label>
          <input id={`se-${s.side}-instruction`} value={s.instruction} onChange={(e) => setSide(i, { instruction: e.target.value })} />
          {s.hasExample || s.method !== "" ? (
            <>
              <label className="sr-label" htmlFor={`se-${s.side}-method`}>Worked example caption (the method, one line)</label>
              <input id={`se-${s.side}-method`} value={s.method} onChange={(e) => setSide(i, { method: e.target.value })} />
            </>
          ) : null}
          {s.example ? <div className="se-example"><span className="sr-label">Worked example now</span><SolvedLines solved={s.example} /></div> : null}
          {s.rows.map((r, k) => (
            <div key={r.id} className="se-row">
              <p className="se-row-head"><b>Row {r.id}</b> <span className="se-hint">{r.shape}</span></p>
              <div className="se-fields">
                <div className="se-field">
                  <label className="sr-label" htmlFor={`se-${s.side}-${r.id}-items`}>Questions</label>
                  <input id={`se-${s.side}-${r.id}-items`} inputMode="numeric" value={r.items} onChange={(e) => setRow(i, k, { items: e.target.value })} />
                </div>
                {r.fields.map((f, n) => (
                  <Field key={f.name || n} field={f} at={`se-${s.side}-${r.id}`} onChange={(next) => setRow(i, k, { fields: r.fields.map((one, m) => (m === n ? next : one)) })} />
                ))}
              </div>
            </div>
          ))}
        </fieldset>
      ))}
      {questions.length > 0 ? (
        <fieldset className="se-side">
          <legend>Defined questions</legend>
          {questions.map((q, i) => (
            <div key={q.id} className="se-row">
              <p className="se-row-head"><b>{q.id}</b> <span className="se-hint">revision {q.revision}{q.usedBy.length > 1 ? `, used by ${q.usedBy.length} sheets: an edit changes all of them` : ""}</span></p>
              {q.results.length > 0 ? q.results.map((r) => <SolvedLines key={r.label} solved={r} />) : <p className="se-hint">No solver result: the sheet does not read right now.</p>}
              <div className="se-fields">
                {q.slots.map((slot, n) => (
                  <div key={slot.name} className="se-field">
                    <span className="sr-label">{slot.name}</span>
                    <span className="se-range">
                      <input aria-label={`${slot.name} min`} inputMode="numeric" value={slot.min} onChange={(e) => setQuestion(i, { slots: q.slots.map((one, m) => (m === n ? { ...one, min: e.target.value } : one)) })} />
                      <span aria-hidden="true">to</span>
                      <input aria-label={`${slot.name} max`} inputMode="numeric" value={slot.max} onChange={(e) => setQuestion(i, { slots: q.slots.map((one, m) => (m === n ? { ...one, max: e.target.value } : one)) })} />
                      <span aria-hidden="true">step</span>
                      <input aria-label={`${slot.name} multiple of`} inputMode="numeric" value={slot.multipleOf} onChange={(e) => setQuestion(i, { slots: q.slots.map((one, m) => (m === n ? { ...one, multipleOf: e.target.value } : one)) })} />
                    </span>
                  </div>
                ))}
                <div className="se-field">
                  <label className="sr-label" htmlFor={`se-q-${q.id}-unit`}>Unit</label>
                  <input id={`se-q-${q.id}-unit`} value={q.unit} onChange={(e) => setQuestion(i, { unit: e.target.value })} />
                </div>
                <div className="se-field">
                  <label className="sr-label" htmlFor={`se-q-${q.id}-difficulty`}>Difficulty</label>
                  <input id={`se-q-${q.id}-difficulty`} inputMode="numeric" value={q.difficulty} onChange={(e) => setQuestion(i, { difficulty: e.target.value })} />
                </div>
                <div className="se-field is-wide">
                  <label className="sr-label" htmlFor={`se-q-${q.id}-solver`}>Solver formula (JSON)</label>
                  <textarea id={`se-q-${q.id}-solver`} className="sr-text se-mono" rows={3} value={q.solver} onChange={(e) => setQuestion(i, { solver: e.target.value })} />
                </div>
                {q.phrasings ? q.phrasings.map((p, n) => (
                  <div key={p.id} className="se-field is-wide">
                    <label className="sr-label" htmlFor={`se-q-${q.id}-p-${p.id}`}>Phrasing {p.id} (words with one space between)</label>
                    <textarea id={`se-q-${q.id}-p-${p.id}`} className="sr-text" rows={2} value={p.text} onChange={(e) => setQuestion(i, { phrasings: q.phrasings!.map((one, m) => (m === n ? { ...one, text: e.target.value } : one)) })} />
                  </div>
                )) : (
                  <div className="se-field is-wide">
                    <label className="sr-label" htmlFor={`se-q-${q.id}-phrasings`}>Phrasings (JSON: they hold typed math)</label>
                    <textarea id={`se-q-${q.id}-phrasings`} className="sr-text se-mono" rows={6} value={q.phrasingsJson} onChange={(e) => setQuestion(i, { phrasingsJson: e.target.value })} />
                  </div>
                )}
              </div>
            </div>
          ))}
        </fieldset>
      ) : null}
      <div className="sr-form-row">
        <button type="button" className="adm-btn" disabled={waiting} onClick={() => void save()}>Save</button>
        <button type="button" className="adm-btn is-quiet" disabled={waiting} onClick={() => { setState(startState(view)); setProblems([]); setSaved(null); }}>Undo my edits</button>
      </div>
      {saved ? <p className="adm-sub" role="status">{saved}</p> : null}
      {problems.length > 0 ? (
        <div className="sr-error" role="alert">
          <p>{problems[0]}</p>
          {problems.length > 1 ? <ul className="sr-problems">{problems.slice(1).map((p, i) => <li key={i}>{p}</li>)}</ul> : null}
        </div>
      ) : null}
    </section>
  );
}
