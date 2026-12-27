import { answerLine, type Answer, type Step } from "../contract";
import { timesScore } from "./facts";
import { isRecord, readLimitFields, readLimitsThat, wholeNumber, within, type Item, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

export type Blank = "first" | "second";
export interface MissingLimits { tables: number[]; missing: Range; result: Range; blank: Blank | "either"; form?: "linked" }
export interface MissingQuestion { known: number; result: number; blank: Blank; form?: "linked" }

interface Operation {
  id: string;
  sign: string;
  back: string;
  known: Range;
  missing: Range;
  result: Range;
  forward(known: number, missing: number): number;
  inverse(known: number, result: number): number;
  score(known: number, missing: number): number;
}

const MULTIPLY: Operation = {
  id: "missing.factor", sign: "×", back: "÷", known: { min: 1, max: 10 }, missing: { min: 0, max: 10 }, result: { min: 0, max: 100 },
  forward: (known, missing) => known * missing, inverse: (known, result) => result / known, score: timesScore,
};
const ADD: Operation = {
  id: "missing.addend", sign: "+", back: "-", known: { min: 0, max: 20 }, missing: { min: 0, max: 20 }, result: { min: 0, max: 20 },
  forward: (known, missing) => known + missing, inverse: (known, result) => result - known, score: (known, missing) => (known + missing) * 21 + missing,
};

function missingAnswer(value: number, form: MissingQuestion["form"]): Answer {
  if (form !== "linked") return wholeNumber(value);
  return { parts: ["blank-1", "blank-2"].map(name => ({ name, kind: "whole-number", value: String(value) })) };
}

function missingShape({ id, sign, back, known: knowns, missing: missings, result: results, forward, inverse, score }: Operation): Shape<MissingLimits, MissingQuestion> {
  const answer = (q: MissingQuestion) => missingAnswer(inverse(q.known, q.result), q.form);
  const item = (question: MissingQuestion): Item<MissingQuestion> => ({ question, answer: answer(question) });

  function list({ tables, missing, result, blank, form }: MissingLimits): MissingQuestion[] {
    const out: MissingQuestion[] = [];
    for (const known of tables) {
      for (let n = missing.min; n <= missing.max; n++) {
        const total = forward(known, n);
        if (!within(total, result) || !within(total, results)) continue;
        for (const place of ["first", "second"] as const) if (blank === "either" || blank === place) out.push({ known, result: total, blank: place, ...(form && { form }) });
      }
    }
    return out;
  }

  return {
    id,
    version: 1,
    answerKind: "whole-number",
    readLimits(raw) {
      const linked = sign === "×" && isRecord(raw) && Object.hasOwn(raw, "form");
      const words: Record<string, string[]> = linked ? { blank: ["first"], form: ["linked"] } : { blank: ["first", "second", "either"] };
      return readLimitsThat<MissingLimits>(readLimitFields(raw, { missing: missings, result: results }, words, { tables: knowns }), (l) => list(l).length);
    },
    identity: ({ known, result, blank }) => ({ known, result, blank }),
    ...smallSpace({
      list, item,
      difficulty: (q) => score(q.known, inverse(q.known, q.result)) * 2 + (q.blank === "first" ? 1 : 0),
      form: (q) => q.blank,
      width: (q) => Math.max(...[q.known, q.result, inverse(q.known, q.result)].map((n) => String(n).length)),
    }),
    answer,
    solveAgain(rows) {
      const [row, ...more] = rows;
      const [fact, division, ...extra] = (row ?? "").split("→");
      const [, first, printedSign, second, total] = /^(□|0|[1-9]\d?)([+×])(□|0|[1-9]\d?)=(0|[1-9]\d{0,2})$/.exec(fact) ?? [];
      if (more.length > 0 || printedSign !== sign || (first === "□") === (second === "□")) return null;
      if (division !== undefined && (extra.length || sign !== "×" || first !== "□" || division !== `${total}÷${second}=□`)) return null;
      const [known, result] = [Number(first === "□" ? second : first), Number(total)];
      if (!within(known, knowns) || !within(result, results)) return null;
      for (let n = missings.min; n <= missings.max; n++) {
        let value = sign === "+" ? n : 0;
        if (sign === "+") value += known;
        else for (let i = 0; i < known; i++) value += n;
        if (value === result) return { question: { known, result, blank: first === "□" ? "first" : "second", ...(division && { form: "linked" }) }, answer: missingAnswer(n, division ? "linked" : undefined) };
      }
      return null;
    },
    steps(q): Step[] {
      const missing = inverse(q.known, q.result);
      const [a, b] = q.blank === "first" ? [missing, q.known] : [q.known, missing];
      return [`${q.result} ${back} ${q.known} = ${missing}`, `${a} ${sign} ${b} = ${q.result}`, answerLine(answer(q))].map((text) => ({ text, marks: [] }));
    },
    face({ known, result, blank, form }) {
      const [gap, number] = [{ blank: form === "linked" ? "blank-1" : "answer" }, { text: String(known) }];
      const total = { text: String(result) };
      const factors = blank === "first" ? [gap, { text: sign }, number] : [number, { text: sign }, gap];
      const link = form === "linked" ? [{ text: "→" }, total, { text: "÷" }, number, { text: "=" }, { blank: "blank-2" }] : [];
      return { kind: "equation", tokens: [...factors, { text: "=" }, total, ...link] };
    },
  };
}

export const missingFactor = missingShape(MULTIPLY);
export const missingAddend = missingShape(ADD);
