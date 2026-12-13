// Test rows (UNI-313): the questions of the placement test that a topic of a bank snapshot holds. A test row is either
// a shape row (a shape and its limits), whose every answer the shape computes twice as every v2 row is checked (the
// answer, then solveAgain on the rows the page prints), or one question with no shape yet, whose answer two people
// entered with the same result. A question is known by what the child sees: the rows it prints, with no space, so two
// rows that print the same question give one question. Workbook word sheets never supply test rows. A standalone
// entered placement story can use the ordered solution-pair form.
import { MAX_ANSWER_DIGITS } from "./answer-limits";
import { answerLine, greatestCommonDivisor, type Answer, type AnswerKind, type Face } from "../contract";
import { questionRows } from "../checks/printed-answers";
import { canonicalJson } from "../hash";
import { isCollectedPolynomialKey, isCompleteFactorizationKey } from "../placement-polynomial";
import { itemRegions } from "../layout/build-pages";
import { placeProblem, TEMPLATES, type PageTemplate } from "../layout/templates";
import type { Shape, ShapeLibrary } from "../shapes";
import { placementAlgebra } from "../shapes/placement-algebra";
import { isRecord, questionKey } from "../shapes/shape";
import { STORY_SHAPE_ID } from "../shapes/story";
import { isId, type FieldReader } from "./fields";
import { numberResponse, readNumberResponse, type NumberResponse } from "./number-response";
import { pairCoordinate } from "./pair-response";
import { placementPrompt, readPromptStyle, type PromptStyle } from "./placement-prompt";

/** The answer forms and box counts of a test question. */
export const TEST_FORMS = ["number", "fraction", "quotient_remainder", "mixed_number", "solution_pair", "solution_triple", "collected_polynomial", "complete_factorization"] as const;
export type TestForm = (typeof TEST_FORMS)[number];
const BOXES: Readonly<Record<TestForm, number>> = { number: 1, fraction: 2, quotient_remainder: 2, mixed_number: 3, solution_pair: 2, solution_triple: 3, collected_polynomial: 1, complete_factorization: 1 };
const FORM_WORDS: Readonly<Record<TestForm, string>> = {
  number: "one number in one box",
  collected_polynomial: "one collected polynomial",
  complete_factorization: "one complete factorization",
  fraction: "a fraction in two boxes",
  quotient_remainder: "a quotient and a remainder in two boxes",
  mixed_number: "a mixed number in three boxes",
  solution_pair: "an ordered solution pair in x and y boxes",
  solution_triple: "an ordered solution triple in x, y and z boxes",
};

/** The answer kinds that are numbers. A topic whose rows give any other kind teaches an expression skill. */
export const NUMERIC_ANSWER_KINDS: ReadonlySet<AnswerKind> = new Set(["whole-number", "digit", "quantity", "fraction", "improper-fraction", "decimal", "signed-number"]);
const COLLECTED_POLYNOMIAL_SHAPES = new Set([
  "alg.collect-terms", "poly.expand-product", "alg.multiply-monomials", "alg.power-monomials", "poly.expand-identity", "poly.expand-forms", "poly.divide-monomial",
]);
const COMPLETE_FACTORIZATION_SHAPES = new Set([
  "poly.factor-substitution", "poly.factor-gcf", "poly.factor-common-bracket", "poly.factor-quadratic", "poly.factor-monic",
]);
const ONE_BOX_KINDS: ReadonlySet<AnswerKind> = new Set(["whole-number", "digit", "decimal", "signed-number"]);

/** The most questions that one shape row gives the test. One wide row may give all the questions of a topic. */
export const ROW_QUESTIONS = 30;

/** One answer of a question with no shape, and the person who entered it. */
export interface TestEntry { by: string; answer: string[] }
interface TestRowBase {
  id: string;
  form: TestForm;
  /** For fractions and mixed numbers: the fraction must be in lowest terms for placement credit. */
  lowestTerms?: boolean;
  /** The workbook skill (a shape id of the topic's sheets) that a numeric row of an expression topic stands for. */
  standsFor?: string;
  /** The sheet of the topic the row was taken from, when it was taken from one. Never a sheet of word problems. */
  fromSheet?: string;
}
export interface ShapeTestRow extends TestRowBase {
  shape: string;
  limits: unknown;
  response?: NumberResponse;
  promptStyle?: PromptStyle;
  /** Wording for individual items, numbered as they appear in the checked row. */
  promptStyleByItem?: Readonly<Partial<Record<number, PromptStyle>>>;
}
export interface EnteredTestRow extends TestRowBase {
  prompt: string;
  entries: TestEntry[];
  /** Standalone placement prose with explicit x and y, independently checked like other entered rows. */
  presentation?: "story";
}
export type TestRow = ShapeTestRow | EnteredTestRow;

