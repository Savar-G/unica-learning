// The child's v2 test screens (UNI-321), the parts with no React: the answer pad and its boxes, the arrow keys that switch
// boxes, when the box hint shows, the progress row and the end line; then the parent's steps after the test (UNI-345).
// No server imports: safe for the browser and tests.
import { GOAL_QUESTIONS } from "@/lib/child-goals";
import { boxesProblem } from "./marking";
import type { PublicQuestionV2 } from "./types";

export type AnswerForm = PublicQuestionV2["form"];
export type NumericAnswerForm = Exclude<AnswerForm, "collected_polynomial" | "complete_factorization">;
export type PadKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "." | "-" | "del";

export type ArithmeticPrompt =
  | { kind: "division-line" | "division-bracket"; dividend: string; divisor: string }
  | { kind: "multiplication-column"; top: string; bottom: string }
  | { kind: "multiplication-line"; top: string; bottom: string };

// Frozen placement rows carry the printed notation. Recognize complete arithmetic prompts for on-screen layout
// without changing the pinned prompt, question identity or answer form.
export function arithmeticPrompt(prompt: string, form: NumericAnswerForm): ArithmeticPrompt | null {
  if (form !== "number" && form !== "quotient_remainder") return null;
  const rows = prompt.trim().split(/\r?\n/).map((row) => row.trim().replace(/[\t ]+/g, ""));
  const blanks = form === "number" ? "□" : "□R□";
  if (rows.length === 1) {
    const line = /^(\d{1,6})÷([1-9]\d?)=(□(?:R□)?)?$/.exec(rows[0]);
    if (line && (line[3] ?? blanks) === blanks) return { kind: "division-line", dividend: line[1], divisor: line[2] };
    const product = form === "number" && /^(\d+(?:\.\d+)?)×(\d+(?:\.\d+)?)=□$/.exec(rows[0]);
    if (product) return { kind: "multiplication-line", top: product[1], bottom: product[2] };
  }
  if (rows.length !== 2) return null;
  const bracket = /^([1-9]\d?)\)(\d{1,6})$/.exec(rows[1]);
  if (bracket && rows[0] === blanks) return { kind: "division-bracket", dividend: bracket[2], divisor: bracket[1] };
  const multiplier = /^×(\d{1,3})$/.exec(rows[1]);
  if (form === "number" && multiplier && /^\d{1,6}$/.test(rows[0])) {
    return { kind: "multiplication-column", top: rows[0], bottom: multiplier[1] };
  }
  return null;
}

export function isQuotientOnlyDivision(prompt: string, form: AnswerForm): boolean {
  if (form !== "number") return false;
  const math = arithmeticPrompt(prompt, form);
  // A number key can also ask for a decimal quotient, which still takes one box.
  return (math?.kind === "division-line" || math?.kind === "division-bracket") && Number(math.dividend) % Number(math.divisor) === 0;
}

export interface StandaloneMath {
  instruction: string;
  maths: string;
  /** The widest line of maths in characters, for the font size. */
  length: number;
  /** How many rows tall the maths is, where a stacked fraction is two. */
  rows: number;
}

/** One or more plain sentences with no number or sign in them: "Simplify." or "What is the y-intercept?" */
const SENTENCES = /^[A-Z][A-Za-z,\- ]*[A-Za-z][.?](?: [A-Z][A-Za-z,\- ]*[A-Za-z][.?])*$/;
const isMaths = (line: string) =>
  /[\da-z]/.test(line) && !/[A-Za-z]{2,}/.test(line.replace(/sqrt|xyz|xy|xz|yz/g, "")) && !/[□☐▢?,;]|_{2,}/.test(line);

function mathsLength(lines: readonly string[]): number {
  return Math.max(...lines.flatMap((line) => /^\((.+)\)[⁄/]\((.+)\)$/.exec(line)?.slice(1) ?? [line]).map((part) => {
    // A stacked fraction is as wide as its longer part, and each sign has a space on both sides.
    const shown = part.replace("sqrt", "√").replace(/(\w+)[⁄/](\w+)/g, (_, top: string, bottom: string) => top.length > bottom.length ? top : bottom);
    return shown.replace(/[\s^]/g, "").length + (shown.match(/[+−=×-]/g) ?? []).length;
  }));
}

