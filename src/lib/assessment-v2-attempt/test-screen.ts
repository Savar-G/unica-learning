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
  return (math?.kind === "division-line" || math?.kind === "division-bracket") && Number(math.dividend) % Number(math.divisor) === 0;
}

export interface StandaloneMath {
  instruction: string;
  maths: string;
  length: number;
  rows: number;
}

const SENTENCES = /^[A-Z][A-Za-z,\- ]*[A-Za-z][.?](?: [A-Z][A-Za-z,\- ]*[A-Za-z][.?])*$/;
const isMaths = (line: string) =>
  /[\da-z]/.test(line) && !/[A-Za-z]{2,}/.test(line.replace(/sqrt|xyz|xy|xz|yz/g, "")) && !/[□☐▢?,;]|_{2,}/.test(line);

function mathsLength(lines: readonly string[]): number {
  return Math.max(...lines.flatMap((line) => /^\((.+)\)[⁄/]\((.+)\)$/.exec(line)?.slice(1) ?? [line]).map((part) => {
    const shown = part.replace("sqrt", "√").replace(/(\w+)[⁄/](\w+)/g, (_, top: string, bottom: string) => top.length > bottom.length ? top : bottom);
    return shown.replace(/[\s^]/g, "").length + (shown.match(/[+−=×-]/g) ?? []).length;
  }));
}

const asStandalone = (instruction: string, maths: readonly string[]): StandaloneMath => ({
  instruction, maths: maths.join("\n"), length: mathsLength(maths), rows: maths.reduce((rows, line) => rows + (/[⁄/]/.test(line) ? 2 : 1), 0),
});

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

export function questionPrompt(prompt: string, form: AnswerForm): { text: string; inline: boolean; parts?: string[] } {
  const coordinates = form === "solution_pair" || form === "solution_triple";
  const symbolic = form === "collected_polynomial" || form === "complete_factorization";
  const oneLine = !/[\r\n]/.test(prompt);
  const parts = prompt.split(PRINTED_BLANK);
  const blanks = parts.length - 1;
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

function multipliesOutSum(maths: string): boolean {
  const text = maths.replace(/sqrt\([^()]*\)/g, "r").replace(/\s/g, "");
  const open: { start: number; sum: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const bracket = open.at(-1);
    if (text[i] === "(") open.push({ start: i, sum: false });
    else if (/[+−-]/.test(text[i]) && bracket && /[\da-z)]/.test(text[i - 1])) bracket.sum = true;
    else if (text[i] === ")" && open.pop()?.sum && bracket) {
      if (/[\da-z)×·]/.test(text[bracket.start - 1] ?? "") || /[\da-z(×·^]/.test(text[i + 1] ?? "")) return true;
      const outer = open.at(-1);
      if (outer) outer.sum = true;
    }
  }
  return false;
}

export function symbolicMath(prompt: string, form: "collected_polynomial" | "complete_factorization"): StandaloneMath | null {
  const { text } = questionPrompt(prompt, form);
  const maths = text.replace(/\s*=$/, "");
  if (/[A-Z]|[a-z]{4,}/.test(maths.replaceAll("sqrt", ""))) return standaloneMath(text);
  const instruction = form === "complete_factorization" ? "Factor completely." : multipliesOutSum(maths) ? "Expand and simplify." : "Simplify.";
  return asStandalone(instruction, maths.split(/\r?\n/));
}

export const PAD_KEYS: readonly PadKey[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", ".", "-", "del"];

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

export const MAX_BOX_DIGITS = 9;

export interface BoxRule { decimal: boolean; minus: boolean }

export const BOX_RULES: Readonly<Record<NumericAnswerForm, readonly BoxRule[]>> = {
  number: [{ decimal: true, minus: true }],
  fraction: [{ decimal: false, minus: true }, { decimal: false, minus: true }],
  quotient_remainder: [{ decimal: false, minus: true }, { decimal: false, minus: false }],
  mixed_number: Array.from({ length: 3 }, () => ({ decimal: false, minus: false })),
  solution_pair: [{ decimal: true, minus: true }, { decimal: true, minus: true }],
  solution_triple: Array.from({ length: 3 }, () => ({ decimal: true, minus: true })),
};

export const keyAllowed = (key: PadKey, rule: BoxRule): boolean => (key === "." ? rule.decimal : key === "-" ? rule.minus : true);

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

export interface Boxes { form: NumericAnswerForm; focus: number; values: string[] }

export const emptyBoxes = (form: NumericAnswerForm): Boxes => ({ form, focus: 0, values: BOX_NAMES[form].map(() => "") });
export const focusRule = (boxes: Boxes): BoxRule => BOX_RULES[boxes.form][boxes.focus] ?? BOX_RULES.number[0];
export const pressBox = (boxes: Boxes, key: PadKey): Boxes => ({
  ...boxes,
  values: boxes.values.map((v, i) => (i === boxes.focus ? applyPadKey(v, key, BOX_RULES[boxes.form][i] ?? BOX_RULES.number[0]) : v)),
});
export const moveFocus = (boxes: Boxes, step: 1 | -1): Boxes => ({ ...boxes, focus: (boxes.focus + step + boxes.values.length) % boxes.values.length });
export const focusBox = (boxes: Boxes, focus: number): Boxes => (boxes.focus === focus ? boxes : { ...boxes, focus });

export const serverBoxes = (values: readonly string[], form?: AnswerForm): string[] =>
  form === "collected_polynomial" || form === "complete_factorization" ? [...values] : values.map((v) => v.replace(/\.$/, ""));

export const answerReady = (boxes: Boxes): boolean => boxesProblem(boxes.form, serverBoxes(boxes.values)) === null;

export const answerProblem = (boxes: Boxes): string | null => (boxes.values.every((v) => /\d/.test(v)) ? boxesProblem(boxes.form, serverBoxes(boxes.values)) : null);

export const ARROW_STEP: Readonly<Record<string, 1 | -1>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

export const isTwoBox = (form: AnswerForm): boolean => BOX_NAMES[form].length === 2;

export const BOX_HINT_QUESTIONS = 3;
export const boxHintVisible = (twoBoxBefore: number): boolean => twoBoxBefore < BOX_HINT_QUESTIONS;

export const PROGRESS_DOTS = 12;

export const progressLabel = (answered: number): string => `Question ${answered + 1}`;

export const doneDots = (answered: number): number => Math.min(PROGRESS_DOTS - 1, Math.max(0, Math.floor(answered)));

export const endHeading = (name: string | null): string => (name ? `Great job, ${name}. You did it!` : "Great job. You did it!");

export const PARENT_QUESTION_COUNT = 1 + GOAL_QUESTIONS.length;

export const parentEyebrow = (n: number): string => `For parents · Question ${n} of ${PARENT_QUESTION_COUNT}`;

export const goalQuestionText = (question: string, name: string | null): string => question.replace("{name}", name?.trim() || "your child");

const V2_ANSWER_LABELS: Readonly<Record<string, string>> = { tutor: "1-on-1 lessons or a learning centre" };
export const goalOptionLabel = (option: { id: string; label: string }): string => V2_ANSWER_LABELS[option.id] ?? option.label;
