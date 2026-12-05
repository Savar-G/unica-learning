// Test rows (UNI-313): the questions of the placement test that a topic of a bank snapshot holds. A test row is either
// a shape row (a shape and its limits), whose every answer the shape computes twice as every v2 row is checked (the
// answer, then solveAgain on the rows the page prints), or one question with no shape yet, whose answer two people
// entered with the same result. Each question has a typed numeric answer in one of three forms: one box, two boxes for a
// fraction, or two boxes for a quotient and a remainder. A question is known by what the child sees: the rows it prints,
// with no space, so two rows that print the same question give one question. Word problems never give test rows.
import { answerLine, greatestCommonDivisor, type Answer, type AnswerKind, type Face } from "../contract";
import { questionRows } from "../checks/printed-answers";
import { canonicalJson } from "../hash";
import { itemRegions } from "../layout/build-pages";
import { placeProblem, TEMPLATES, type PageTemplate } from "../layout/templates";
import type { Shape, ShapeLibrary } from "../shapes";
import { isRecord, questionKey } from "../shapes/shape";
import { STORY_SHAPE_ID } from "../shapes/story";
import { isId, type FieldReader } from "./fields";

/** The answer forms of a test question: one box, two boxes for a fraction, two boxes for a quotient and a remainder. */
export const TEST_FORMS = ["number", "fraction", "quotient_remainder"] as const;
export type TestForm = (typeof TEST_FORMS)[number];
const BOXES: Readonly<Record<TestForm, number>> = { number: 1, fraction: 2, quotient_remainder: 2 };
const FORM_WORDS: Readonly<Record<TestForm, string>> = {
  number: "one number in one box",
  fraction: "a fraction in two boxes",
  quotient_remainder: "a quotient and a remainder in two boxes",
};

/** The answer kinds that are numbers. A topic whose rows give any other kind teaches an expression skill. */
export const NUMERIC_ANSWER_KINDS: ReadonlySet<AnswerKind> = new Set(["whole-number", "digit", "quantity", "fraction", "improper-fraction", "decimal", "signed-number"]);
const ONE_BOX_KINDS: ReadonlySet<AnswerKind> = new Set(["whole-number", "digit", "decimal", "signed-number"]);

/** The most questions that one shape row gives the test. One wide row may give all the questions of a topic. */
export const ROW_QUESTIONS = 30;

/** One answer of a question with no shape, and the person who entered it. */
export interface TestEntry { by: string; answer: string[] }
interface TestRowBase {
  id: string;
  form: TestForm;
  /** Only for the fraction form: the child must write the fraction in lowest terms. */
  lowestTerms?: boolean;
  /** The workbook skill (a shape id of the topic's sheets) that a numeric row of an expression topic stands for. */
  standsFor?: string;
  /** The sheet of the topic the row was taken from, when it was taken from one. Never a sheet of word problems. */
  fromSheet?: string;
}
export interface ShapeTestRow extends TestRowBase { shape: string; limits: unknown }
export interface EnteredTestRow extends TestRowBase { prompt: string; entries: TestEntry[] }
export type TestRow = ShapeTestRow | EnteredTestRow;

/** One checked test question. `key` is what the child sees, with no space: two questions with one key are one question. */
export interface CheckedTestQuestion { id: string; prompt: string; key: string; form: TestForm; boxes: string[]; lowestTerms: boolean }
export type CheckedRow = { ok: true; questions: CheckedTestQuestion[] } | { ok: false; problem: string };

const COMMON_FIELDS = ["lowestTerms", "standsFor", "fromSheet"];
const MAX_PROMPT = 200;
const MAX_PERSON = 200;
const WHOLE = /^\d+$/;
const NUMBER = /^-?\d+(\.\d+)?$/;
/** The most digits a box of an answer has: what the test pad takes (MAX_BOX_DIGITS in test-screen.ts, UNI-321). */
export const MAX_ANSWER_DIGITS = 9;

export const isShapeRow = (row: TestRow): row is ShapeTestRow => Object.hasOwn(row, "shape");
/** What a child sees, as a key: the text with no space. */
export const seenKey = (prompt: string): string => prompt.replace(/\s+/g, "");

function readEntry(r: FieldReader, place: string, raw: unknown, index: number): TestEntry | null {
  const at = `${place}, entry ${index + 1}`;
  const fields = r.object(at, raw, ["by", "answer"]);
  if (!fields) return null;
  const by = r.text(at, fields, "by", MAX_PERSON);
  const answer = Array.isArray(fields.answer) && fields.answer.length > 0 && fields.answer.every((box) => typeof box === "string") ? (fields.answer as string[]) : null;
  if (!answer) r.problem(at, "answer must be a list of the texts of its boxes");
  return by !== null && answer ? { by, answer } : null;
}

