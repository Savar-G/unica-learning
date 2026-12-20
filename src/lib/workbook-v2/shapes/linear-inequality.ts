import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";
const modes = ["shift", "positive", "negative", "both", "grouped", "decimal"] as const;
const alternateModes = ["both-alternate", "grouped-alternate"] as const;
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
  switch (mode) {
    case "shift": {
      const rhs = n - 5;
      return { text: `x-5<${rhs}, x`, value: `x<${n}`, lines: [`${rhs} + 5 = ${n}`] };
    }
    case "positive": {
      const rhs = 4 * n;
      return { text: `4x>=${rhs}, x`, value: `x>=${n}`, lines: [`${rhs} ÷ 4 = ${n}`] };
    }
    case "negative": {
      const rhs = -3 * n;
      return { text: `-3x<${rhs}, x`, value: `x>${n}`, lines: [`${rhs} ÷ (-3) = ${n}`] };
    }
    case "both": {
      const rhs = 3 * n;
      return { text: `5x<=2x+(${rhs}), x`, value: `x<=${n}`, lines: [`${rhs} ÷ 3 = ${n}`] };
    }
    case "grouped": {
      const rhs = 4 * (n + 2);
      return { text: `4(x+2)>${rhs}, x`, value: `x>${n}`, lines: [`${rhs} ÷ 4 - 2 = ${n}`] };
    }
    case "both-alternate": {
      const rhs = 4 * n;
      return { text: `7x<=3x+(${rhs}), x`, value: `x<=${n}`, lines: [`${rhs} ÷ 4 = ${n}`] };
    }
    case "grouped-alternate": {
      const rhs = 3 * (n + 1);
      return { text: `3(x+1)>${rhs}, x`, value: `x>${n}`, lines: [`${rhs} ÷ 3 - 1 = ${n}`] };
    }
    case "decimal": {
      const rhs = n / 2;
      return { text: `0.5x>=${rhs}, x`, value: `x>=${n}`, lines: [`${rhs} × 2 = ${n}`] };
    }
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
export const linearInequality: Shape<Limits, Question> = {
  id: "inequality.linear",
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
    const match = /^(x-5<|4x>=|-3x<|5x<=2x\+\(|4\(x\+2\)>|7x<=3x\+\(|3\(x\+1\)>|0\.5x>=)(-?(?:0|[1-9]\d?)(?:\.5)?)(\)?), x$/.exec(text);
    if (!match) return null;
    const rhs = Number(match[2]);
    if (String(rhs) !== match[2]) return null;
    const forms = {
      "x-5<": ["shift", rhs + 5, "<"],
      "4x>=": ["positive", rhs / 4, ">="],
      "-3x<": ["negative", -rhs / 3, ">"],
      "5x<=2x+(": ["both", rhs / (5 - 2), "<="],
      "4(x+2)>": ["grouped", rhs / 4 - 2, ">"],
      "7x<=3x+(": ["both-alternate", rhs / (7 - 3), "<="],
      "3(x+1)>": ["grouped-alternate", rhs / 3 - 1, ">"],
      "0.5x>=": ["decimal", rhs * 2, ">="],
    } as const;
    const [mode, start, sign] = forms[match[1] as keyof typeof forms];
    if ((mode === "both" || mode === "both-alternate") !== (match[3] === ")") || !Number.isInteger(start) || start < -3 || start > 5) return null;
    return { question: { mode, start }, answer: key(`x${sign}${start}`) };
  },
};
