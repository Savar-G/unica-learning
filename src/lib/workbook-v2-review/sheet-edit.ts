import { checkDraft, draftFromRows } from "@/lib/workbook-v2-bank/draft";
import { planImport } from "@/lib/workbook-v2-bank/import-draft";
import { sheetSnapshot } from "@/lib/workbook-v2-bank/sheet-inputs";
import type { BankStore, LevelRows } from "@/lib/workbook-v2-bank/types";
import { validateSnapshot, type Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import { answerLine, type Side } from "@/lib/workbook-v2/contract";
import { canonicalJson } from "@/lib/workbook-v2/hash";
import { workedExample } from "@/lib/workbook-v2/layout/example";
import { questionText, TEMPLATES } from "@/lib/workbook-v2/layout/templates";
import { STORY_SHAPE_ID } from "@/lib/workbook-v2/shapes/story";
import { solveStory } from "@/lib/workbook-v2/themes/fraction-story";
import { rangeCount, rangeValue } from "@/lib/workbook-v2/themes/ranges";
import type { DefinedQuestion } from "@/lib/workbook-v2/themes/types";
import { limitFields, type EditPhrasing, type LimitField } from "./sheet-edit-fields";

export * from "./sheet-edit-fields";

type Rec = Record<string, unknown>;
const SIDES = ["front", "back"] as const satisfies readonly Side[];
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRec) : []);
const isWhole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);

export interface Solved { label: string; lines: string[]; answer: string }

export interface EditRow { id: string; shape: string; items: number; fields: LimitField[]; limits: unknown }
export interface EditSide {
  side: Side;
  instruction: string;
  template: string;
  method: string | null;
  hasExample: boolean;
  example: Solved | null;
  rows: EditRow[];
}

export interface EditQuestion {
  id: string;
  revision: number;
  usedBy: string[];
  slots: { name: string; min: number; max: number; multipleOf: number }[];
  unit: string;
  difficulty: number;
  solver: string;
  phrasings: EditPhrasing[] | null;
  phrasingsJson: string;
  results: Solved[];
}

export interface SheetEditView {
  sheetId: string;
  revision: number;
  version: string | null;
  sides: EditSide[];
  questions: EditQuestion[];
  problem: string | null;
}

const storyIds = (sheet: Rec): string[] =>
  SIDES.flatMap((side) => recs((sheet[side] as Rec | undefined)?.rows).filter((row) => row.shape === STORY_SHAPE_ID).flatMap((row) =>
    (isRec(row.limits) && Array.isArray(row.limits.questions) ? row.limits.questions.filter((id): id is string => typeof id === "string") : [])));

function solvedWith(question: DefinedQuestion, label: string, values: Record<string, number>): Solved {
  const solved = solveStory(question.solver, values);
  const numbers = Object.entries(values).map(([name, value]) => `${name} ${value}`).join(", ");
  return solved.ok
    ? { label: numbers ? `${label}: ${numbers}` : label, lines: solved.lines, answer: solved.value }
    : { label: numbers ? `${label}: ${numbers}` : label, lines: [solved.problem], answer: "" };
}

export function solverResults(question: DefinedQuestion): Solved[] {
  const slots = Object.entries(question.slots);
  const at = (end: "first" | "last") => Object.fromEntries(slots.map(([name, range]) => [name, rangeValue(range, end === "first" ? 0 : rangeCount(range) - 1)]));
  const smallest = solvedWith(question, "Smallest numbers", at("first"));
  if (slots.every(([, range]) => rangeCount(range) === 1)) return [smallest];
  return [smallest, solvedWith(question, "Largest numbers", at("last"))];
}

function phrasingLines(phrasings: unknown): EditPhrasing[] | null {
  const list = recs(phrasings);
  if (list.length !== (Array.isArray(phrasings) ? phrasings.length : -1)) return null;
  const lines: EditPhrasing[] = [];
  for (const phrasing of list) {
    const tokens = recs(phrasing.tokens);
    if (typeof phrasing.id !== "string" || tokens.length === 0 || tokens.some((t) => Object.keys(t).length !== 1 || typeof t.word !== "string")) return null;
    lines.push({ id: phrasing.id, text: tokens.map((t) => t.word as string).join(" ") });
  }
  return lines;
}