const asStandalone = (instruction: string, maths: readonly string[]): StandaloneMath => ({
  instruction, maths: maths.join("\n"), length: mathsLength(maths), rows: maths.reduce((rows, line) => rows + (/[⁄/]/.test(line) ? 2 : 1), 0),
});

/**
 * A prompt that is only an instruction (or a short question) and standalone maths, stored in either order. The screen
 * always shows the instruction first, small, and then the maths, large. Null for every other prompt: word problems,
 * graphs, column arithmetic, and sentences with maths inside them.
 */
export function standaloneMath(prompt: string): StandaloneMath | null {
  const lines = prompt.split(/\r?\n/);
  const found = (instruction: string, maths: string[]): StandaloneMath | null =>
    SENTENCES.test(instruction) && maths.every(isMaths) ? asStandalone(instruction, maths) : null;
  if (lines.length === 1) {
    const parts = /^(.+?)\. ([A-Z].*)$/.exec(prompt);
    return parts && found(parts[2], [parts[1]]);
  }
  return found(lines[0], lines.slice(1)) ?? (lines.length === 2 ? found(lines[1], [lines[0]]) : null);
}

const PRINTED_BLANK = /[□☐▢]|_{2,}/g;

/** Keep the printed equation and map its blanks to the controls that collect the answer. */
export function questionPrompt(prompt: string, form: AnswerForm): { text: string; inline: boolean; parts?: string[] } {
  const coordinates = form === "solution_pair" || form === "solution_triple";
  const symbolic = form === "collected_polynomial" || form === "complete_factorization";
  const oneLine = !/[\r\n]/.test(prompt);
  const parts = prompt.split(PRINTED_BLANK);
  const blanks = parts.length - 1;
  // A printed blank for the complete answer can use the standard input group, including its fraction bar or R.
  const trailingBlank = blanks === 1 && parts[1].trim() === "" && /[=:]\s*$/.test(parts[0]);
  const separator = parts[1]?.trim();
  const trailingPair = blanks === 2 && /=\s*$/.test(parts[0]) && parts[2].trim() === "" && (
    form === "fraction" && (separator === "/" || separator === "⁄") || form === "quotient_remainder" && separator === "R"
  );
  if (trailingBlank || trailingPair) {
    const text = parts[0].trimEnd();
    return { text, inline: oneLine && !coordinates && text.endsWith("=") };
  }
  if (!coordinates && !symbolic && blanks > 0 && blanks === BOX_NAMES[form].length) {
    return { text: parts.join(""), inline: false, parts };
  }
  const text = prompt.replace(PRINTED_BLANK, "blank").replace(/(=)\s*\?\s*$/, "$1").trimEnd();
  return { text, inline: oneLine && !coordinates && blanks === 0 && text.endsWith("=") };
}

/** Whether the maths multiplies out a bracket that holds a sum or a difference: 3(4m - 1), (x + 3)(x - 2) or (a + b)^2. */
function multipliesOutSum(maths: string): boolean {
  const text = maths.replace(/sqrt\([^()]*\)/g, "r").replace(/\s/g, "");
  const open: { start: number; sum: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const bracket = open.at(-1);
    if (text[i] === "(") open.push({ start: i, sum: false });
    // A sign after a number, a letter or a bracket adds or subtracts. One at the start of a bracket only makes it negative.
    else if (/[+−-]/.test(text[i]) && bracket && /[\da-z)]/.test(text[i - 1])) bracket.sum = true;
    else if (text[i] === ")" && open.pop()?.sum && bracket) {
      if (/[\da-z)×·]/.test(text[bracket.start - 1] ?? "") || /[\da-z(×·^]/.test(text[i + 1] ?? "")) return true;
      const outer = open.at(-1);
      if (outer) outer.sum = true;
    }
  }
  return false;
}