function readTestRow(r: FieldReader, place: string, raw: unknown, index: number, shapes: ShapeLibrary): TestRow | null {
  const at = `${place}, test row ${isRecord(raw) && isId(raw.id) ? `"${raw.id}"` : index + 1}`;
  const shaped = isRecord(raw) && Object.hasOwn(raw, "shape");
  const fields = r.object(at, raw, shaped ? ["id", "shape", "limits", "form"] : ["id", "prompt", "entries", "form"], COMMON_FIELDS);
  if (!fields) return null;
  const before = r.problems.length;
  const id = r.id(at, fields);
  const form = TEST_FORMS.find((one) => one === fields.form);
  if (!form) r.problem(at, `form must be one of ${TEST_FORMS.map((one) => `"${one}"`).join(", ")}`);
  if (Object.hasOwn(fields, "lowestTerms") && typeof fields.lowestTerms !== "boolean") r.problem(at, "lowestTerms must be true or false");
  if (fields.lowestTerms === true && form !== "fraction") r.problem(at, "only a fraction row can ask for lowest terms");
  if (Object.hasOwn(fields, "standsFor") && !(typeof fields.standsFor === "string" && shapes.has(fields.standsFor))) r.problem(at, `standsFor must name a shape of the workbook, and it is ${JSON.stringify(fields.standsFor)}`);
  if (Object.hasOwn(fields, "fromSheet") && !isId(fields.fromSheet)) r.problem(at, "fromSheet must be the id of a sheet");
  const common = {
    ...(fields.lowestTerms === true ? { lowestTerms: true } : {}),
    ...(typeof fields.standsFor === "string" ? { standsFor: fields.standsFor } : {}),
    ...(typeof fields.fromSheet === "string" ? { fromSheet: fields.fromSheet } : {}),
  };
  if (shaped) {
    if (fields.shape === STORY_SHAPE_ID) r.problem(at, "a word problem is never a test row: test rows are not taken from word sheets");
    const shape = typeof fields.shape === "string" && fields.shape !== STORY_SHAPE_ID ? shapes.get(fields.shape) : undefined;
    if (!shape && fields.shape !== STORY_SHAPE_ID) r.problem(at, `there is no shape ${JSON.stringify(fields.shape)}`);
    const limits = shape?.readLimits(fields.limits);
    if (limits && !limits.ok) r.problem(at, limits.problem);
    if (r.problems.length > before || !id || !form || !shape) return null;
    return { id, shape: shape.id, limits: fields.limits, form, ...common };
  }
  const prompt = r.text(at, fields, "prompt", MAX_PROMPT);
  const entries = r.list(at, fields, "entries").map((entry, i) => readEntry(r, at, entry, i));
  if (r.problems.length > before || !id || !form || prompt === null) return null;
  return { id, prompt, entries: entries as TestEntry[], form, ...common };
}

/** The test rows of a topic, read for their form only (checkedRow checks their answers), or null after a problem. */
export function readTestRows(r: FieldReader, place: string, raw: unknown, shapes: ShapeLibrary): TestRow[] | null {
  if (!Array.isArray(raw)) {
    r.problem(place, "test must be a list of test rows");
    return null;
  }
  const before = r.problems.length;
  const rows = raw.map((row, i) => readTestRow(r, place, row, i, shapes));
  r.unique("test row id", rows.map((row) => row?.id ?? null), place);
  return r.problems.length > before ? null : (rows as TestRow[]);
}

/** The boxes of an answer in a form, or why the answer does not take the form. */
function boxesOf(values: readonly string[], form: TestForm, lowestTerms: boolean): string[] | string {
  const [top, bottom] = values;
  const fits = values.length === BOXES[form] && (form === "number" ? NUMBER.test(top) : WHOLE.test(top) && WHOLE.test(bottom) && (form !== "fraction" || Number(bottom) > 0));
  if (!fits) return `which is not ${FORM_WORDS[form]}`;
  // A longer answer could never be typed on the test pad.
  if (values.some((box) => box.replace(/\D/g, "").length > MAX_ANSWER_DIGITS)) return `which has more than ${MAX_ANSWER_DIGITS} digits in a box, more than the test pad takes`;
  if (lowestTerms && greatestCommonDivisor(Number(top), Number(bottom)) !== 1) return "which is not in lowest terms";
  return [...values];
}

/** The texts of the boxes of a shape's answer in a form, or null when the answer does not take the form. */
function shapeValues({ parts }: Answer, form: TestForm): string[] | null {
  if (form === "number") return parts.length === 1 && ONE_BOX_KINDS.has(parts[0].kind) ? [parts[0].value] : null;
  if (form === "fraction") return parts.length === 1 ? (/^(\d+)\/(\d+)$/.exec(parts[0].value)?.slice(1) ?? null) : null;
  const [quotient, remainder] = parts;
  return parts.length === 2 && quotient.name === "quotient" && remainder.name === "remainder" ? [quotient.value, remainder.value] : null;
}

