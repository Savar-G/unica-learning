// Short printed math (most printed items are shorter than a sentence marker) is matched as normalised expressions, not
// as free text: "312 × 4", "11 × □ = 121" and "105 − 110 − 115" are found in any spacing or sign form, while a lone "2", a
// range such as "1-20" and a form id such as "2x1" are never expressions.

const BOX = "□";
const OPS = "+−×÷";
const TERM = `(?:\\d+|${BOX})`;
// A number never starts or ends inside a longer number or a decimal ("4." at the end of a sentence still ends it).
const EXPRESSION = new RegExp(`(?<!\\d)(?<!\\d[.,])${TERM}(?:\\s*[${OPS}]\\s*${TERM})+(?:\\s*=\\s*${TERM})?(?!\\d|[.,]\\d)`, "g");
const RUN = /(?<!\d)(?<!\d[.,])\d+(?:\s*[,\-–−→]\s*\d+){2,}(?!\d|[.,]\d)/g;

// One form for each sign: "*" and "/" between numbers are operators, also unspaced ("13*17", "13/17"); a spaced "x"
// or "-" is an operator, an unspaced one ("2x1", "1-20") is not. A
// bracket division "12) 144" or "12)144" is "144 ÷ 12".
export function normaliseMath(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[☐▢]/g, BOX)
    .replace(/(?<![\d)])(\d+)\)\s*(\d+)/g, "$2 ÷ $1")
    .replace(/_{2,}/g, BOX)
    .replace(/\s[xX*]\s/g, " × ")
    .replace(/(?<=\d)\s*\*\s*(?=\d)/g, " × ")
    .replace(/\s\/\s/g, " ÷ ")
    .replace(/(?<=\d)\/(?=\d)/g, " ÷ ")
    .replace(/\s[-–]\s/g, " − ")
    .replace(/\?(?=\s*[=×÷+−])/g, BOX)
    .replace(/(?<=[=×÷+−]\s*)\?/g, BOX);
}

// The key of one expression: its left side, or the whole equation when the left side has a box (a missing number).
function keyOf(expression: string): string | null {
  const compact = expression.replace(/\s+/g, "");
  const [left, right] = compact.split("=");
  if (!/\d/.test(left) || !new RegExp(`[${OPS}]`).test(left)) return null;
  return left.includes(BOX) && right !== undefined ? `${left}=${right}` : left;
}

export function expressionKeys(text: string): string[] {
  const keys = [...normaliseMath(text).matchAll(EXPRESSION)].map((m) => keyOf(m[0]));
  return [...new Set(keys.filter((k): k is string => k !== null))];
}

// Every run of three or more numbers in a line, split by commas, dashes or arrows.
export function numberRuns(text: string): number[][] {
  return [...text.normalize("NFKC").matchAll(RUN)].map((m) => m[0].split(/[^\d]+/).filter(Boolean).map(Number));
}

// Fills the boxes of a printed item with its answers, in order, so the solved (worked) form is a key too.
export function solvedForm(printed: string, answers: readonly string[]): string | null {
  if (answers.length === 0 || !answers.every((a) => /^\d+$/.test(a))) return null;
  const parts = normaliseMath(printed).split(BOX);
  if (parts.length - 1 !== answers.length) return null;
  return parts.reduce((out, part, i) => out + part + (answers[i] ?? ""), "");
}

export interface MathIndex {
  // Expression key -> the page refs that print it.
  expressions: Map<string, Set<string>>;
  // Number sequences (three numbers or more) that pages print in full, with their page ref.
  sequences: Array<{ numbers: number[]; ref: string }>;
}

export const emptyMathIndex = (): MathIndex => ({ expressions: new Map(), sequences: [] });

export function addMath(index: MathIndex, ref: string, text: string): void {
  for (const key of expressionKeys(text)) {
    const refs = index.expressions.get(key) ?? new Set<string>();
    refs.add(ref);
    index.expressions.set(key, refs);
  }
}

export function addSequence(index: MathIndex, ref: string, numbers: readonly number[]): void {
  if (numbers.length >= 3) index.sequences.push({ numbers: [...numbers], ref });
}

const holds = (run: readonly number[], seq: readonly number[]): boolean => {
  for (let at = 0; at + seq.length <= run.length; at += 1) {
    if (seq.every((n, i) => run[at + i] === n)) return true;
  }
  return false;
};

export interface MathHit {
  key: string;
  refs: ReadonlySet<string>;
}

// The printed expressions and whole printed number sequences that one line repeats.
export function findMath(line: string, index: MathIndex): MathHit[] {
  const hits: MathHit[] = [];
  for (const key of expressionKeys(line)) {
    const refs = index.expressions.get(key);
    if (refs) hits.push({ key, refs });
  }
  const runs = numberRuns(line);
  for (const { numbers, ref } of index.sequences) {
    if (runs.some((run) => holds(run, numbers))) hits.push({ key: `seq:${numbers.join(",")}`, refs: new Set([ref]) });
  }
  return hits;
}