export function sheetEditView(rows: LevelRows, sheetId: string): SheetEditView | null {
  const row = rows.sheets.find((s) => s.sheet_id === sheetId);
  const draft = draftFromRows(rows);
  const sheet = recs(draft?.sheets).find((s) => s.id === sheetId);
  if (!row || row.status === "retired" || !draft || !sheet) return null;
  const one = sheetSnapshot(rows, sheetId);
  const read = one ? validateSnapshot(one) : null;
  const snapshot: Snapshot | null = read?.ok ? read.snapshot : null;
  const problem = read?.ok ? null : "This sheet does not read as a snapshot right now, so its worked examples and solver results are not shown. Its problems are listed with the pages.";
  const built = snapshot?.sheets.get(sheetId) ?? null;
  const sides = SIDES.map((side): EditSide => {
    const raw = sheet[side] as Rec;
    const template = String(raw.template);
    const hasExample = Boolean(TEMPLATES.get(template)?.sides[side].example);
    const worked = built && hasExample ? workedExample(built, side) : null;
    return {
      side, instruction: String(raw.instruction), template, method: typeof raw.method === "string" ? raw.method : null, hasExample,
      example: worked ? { label: questionText(worked.face, worked.answer), lines: worked.steps.slice(0, -1).map((s) => s.text), answer: answerLine(worked.answer) } : null,
      rows: recs(raw.rows).map((r) => ({ id: String(r.id), shape: String(r.shape), items: Number(r.items), fields: limitFields(r.limits), limits: r.limits })),
    };
  });
  const cited = [...new Set(storyIds(sheet))];
  const liveSheets = recs(draft.sheets);
  const questions = cited.flatMap((id): EditQuestion[] => {
    const q = recs(draft.questions).find((one) => one.id === id);
    const stored = rows.questions.find((one) => one.id === id && one.status !== "retired");
    if (!q || !stored) return [];
    const parsed = snapshot?.stories?.questions.get(id);
    const slots = isRec(q.slots) ? Object.entries(q.slots).filter(([, s]) => isRec(s)).map(([name, s]) => {
      const slot = s as Rec;
      return { name, min: Number(slot.min), max: Number(slot.max), multipleOf: isWhole(slot.multipleOf) ? slot.multipleOf : 1 };
    }) : [];
    return [{
      id, revision: stored.revision, usedBy: liveSheets.filter((s) => storyIds(s).includes(id)).map((s) => String(s.id)), slots,
      unit: String(q.unit), difficulty: Number(q.difficulty), solver: JSON.stringify(q.solver, null, 2),
      phrasings: phrasingLines(q.phrasings), phrasingsJson: JSON.stringify(q.phrasings, null, 2), results: parsed ? solverResults(parsed) : [],
    }];
  });
  return { sheetId, revision: row.revision, version: rows.version, sides, questions, problem };
}

export interface SheetEdit {
  version: string | null;
  revision: number;
  sides: Record<Side, { instruction: string; method: string | null; rows: { id: string; items: unknown; limits: unknown }[] }>;
  questions: { id: string; slots: unknown; unit: unknown; difficulty: unknown; solver: unknown; phrasings: unknown }[];
}

export const MOST_EDIT_BYTES = 256 * 1024;

const only = (body: Rec, keys: readonly string[]) => Object.keys(body).every((k) => keys.includes(k));

export function parseSheetEdit(body: unknown): { ok: true; edit: SheetEdit } | { ok: false; error: string } {
  const bad = (error: string) => ({ ok: false as const, error });
  if (!isRec(body) || !only(body, ["version", "revision", "sides", "questions"])) return bad("The request is not a sheet edit.");
  if (body.version !== null && typeof body.version !== "string") return bad("The edit names the level version it was read from: reload the sheet.");
  if (!isWhole(body.revision) || body.revision < 1) return bad("The edit names the sheet revision it was read from: reload the sheet.");
  if (!isRec(body.sides) || !only(body.sides, SIDES)) return bad("The edit has a front and a back.");
  for (const side of SIDES) {
    const raw = body.sides[side];
    if (!isRec(raw) || !only(raw, ["instruction", "method", "rows"]) || typeof raw.instruction !== "string") return bad(`The ${side} needs its instruction.`);
    if (raw.method !== null && typeof raw.method !== "string") return bad(`The method of the ${side} is text or nothing.`);
    if (!Array.isArray(raw.rows) || raw.rows.some((r) => !isRec(r) || !only(r, ["id", "items", "limits"]) || typeof r.id !== "string")) return bad(`The rows of the ${side} are not rows of the form.`);
  }
  if (!Array.isArray(body.questions) || body.questions.some((q) => !isRec(q) || !only(q, ["id", "slots", "unit", "difficulty", "solver", "phrasings"]) || typeof q.id !== "string")) {
    return bad("The questions are not questions of the form.");
  }
  return { ok: true, edit: body as unknown as SheetEdit };
}

