const BOX = "□";
const OPS = "+−×÷";
const TERM = `(?:\\d+|${BOX})`;
const EXPRESSION = new RegExp(`(?<!\\d)(?<!\\d[.,])${TERM}(?:\\s*[${OPS}]\\s*${TERM})+(?:\\s*=\\s*${TERM})?(?!\\d|[.,]\\d)`, "g");
const RUN = /(?<!\d)(?<!\d[.,])\d+(?:\s*[,\-–−→]\s*\d+){2,}(?!\d|[.,]\d)/g;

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

export function numberRuns(text: string): number[][] {
  return [...text.normalize("NFKC").matchAll(RUN)].map((m) => m[0].split(/[^\d]+/).filter(Boolean).map(Number));
}

export function solvedForm(printed: string, answers: readonly string[]): string | null {
  if (answers.length === 0 || !answers.every((a) => /^\d+$/.test(a))) return null;
  const parts = normaliseMath(printed).split(BOX);
  if (parts.length - 1 !== answers.length) return null;
  return parts.reduce((out, part, i) => out + part + (answers[i] ?? ""), "");
}

export interface MathIndex {
  expressions: Map<string, Set<string>>;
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