/** One checked test question. `key` is what the child sees, with no space: two questions with one key are one question. */
export interface CheckedTestQuestion { id: string; prompt: string; key: string; form: TestForm; boxes: string[]; lowestTerms: boolean; presentation?: "story" }
export type CheckedRow = { ok: true; questions: CheckedTestQuestion[] } | { ok: false; problem: string };

const COMMON_FIELDS = ["lowestTerms", "standsFor", "fromSheet"];
const ITEM_NUMBERS = Array.from({ length: ROW_QUESTIONS }, (_, i) => String(i + 1));
const MAX_PROMPT = 200;
const MAX_PERSON = 200;
const WHOLE = /^\d+$/;
const NUMBER = /^-?\d+(\.\d+)?$/;
export { MAX_ANSWER_DIGITS } from "./answer-limits";

// Placement-only questions use the checkable shape contract without joining the workbook bank.
const testShape = (id: string, shapes: ShapeLibrary): Shape | undefined =>
  shapes.get(id) ?? (id === placementAlgebra.id ? placementAlgebra : undefined);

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
  const fields = r.object(at, raw, shaped ? ["id", "shape", "limits", "form"] : ["id", "prompt", "entries", "form"],
    shaped ? [...COMMON_FIELDS, "response", "promptStyle", "promptStyleByItem"] : [...COMMON_FIELDS, "presentation"]);
  if (!fields) return null;
  const before = r.problems.length;
  const id = r.id(at, fields);
  const form = TEST_FORMS.find((one) => one === fields.form);
  if (form === "collected_polynomial" && (!shaped || typeof fields.shape !== "string" || !COLLECTED_POLYNOMIAL_SHAPES.has(fields.shape))) {
    r.problem(at, "a collected polynomial requires an eligible printed shape");
  }
  if (form === "complete_factorization" && (!shaped || typeof fields.shape !== "string" || !COMPLETE_FACTORIZATION_SHAPES.has(fields.shape))) {
    r.problem(at, "a complete factorization requires an eligible printed shape");
  }
  if (!form) r.problem(at, `form must be one of ${TEST_FORMS.map((one) => `"${one}"`).join(", ")}`);
  if (Object.hasOwn(fields, "lowestTerms") && typeof fields.lowestTerms !== "boolean") r.problem(at, "lowestTerms must be true or false");
  if (fields.lowestTerms === true && form !== "fraction" && form !== "mixed_number") r.problem(at, "only a fraction or mixed number row can ask for lowest terms");
  if (Object.hasOwn(fields, "standsFor") && !(typeof fields.standsFor === "string" && shapes.has(fields.standsFor))) r.problem(at, `standsFor must name a shape of the workbook, and it is ${JSON.stringify(fields.standsFor)}`);
  if (Object.hasOwn(fields, "fromSheet") && !isId(fields.fromSheet)) r.problem(at, "fromSheet must be the id of a sheet");
  const common = {
    ...(fields.lowestTerms === true ? { lowestTerms: true } : {}),
    ...(typeof fields.standsFor === "string" ? { standsFor: fields.standsFor } : {}),
    ...(typeof fields.fromSheet === "string" ? { fromSheet: fields.fromSheet } : {}),
  };
  if (shaped) {
    if (form === "solution_triple") r.problem(at, "an ordered solution triple requires a double-entered test row");
    if (fields.shape === STORY_SHAPE_ID) r.problem(at, "a word problem is never a test row: test rows are not taken from word sheets");
    const shape = typeof fields.shape === "string" && fields.shape !== STORY_SHAPE_ID ? testShape(fields.shape, shapes) : undefined;
    if (!shape && fields.shape !== STORY_SHAPE_ID) r.problem(at, `there is no shape ${JSON.stringify(fields.shape)}`);
    const response = readNumberResponse(fields.response, shape?.id);
    if (Object.hasOwn(fields, "response") && (!response || form !== "number")) {
      r.problem(at, "response must name a supported numeric question for this shape and use the number form");
    }
    const promptStyle = readPromptStyle(fields.promptStyle, shape?.id, form);
    if (Object.hasOwn(fields, "promptStyle") && !promptStyle) {
      r.problem(at, "promptStyle must name supported wording for this shape and answer form");
    }
    const promptStyleByItem = Object.hasOwn(fields, "promptStyleByItem")
      ? r.object(at, fields.promptStyleByItem, [], ITEM_NUMBERS) : null;
    if (promptStyleByItem && !Object.values(promptStyleByItem).every(value => readPromptStyle(value, shape?.id, form))) {
      r.problem(at, "promptStyleByItem must name supported wording for each item");
    }
    const limits = shape?.readLimits(fields.limits);
    if (limits && !limits.ok) r.problem(at, limits.problem);
    if (r.problems.length > before || !id || !form || !shape) return null;
    return {
      id, shape: shape.id, limits: fields.limits, form, ...common,
      ...(response ? { response } : {}),
      ...(promptStyle ? { promptStyle } : {}),
      ...(promptStyleByItem ? { promptStyleByItem: promptStyleByItem as ShapeTestRow["promptStyleByItem"] } : {}),
    };
  }
  const presentation = fields.presentation === "story" ? "story" : undefined;
  if (Object.hasOwn(fields, "presentation") && (!presentation || form !== "solution_pair" || common.fromSheet !== undefined)) {
    r.problem(at, 'story presentation requires a standalone entered "solution_pair"');
  }
  const prompt = r.text(at, fields, "prompt", MAX_PROMPT);
  const entries = r.list(at, fields, "entries").map((entry, i) => readEntry(r, at, entry, i));
  if (r.problems.length > before || !id || !form || prompt === null) return null;
  return { id, prompt, entries: entries as TestEntry[], form, ...common, ...(presentation && { presentation }) };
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
  if (form === "complete_factorization") {
    return values.length === 1 && isCompleteFactorizationKey(values[0]) ? [values[0]] : "which is not one complete factorization";
  }
  if (form === "collected_polynomial") {
    return values.length === 1 && isCollectedPolynomialKey(values[0]) ? [values[0]] : "which is not one collected polynomial";
  }
  if (form === "solution_pair" || form === "solution_triple") {
    if (values.length !== BOXES[form] || !values.every(value => pairCoordinate(value) === value)) return `which is not ${FORM_WORDS[form]}`;
    if (values.some((box) => box.replace(/\D/g, "").length > MAX_ANSWER_DIGITS)) return `which has more than ${MAX_ANSWER_DIGITS} digits in a box, more than the test pad takes`;
    return [...values];
  }
  const [first, second, third] = values;
  if (values.length !== BOXES[form] || (form === "number" ? !NUMBER.test(first) : !values.every((value) => WHOLE.test(value)))) {
    return `which is not ${FORM_WORDS[form]}`;
  }
  // A longer answer could never be typed on the test pad.
  if (values.some((box) => box.replace(/\D/g, "").length > MAX_ANSWER_DIGITS)) return `which has more than ${MAX_ANSWER_DIGITS} digits in a box, more than the test pad takes`;
  if (form === "mixed_number") {
    const [whole, top, bottom] = [Number(first), Number(second), Number(third)];
    if (whole === 0 || top === 0 || top >= bottom) return `which is not ${FORM_WORDS[form]}`;
    if (greatestCommonDivisor(top, bottom) !== 1) return "which is not in lowest terms";
  } else if (form === "fraction" && Number(second) === 0) {
    return `which is not ${FORM_WORDS[form]}`;
  } else if (lowestTerms && greatestCommonDivisor(Number(first), Number(second)) !== 1) {
    return "which is not in lowest terms";
  }
  return [...values];
}