/**
 * A typed-expression question as an instruction and its maths. The stored instruction is kept. Where the prompt is only
 * maths, the answer form and the maths give the instruction, and the printed "=" goes. Null where the prompt has words of
 * its own in another layout.
 */
export function symbolicMath(prompt: string, form: "collected_polynomial" | "complete_factorization"): StandaloneMath | null {
  const { text } = questionPrompt(prompt, form);
  const maths = text.replace(/\s*=$/, "");
  if (/[A-Z]|[a-z]{4,}/.test(maths.replaceAll("sqrt", ""))) return standaloneMath(text);
  const instruction = form === "complete_factorization" ? "Factor completely." : multipliesOutSum(maths) ? "Expand and simplify." : "Simplify.";
  return asStandalone(instruction, maths.split(/\r?\n/));
}

/** The pad, in the order it is drawn: digits, then the decimal point, minus and delete. Submit sits after them. */
export const PAD_KEYS: readonly PadKey[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", ".", "-", "del"];

/** What each box of an answer form is called on screen and to a screen reader. */
export const BOX_NAMES: Readonly<Record<AnswerForm, readonly string[]>> = {
  number: ["answer"],
  collected_polynomial: ["collected expression"],
  complete_factorization: ["complete factorization"],
  fraction: ["top number", "bottom number"],
  quotient_remainder: ["quotient", "remainder"],
  mixed_number: ["whole number", "numerator", "denominator"],
  solution_pair: ["x", "y"],
  solution_triple: ["x", "y", "z"],
};

/** The most digits one box takes. */
export const MAX_BOX_DIGITS = 9;

/** What one box can hold: a decimal point, a leading minus. */
export interface BoxRule { decimal: boolean; minus: boolean }

/**
 * Each box takes only what the marking of its form accepts (D13, src/lib/assessment-v2-attempt/marking.ts): only the
 * one-box number has a decimal point, and the remainder has no minus. The marking accepts a negative bottom number (it
 * marks 3/−4, and lowest terms need a positive one), so the bottom box keeps its minus.
 */
export const BOX_RULES: Readonly<Record<NumericAnswerForm, readonly BoxRule[]>> = {
  number: [{ decimal: true, minus: true }],
  fraction: [{ decimal: false, minus: true }, { decimal: false, minus: true }],
  quotient_remainder: [{ decimal: false, minus: true }, { decimal: false, minus: false }],
  mixed_number: Array.from({ length: 3 }, () => ({ decimal: false, minus: false })),
  solution_pair: [{ decimal: true, minus: true }, { decimal: true, minus: true }],
  solution_triple: Array.from({ length: 3 }, () => ({ decimal: true, minus: true })),
};

/** Whether a pad key does anything in a box with this rule: the decimal point and minus are off where the form has none. */
export const keyAllowed = (key: PadKey, rule: BoxRule): boolean => (key === "." ? rule.decimal : key === "-" ? rule.minus : true);

/**
 * A box after one key. Only what the child typed is kept: no "0" is ever added before a decimal point. Digits stop at
 * MAX_BOX_DIGITS, the decimal point comes once, and minus toggles the leading sign only before the first digit (a minus
 * typed after a digit, as in "1-2", is ignored). A key the box's rule does not allow changes nothing.
 */
export function applyPadKey(value: string, key: PadKey, rule: BoxRule = BOX_RULES.number[0]): string {
  if (key === "del") return value.slice(0, -1);
  if (!keyAllowed(key, rule)) return value;
  if (key === "-") {
    if (/\d/.test(value)) return value;
    return value.startsWith("-") ? value.slice(1) : `-${value}`;
  }
  if (key === ".") return value.includes(".") ? value : `${value}.`;
  return value.replace(/\D/g, "").length >= MAX_BOX_DIGITS ? value : value + key;
}

/** The boxes of the question on screen, its answer form, and the box that takes the next key. */
export interface Boxes { form: NumericAnswerForm; focus: number; values: string[] }

export const emptyBoxes = (form: NumericAnswerForm): Boxes => ({ form, focus: 0, values: BOX_NAMES[form].map(() => "") });
/** The rule of the box that takes the next key. */
export const focusRule = (boxes: Boxes): BoxRule => BOX_RULES[boxes.form][boxes.focus] ?? BOX_RULES.number[0];
export const pressBox = (boxes: Boxes, key: PadKey): Boxes => ({
  ...boxes,
  values: boxes.values.map((v, i) => (i === boxes.focus ? applyPadKey(v, key, BOX_RULES[boxes.form][i] ?? BOX_RULES.number[0]) : v)),
});
/** The next (1) or previous (-1) box, wrapping round. */
export const moveFocus = (boxes: Boxes, step: 1 | -1): Boxes => ({ ...boxes, focus: (boxes.focus + step + boxes.values.length) % boxes.values.length });
export const focusBox = (boxes: Boxes, focus: number): Boxes => (boxes.focus === focus ? boxes : { ...boxes, focus });

/** The boxes as the server marks them: a trailing decimal point ("3.") is dropped. */
export const serverBoxes = (values: readonly string[], form?: AnswerForm): string[] =>
  form === "collected_polynomial" || form === "complete_factorization" ? [...values] : values.map((v) => v.replace(/\.$/, ""));

/** Submit is allowed only when the marking of the form accepts the boxes: a lone ".", "-" or "-." never counts (D5, D13). */
export const answerReady = (boxes: Boxes): boolean => boxesProblem(boxes.form, serverBoxes(boxes.values)) === null;

/** Why Submit stays off although every box holds a digit (a bottom number of 0), in the marking's own words; else null. */
export const answerProblem = (boxes: Boxes): string | null => (boxes.values.every((v) => /\d/.test(v)) ? boxesProblem(boxes.form, serverBoxes(boxes.values)) : null);

/** On a question with multiple boxes, down or right goes to the next box and up or left goes to the previous one (D6). */
export const ARROW_STEP: Readonly<Record<string, 1 | -1>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

export const isTwoBox = (form: AnswerForm): boolean => BOX_NAMES[form].length === 2;

/** The box hint shows on this many two-box questions of a test; screen readers hear it on every one (D7). */
export const BOX_HINT_QUESTIONS = 3;
/** Whether the box hint is visible, given how many two-box questions the attempt has answered (the server's count, so a reload keeps it). */
export const boxHintVisible = (twoBoxBefore: number): boolean => twoBoxBefore < BOX_HINT_QUESTIONS;

/** The progress row has this many dots (D8). */
export const PROGRESS_DOTS = 12;

/** The progress words: the number of the question on screen (D8). The test has no fixed length, so nothing says how many are left. */
export const progressLabel = (answered: number): string => `Question ${answered + 1}`;

/**
 * Filled dots: one per answered question, up to one short of the row, so the row never looks finished before the End
 * screen. The next dot marks the question on screen.
 */
export const doneDots = (answered: number): number => Math.min(PROGRESS_DOTS - 1, Math.max(0, Math.floor(answered)));

/** The end screen's heading (D9). */
export const endHeading = (name: string | null): string => (name ? `Great job, ${name}. You did it!` : "Great job. You did it!");

/** The parent's questions after the End screen (UNI-345): the region first, then each goal question, one per screen. */
export const PARENT_QUESTION_COUNT = 1 + GOAL_QUESTIONS.length;

/** The eyebrow of parent question `n` (1 is the region): every count includes the region step (P5). */
export const parentEyebrow = (n: number): string => `For parents · Question ${n} of ${PARENT_QUESTION_COUNT}`;

/** A goal question with the child's first name in it, or "your child" when this device has none. */
export const goalQuestionText = (question: string, name: string | null): string => question.replace("{name}", name?.trim() || "your child");

/** The placement flow's answer words. DESIGN.md keeps "tutor" out of parent UI; the stored id stays `tutor`. */
const V2_ANSWER_LABELS: Readonly<Record<string, string>> = { tutor: "1-on-1 lessons or a learning centre" };
export const goalOptionLabel = (option: { id: string; label: string }): string => V2_ANSWER_LABELS[option.id] ?? option.label;