export type SheetEditResult =
  | { status: "saved"; revision: number; questions: { id: string; revision: number }[]; unchanged: boolean }
  | { status: "refused"; problems: string[] }
  | { status: "unknown-sheet" };

export const CHANGED_SINCE = "This sheet or its level changed since the form was opened, so nothing was saved. Reload the page and make the edit again.";

export async function saveSheetEdit(store: BankStore, levelId: string, sheetId: string, edit: SheetEdit): Promise<SheetEditResult> {
  const refused = (...problems: string[]): SheetEditResult => ({ status: "refused", problems });
  const rows = await store.readLevel(levelId);
  const stored = rows.sheets.find((s) => s.sheet_id === sheetId);
  if (!stored) return { status: "unknown-sheet" };
  if (stored.status === "retired") return refused("This sheet is retired: it takes no edit.");
  if (rows.version !== edit.version || stored.revision !== edit.revision) return refused(CHANGED_SINCE);
  const read = draftFromRows(rows);
  const draft = read ? structuredClone(read) : null;
  const sheet = recs(draft?.sheets).find((s) => s.id === sheetId);
  if (!draft || !sheet) return { status: "unknown-sheet" };
  const cited = new Set(storyIds(sheet));
  for (const side of SIDES) {
    const raw = sheet[side] as Rec;
    const given = edit.sides[side];
    const before = recs(raw.rows);
    if (before.length !== given.rows.length || before.some((r, i) => r.id !== given.rows[i].id)) return refused(`The rows of the ${side} are not the sheet's rows. Reload the page.`);
    raw.instruction = given.instruction;
    if (given.method === null || given.method.trim() === "") delete raw.method;
    else raw.method = given.method;
    before.forEach((r, i) => { r.items = given.rows[i].items; r.limits = given.rows[i].limits; });
  }
  const questions = recs(draft.questions);
  for (const given of edit.questions) {
    const q = questions.find((one) => one.id === given.id);
    if (!q || !cited.has(given.id)) return refused(`The question "${given.id}" is not a question of this sheet.`);
    Object.assign(q, { slots: given.slots, unit: given.unit, difficulty: given.difficulty, solver: given.solver, phrasings: given.phrasings });
  }
  const checked = checkDraft(draft);
  if (!checked.ok) return refused(...checked.problems);
  const { write, counts } = planImport(rows, checked.rows);
  const outside = [
    ...write.topics.map((t) => `topic ${t.id}`), ...write.scenarios.map((s) => `scenario ${s.id}`), ...write.regionPacks.map((p) => `region pack ${p.id}`),
    ...write.sheets.filter((s) => s.sheet_id !== sheetId).map((s) => `sheet ${s.sheet_id}`), ...write.questions.filter((q) => !cited.has(q.id)).map((q) => `question ${q.id}`),
  ];
  if (canonicalJson(write.level) !== canonicalJson(rows.level)) outside.push(`the level ${levelId}`);
  if (outside.length > 0 || counts.added > 0 || counts.retired > 0) {
    return refused(`This save would also change ${outside.join(", ") || "items outside this sheet"}, so nothing was saved. Import the level's draft to settle it.`);
  }
  if (write.sheets.length === 0 && write.questions.length === 0) return { status: "saved", revision: stored.revision, questions: [], unchanged: true };
  const written = await store.writeLevel(write);
  if (!written.ok) return refused(written.problem.endsWith("it changed since it was read") ? CHANGED_SINCE : written.problem);
  return {
    status: "saved", revision: write.sheets.find((s) => s.sheet_id === sheetId)?.revision ?? stored.revision,
    questions: write.questions.map((q) => ({ id: q.id, revision: q.revision })), unchanged: false,
  };
}