/** The texts of the boxes of a shape's answer in a form, or null when the answer does not take the form. */
function shapeValues({ parts }: Answer, form: TestForm, shapeId: string, question: unknown): string[] | null {
  if (form === "collected_polynomial" || form === "complete_factorization") {
    return parts.length === 1 && parts[0].kind === "simplified-expression" ? [parts[0].value] : null;
  }
  if (form === "solution_triple") return null;
  if (form === "solution_pair") return parts.length === 1 && parts[0].kind === "solution-pair"
    ? (/^\(([^,]+), ([^,]+)\)$/.exec(parts[0].value)?.slice(1) ?? null) : null;
  if (form === "number") {
    if (parts.length !== 1) return null;
    const [part] = parts;
    // The authored division-only literal equations can ask for a number.
    // A parameterized equation stays symbolic even when its parameters cancel.
    const numericLiteral = shapeId === "eq.literal" && part.name === "x" && part.kind === "simplified-expression"
      && isRecord(question) && typeof question.equation === "string" && /^x\/[2-9]=(?:[1-9]|1[0-2])$/.test(question.equation);
    return ONE_BOX_KINDS.has(part.kind) || numericLiteral ? [part.value] : null;
  }
  if (form === "fraction") return parts.length === 1 ? (/^(\d+)\/(\d+)$/.exec(parts[0].value)?.slice(1) ?? null) : null;
  if (form === "mixed_number") {
    return parts.length === 1 && parts[0].kind === "fraction"
      ? (/^(\d+) (\d+)\/(\d+)$/.exec(parts[0].value)?.slice(1) ?? null)
      : null;
  }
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
  const sample = sampleOf(shape, limits.limits);
  for (const [item, style] of Object.entries(row.promptStyleByItem ?? {})) {
    if (!ITEM_NUMBERS.includes(item) || Number(item) > sample.length || !readPromptStyle(style, shape.id, row.form)) {
      return { ok: false, problem: `promptStyleByItem has no supported wording for item "${item}" of this row` };
    }
  }
  for (const question of sample) {
    const answer = shape.answer(question);
    const rows = printedRows(shape.face(question), answer, templates);
    if (!rows) return { ok: false, problem: `no page template prints the question ${canonicalJson(question)}, so its answer cannot be computed a second time` };
    const again = shape.solveAgain(rows);
    if (!again || canonicalJson(again.answer) !== canonicalJson(answer) || canonicalJson(again.question) !== canonicalJson(question)) {
      return { ok: false, problem: `the question ${JSON.stringify(rows.join(" "))} has the answer "${answerLine(answer)}" by one computation and ${again ? `"${answerLine(again.answer)}"` : "none"} by another, so its answer is not checked` };
    }
    const projected = row.response ? numberResponse(row.response, rows, answer) : null;
    if (row.response && !projected) {
      return { ok: false, problem: `the question ${JSON.stringify(rows.join(" "))} cannot ask for the response "${row.response}"` };
    }
    const item = questions.length + 1;
    const style = row.promptStyleByItem?.[item] ?? row.promptStyle;
    const prompt = style
      ? placementPrompt(style, rows, projected?.prompt)
      : projected?.prompt ?? rows.join("\n");
    if (prompt === null) {
      return { ok: false, problem: `the question ${JSON.stringify(rows.join(" "))} cannot use the wording "${style}"` };
    }
    const values = projected ? [projected.value] : shapeValues(answer, row.form, shape.id, question);
    const boxes = values ? boxesOf(values, row.form, row.lowestTerms === true) : `which is not ${FORM_WORDS[row.form]}`;
    if (typeof boxes === "string") return { ok: false, problem: `the question ${JSON.stringify(rows.join(" "))} has the answer "${answerLine(answer)}", ${boxes}` };
    questions.push({ id: `${row.id}-${item}`, prompt, key: seenKey(prompt), form: row.form, boxes, lowestTerms: row.lowestTerms === true });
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
  return { ok: true, questions: [{
    id: `${row.id}-1`, prompt: row.prompt, key: seenKey(row.prompt), form: row.form, boxes, lowestTerms: row.lowestTerms === true,
    ...(row.presentation && { presentation: row.presentation }),
  }] };
}

/**
 * The checked questions of a test row, or why its answers are not checked: a shape answer that a second computation does
 * not give back, an answer that is not in the row's form, or an entered answer that does not come from two different
 * people with the same result. A row that names a word problem or an unknown shape is refused by readTestRows.
 */
export function checkedRow(row: TestRow, shapes: ShapeLibrary, templates: ReadonlyMap<string, PageTemplate> = TEMPLATES): CheckedRow {
  if (row.form === "collected_polynomial" && (!isShapeRow(row) || !COLLECTED_POLYNOMIAL_SHAPES.has(row.shape))) {
    return { ok: false, problem: "a collected polynomial requires an eligible printed shape" };
  }
  if (row.form === "complete_factorization" && (!isShapeRow(row) || !COMPLETE_FACTORIZATION_SHAPES.has(row.shape))) {
    return { ok: false, problem: "a complete factorization requires an eligible printed shape" };
  }
  if (!isShapeRow(row)) return checkedEnteredRow(row);
  const shape = row.shape === STORY_SHAPE_ID ? undefined : testShape(row.shape, shapes);
  if (row.response !== undefined && (row.form !== "number" || !readNumberResponse(row.response, shape?.id))) {
    return { ok: false, problem: "response must name a supported numeric question for this shape and use the number form" };
  }
  if (row.promptStyle !== undefined && !readPromptStyle(row.promptStyle, shape?.id, row.form)) {
    return { ok: false, problem: "promptStyle must name supported wording for this shape and answer form" };
  }
  return shape ? checkedShapeRow(row, shape, templates) : { ok: false, problem: `there is no shape ${JSON.stringify(row.shape)}` };
}