/** The rows that the page prints for a question: in the first place of the first template that takes it. */
function printedRows(face: Face, answer: Answer, templates: ReadonlyMap<string, PageTemplate>): string[] | null {
  for (const template of templates.values()) {
    for (const place of [...template.sides.front.places, ...template.sides.back.places]) {
      if (placeProblem(template, place, face, answer) === null) return questionRows(itemRegions(place, { id: "t", number: 1, face, answer }, (name) => name), face);
    }
  }
  return null;
}

/** Up to ROW_QUESTIONS different questions of the limits, the same ones for the same limits whatever the row. */
function sampleOf(shape: Shape, limits: unknown): unknown[] {
  if (shape.list) return shape.list(limits).slice(0, ROW_QUESTIONS);
  const found = new Map<string, unknown>();
  for (let i = 0; i < 4 * ROW_QUESTIONS && found.size < ROW_QUESTIONS; i++) {
    const { question } = shape.generate(limits, `test-${i}`);
    found.set(questionKey(shape, question), question);
  }
  return [...found.values()];
}

function checkedShapeRow(row: ShapeTestRow, shape: Shape, templates: ReadonlyMap<string, PageTemplate>): CheckedRow {
  const limits = shape.readLimits(row.limits);
  if (!limits.ok) return { ok: false, problem: limits.problem };
  const questions: CheckedTestQuestion[] = [];
  for (const question of sampleOf(shape, limits.limits)) {
    const answer = shape.answer(question);
    const rows = printedRows(shape.face(question), answer, templates);
    if (!rows) return { ok: false, problem: `no page template prints the question ${canonicalJson(question)}, so its answer cannot be computed a second time` };
    const prompt = rows.join("\n");
    const again = shape.solveAgain(rows);
    if (!again || canonicalJson(again.answer) !== canonicalJson(answer) || canonicalJson(again.question) !== canonicalJson(question)) {
      return { ok: false, problem: `the question ${JSON.stringify(rows.join(" "))} has the answer "${answerLine(answer)}" by one computation and ${again ? `"${answerLine(again.answer)}"` : "none"} by another, so its answer is not checked` };
    }
    const values = shapeValues(answer, row.form);
    const boxes = values ? boxesOf(values, row.form, row.lowestTerms === true) : `which is not ${FORM_WORDS[row.form]}`;
    if (typeof boxes === "string") return { ok: false, problem: `the question ${JSON.stringify(rows.join(" "))} has the answer "${answerLine(answer)}", ${boxes}` };
    questions.push({ id: `${row.id}-${questions.length + 1}`, prompt, key: seenKey(prompt), form: row.form, boxes, lowestTerms: row.lowestTerms === true });
  }
  return { ok: true, questions };
}

const shown = (answer: readonly string[]): string => answer.join(", ");

function checkedEnteredRow(row: EnteredTestRow): CheckedRow {
  const [first, ...more] = row.entries;
  if (!first || more.length === 0) return { ok: false, problem: "its answer was entered by 1 person, and an answer with no shape is entered by two people with the same result" };
  const people = new Set(row.entries.map((entry) => entry.by.trim().toLowerCase()));
  if (people.size < row.entries.length) return { ok: false, problem: "its answer was entered twice by one person, and an answer with no shape is entered by two different people" };
  const other = more.find((entry) => canonicalJson(entry.answer) !== canonicalJson(first.answer));
  if (other) return { ok: false, problem: `${first.by} entered "${shown(first.answer)}" and ${other.by} entered "${shown(other.answer)}", so its answer is not checked` };
  const boxes = boxesOf(first.answer, row.form, row.lowestTerms === true);
  if (typeof boxes === "string") return { ok: false, problem: `its answer is "${shown(first.answer)}", ${boxes}` };
  return { ok: true, questions: [{ id: `${row.id}-1`, prompt: row.prompt, key: seenKey(row.prompt), form: row.form, boxes, lowestTerms: row.lowestTerms === true }] };
}

/**
 * The checked questions of a test row, or why its answers are not checked: a shape answer that a second computation does
 * not give back, an answer that is not in the row's form, or an entered answer that does not come from two different
 * people with the same result. A row that names a word problem or an unknown shape is refused by readTestRows.
 */
export function checkedRow(row: TestRow, shapes: ShapeLibrary, templates: ReadonlyMap<string, PageTemplate> = TEMPLATES): CheckedRow {
  if (!isShapeRow(row)) return checkedEnteredRow(row);
  const shape = row.shape === STORY_SHAPE_ID ? undefined : shapes.get(row.shape);
  return shape ? checkedShapeRow(row, shape, templates) : { ok: false, problem: `there is no shape ${JSON.stringify(row.shape)}` };
}
