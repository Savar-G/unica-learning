import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";
const modes = ["divide", "both", "bounds", "overlap", "scale", "bracket", "empty", "chain"] as const;
const alternateModes = ["divide-alternate", "both-alternate"] as const;
type Mode = (typeof modes)[number] | (typeof alternateModes)[number];
interface Limits {
  mode: Mode | "any";
  start: Range;
}
interface Question {
  mode: Mode;
  start: number;
}
function rule({ mode, start: n }: Question) {
  const u = n + 3;
  switch (mode) {
    case "divide":
      return { text: `x/3-2>${n}, x`, value: `x>${3 * (n + 2)}`, lines: [`3 × (${n} + 2) = ${3 * (n + 2)}`] };
    case "both":
      return {
        text: `x/2+1<=x/3+(${n}), x`,
        value: `x<=${6 * (n - 1)}`,
        lines: [`6 × (${n} - 1) = ${6 * (n - 1)}`],
      };
    case "divide-alternate":
      return { text: `x/2-3>${n}, x`, value: `x>${2 * (n + 3)}`, lines: [`2 × (${n} + 3) = ${2 * (n + 3)}`] };
    case "both-alternate":
      return {
        text: `x/3+2<=x/4+(${n}), x`,
        value: `x<=${12 * (n - 2)}`,
        lines: [`12 × (${n} - 2) = ${12 * (n - 2)}`],
      };
    case "bounds":
      return { text: `x>${n} and x<=${u}, x`, value: `${n}<x<=${u}`, lines: [`${n} + 3 = ${u}`] };
    case "overlap":
      return { text: `x>${n} and x>=${u}, x`, value: `x>=${u}`, lines: [`${u} - (${n}) = 3`] };
    case "scale":
      return {
        text: `2x>${2 * n} and x+1<${u + 1}, x`,
        value: `${n}<x<${u}`,
        lines: [`${2 * n} ÷ 2 = ${n}`, `${u + 1} - 1 = ${u}`],
      };
    case "bracket":
      return {
        text: `2(x-1)>=${2 * (n - 1)} and x/3<${u}, x`,
        value: `${n}<=x<${3 * u}`,
        lines: [`${2 * (n - 1)} ÷ 2 + 1 = ${n}`, `3 × ${u} = ${3 * u}`],
      };
    case "empty":
      return { text: `x<${n} and x>=${u}, x`, value: "empty set", lines: [`${u} - (${n}) = 3`] };
    case "chain":
      return {
        text: `${2 * n + 1}<2x+1<=${2 * u + 1}, x`,
        value: `${n}<x<=${u}`,
        lines: [`(${2 * n + 1} - 1) ÷ 2 = ${n}`, `(${2 * u + 1} - 1) ÷ 2 = ${u}`],
      };
  }
}
const full: Limits = { mode: "any", start: { min: -3, max: 5 } };
function list({ mode, start }: Limits): Question[] {
  return (mode === "any" ? modes : [mode])
    .flatMap((m) =>
      Array.from({ length: start.max - start.min + 1 }, (_, i) => ({ mode: m, start: start.min + i })),
    );
}
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "linear-inequality", value }] });
const answer = (q: Question) => key(rule(q).value);
const signed = /[-+]?\d+/g;
function accepted(mode: Mode, nums: number[], x: number): boolean {
  switch (mode) {
    case "divide":
    case "divide-alternate":
      return x / nums[0] + nums[1] > nums[2];
    case "both":
    case "both-alternate":
      return x / nums[0] + nums[1] <= x / nums[2] + nums[3];
    case "bounds":
      return x > nums[0] && x <= nums[1];
    case "overlap":
      return x > nums[0] && x >= nums[1];
    case "scale":
      return nums[0] * x > nums[1] && x + nums[2] < nums[3];
    case "bracket":
      return nums[0] * (x + nums[1]) >= nums[2] && x / nums[3] < nums[4];
    case "empty":
      return x < nums[0] && x >= nums[1];
    case "chain":
      return nums[0] < nums[1] * x + nums[2] && nums[1] * x + nums[2] <= nums[3];
  }
}
export const inequalityIntersection: Shape<Limits, Question> = {
  id: "inequality.intersection",
  version: 1,
  answerKind: "linear-inequality",
  readLimits: (raw) =>
    readLimitsThat<Limits>(
      readLimitFields(raw, { start: full.start }, { mode: [...modes, ...alternateModes, "any"] }),
      (l) => list(l).length,
    ),
  ...smallSpace({
    list,
    item: (question) => ({ question, answer: answer(question) }),
    difficulty: (q) => 20 * [...modes, ...alternateModes].indexOf(q.mode) + q.start + 4,
    width: (q) => Math.max(rule(q).text.length, rule(q).value.length),
  }),
  face: (q) => expressionFace(rule(q).text),
  answer,
  steps(q) {
    const { value, lines } = rule(q);
    return [...lines, value].map((text) => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    if (!text) return null;
    const candidates: [Mode, RegExp, (n: number[]) => number, (n: number[]) => boolean][] = [
      ["divide", /^x\/3-2>-?\d+, x$/, (n) => n[2], () => true],
      ["both", /^x\/2\+1<=x\/3\+\(-?\d+\), x$/, (n) => n[3], () => true],
      ["divide-alternate", /^x\/2-3>-?\d+, x$/, (n) => n[2], () => true],
      ["both-alternate", /^x\/3\+2<=x\/4\+\(-?\d+\), x$/, (n) => n[3], () => true],
      ["bounds", /^x>-?\d+ and x<=-?\d+, x$/, (n) => n[0], (n) => n[1] === n[0] + 3],
      ["overlap", /^x>-?\d+ and x>=-?\d+, x$/, (n) => n[0], (n) => n[1] === n[0] + 3],
      ["scale", /^2x>-?\d+ and x\+1<-?\d+, x$/, (n) => n[1] / 2, (n) => n[3] === n[1] / 2 + 4],
      ["bracket", /^2\(x-1\)>=-?\d+ and x\/3<-?\d+, x$/, (n) => n[2] / 2 + 1, (n) => n[4] === n[2] / 2 + 4],
      ["empty", /^x<-?\d+ and x>=-?\d+, x$/, (n) => n[0], (n) => n[1] === n[0] + 3],
      ["chain", /^-?\d+<2x\+1<=-?\d+, x$/, (n) => (n[0] - 1) / 2, (n) => n[3] === n[0] + 6],
    ];
    if (/(?:\b0\d|-0\b)/.test(text)) return null;
    const spec = candidates.find(([, pattern]) => pattern.test(text));
    if (!spec) return null;
    const nums = Array.from(text.matchAll(signed), (m) => Number(m[0]));
    const [mode, , readStart, consistent] = spec;
    const start = readStart(nums);
    if (!consistent(nums) || !Number.isInteger(start) || start < -3 || start > 5) return null;
    const question = { mode, start };
    const points = Array.from({ length: 301 }, (_, i) => (i - 150) / 2).filter((x) =>
      accepted(question.mode, nums, x),
    );
    const first = points[0],
      last = points.at(-1);
    const lower = Number.isInteger(first) ? `${first}<=x` : `${Math.floor(first)}<x`;
    const upper = Number.isInteger(last) ? `<=${last}` : `<${Math.ceil(last!)}`;
    const value = !points.length
      ? "empty set"
      : first === -75
        ? "x" + upper
        : last === 75
          ? `x>${Number.isInteger(first) ? "=" : ""}${Math.floor(first)}`
          : lower + upper;
    return { question, answer: { parts: [{ name: "answer", kind: "linear-inequality", value }] } };
  },
};
