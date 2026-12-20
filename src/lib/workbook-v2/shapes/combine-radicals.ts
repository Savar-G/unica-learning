import { readRadicalExpression } from "./read-radical-expression";
import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = [
  "prime-product",
  "like-product",
  "subtract",
  "three-terms",
  "three-terms-alternate",
  "conjugates",
  "square-minus",
  "quotient-minus",
  "quotient-plus",
  "divide-sum",
  "mixed-quotients",
] as const;
type Mode = (typeof modes)[number];
interface Limits {
  mode: Mode | "any";
  scale: Range;
}
interface Question {
  mode: Mode;
  scale: number;
  base: number;
}
const quarter = (n: number) => n % 2 === 0 ? `${n / 2}/2` : `${n}/4`;
const root = (n: number | string) => `sqrt(${n})`;
function term(a: number, b: number) {
  return b === 1 || a === 0 ? String(a) : (a === 1 ? "" : String(a)) + root(b);
}
function form({ mode, scale: n, base: b }: Question) {
  const prime = [7, 11, 13, 17, 19][n - 1];
  const r = root(b),
    q = root(n * n * b),
    next = root((n + 1) ** 2 * b);
  switch (mode) {
    case "prime-product":
      return {
        text: `${r} × ${root(prime)}`,
        value: term(1, b * prime),
        calc: `${b} × ${prime} = ${b * prime}`,
      };
    case "like-product":
      return {
        text: `${q} × ${next}`,
        value: String(n * (n + 1) * b),
        calc: `${n} × ${n + 1} × ${b} = ${n * (n + 1) * b}`,
      };
    case "subtract":
      return { text: `${next}-${r}`, value: term(n, b), calc: `${n + 1} - 1 = ${n}` };
    case "three-terms":
      return { text: `${q}+${next}-${r}`, value: term(2 * n, b), calc: `${n} + ${n + 1} - 1 = ${2 * n}` };
    case "three-terms-alternate":
      return { text: `${next}+${root((n + 3) ** 2 * b)}-${root(4 * b)}`, value: term(2 * n + 2, b), calc: `${n + 1} + ${n + 3} - 2 = ${2 * n + 2}` };
    case "conjugates":
      return {
        text: `(${r}+${n})(${r}-${n})`,
        value: String(b - n * n),
        calc: `${b} - ${n} × ${n} = ${b - n * n}`,
      };
    case "square-minus":
      return {
        text: `(${r}+${n})^2-${root(4 * n * n * b)}`,
        value: String(b + n * n),
        calc: `${b} + ${n} × ${n} = ${b + n * n}`,
      };
    case "quotient-minus":
      return {
        text: `${(n + 1) * b}/${r}-${r}`,
        value: term(n, b),
        calc: `${(n + 1) * b} ÷ ${b} - 1 = ${n}`,
      };
    case "quotient-plus":
      return { text: `${n * b}/${r}+${r}`, value: term(n + 1, b), calc: `${n * b} ÷ ${b} + 1 = ${n + 1}` };
    case "divide-sum":
      return { text: `(${q}+${r})/${r}`, value: String(n + 1), calc: `${n} + 1 = ${n + 1}` };
    case "mixed-quotients":
      return {
        text: `${root(quarter(b))}+${q}/sqrt(4)`,
        value: (n + 1) % 2 === 0 ? term((n + 1) / 2, b) : term(n + 1, b) + "/2",
        calc: `1/2 + ${n}/2 = ${n + 1}/2`,
      };
  }
}
const full: Limits = { mode: "any", scale: { min: 1, max: 5 } };
function list({ mode, scale }: Limits): Question[] {
  const out: Question[] = [];
  for (const m of modes.filter((m) => mode === "any" || mode === m)) {
    for (let n = scale.min; n <= scale.max; n++)
      for (const b of [2, 3, 5]) {
        const q = { mode: m, scale: n, base: b };
        if (form(q).value.length <= 9) out.push(q);
      }
  }
  return out;
}
const printed = new Map<string, Question>();
for (let scale = 1; scale <= 5; scale++)
  for (const base of [2, 3, 5]) {
    const a = `sqrt(${scale ** 2 * base})`,
      b = `sqrt(${base})`,
      c = `sqrt(${(scale + 1) ** 2 * base})`;
    const prompts: Record<Mode, string> = {
      "prime-product": `${b} × sqrt(${[7, 11, 13, 17, 19][scale - 1]})`,
      "like-product": `${a} × ${c}`,
      subtract: `${c}-${b}`,
      "three-terms": `${a}+${c}-${b}`,
      "three-terms-alternate": `${c}+sqrt(${(scale + 3) ** 2 * base})-sqrt(${4 * base})`,
      conjugates: `(${b}+${scale})(${b}-${scale})`,
      "square-minus": `(${b}+${scale})^2-sqrt(${(2 * scale) ** 2 * base})`,
      "quotient-minus": `${base * (scale + 1)}/${b}-${b}`,
      "quotient-plus": `${base * scale}/${b}+${b}`,
      "divide-sum": `(${a}+${b})/${b}`,
      "mixed-quotients": `sqrt(${quarter(base)})+${a}/sqrt(4)`,
    };
    for (const mode of modes) printed.set(prompts[mode], { scale, base, mode });
    printed.set(`sqrt(${base}/4)+${a}/sqrt(4)`, { scale, base, mode: "mixed-quotients" });
  }
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplest-radical", value }] });
const answer = (q: Question) => key(form(q).value);
export const combineRadicals: Shape<Limits, Question> = {
  id: "root.combine",
  version: 2,
  answerKind: "simplest-radical",
  readLimits: (raw) =>
    readLimitsThat<Limits>(
      readLimitFields(raw, { scale: full.scale }, { mode: [...modes, "any"] }),
      (l) => list(l).length,
    ),
  ...smallSpace({
    list,
    item: (question) => ({ question, answer: answer(question) }),
    difficulty: (q) => 20 * modes.indexOf(q.mode) + q.scale + q.base,
    width: (q) => Math.max(form(q).text.length, form(q).value.length),
  }),
  face: (q) => expressionFace(form(q).text),
  answer,
  steps(q) {
    const { calc, value } = form(q);
    return [calc, value].map((text) => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    if (!text) return null;
    const q = printed.get(text);
    if (!q) return null;
    const value = readRadicalExpression(text);
    return value === null || value.length > 9
      ? null
      : { question: q, answer: { parts: [{ name: "answer", kind: "simplest-radical", value }] } };
  },
};
