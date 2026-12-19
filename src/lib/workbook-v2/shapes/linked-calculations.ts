import { answerLine, type Answer, type FieldsFace } from "../contract";
import { canonicalJson } from "../hash";
import { exactLinearEquation } from "./exact-linear-equation";
import { simplestText } from "./fraction";
import { simplestOf, valueOf } from "./fraction-read";
import { isRecord, type Shape } from "./shape";
import { evaluateSignedExpression } from "./signed-expression";
import { smallSpace } from "./small-space";

type Pair = [string, string];
interface Limits { pairs: Pair[] }
const promptOf = (pair: Pair): string => pair.every(value => value.includes(" = "))
  ? "Solve both equations for x." : "Evaluate both expressions.";
const strip = (value: string) => value.replace(/[−–]/g, "-");
const numeric = (value: string) => value.replace(/^\+/, "");

function result(calculation: string, readback: boolean): string | null {
  if (calculation.includes(" = ")) {
    if (readback) return exactLinearEquation.solveAgain([`${calculation}, x=□`])?.answer.parts[0].value ?? null;
    return exactLinearEquation.readLimits({ equations: [calculation] }).ok
      ? exactLinearEquation.answer({ equation: calculation }).parts[0].value : null;
  }
  const expression = numeric(calculation);
  const exact = readback ? valueOf(expression, true) : null;
  if (readback) {
    if (!exact) return null;
    const magnitude = simplestOf({ ...exact, top: exact.top < BigInt(0) ? -exact.top : exact.top });
    return magnitude === null ? null : (exact.top < BigInt(0) ? "-" : "") + magnitude;
  }
  const found = evaluateSignedExpression(expression + " + 0");
  return found ? (found.top < 0 ? "-" : "") + simplestText({ top: Math.abs(found.top), bottom: found.bottom }) : null;
}

function answers(pair: Pair, readback = false): Answer | null {
  const [left, right] = pair.map(value => result(value, readback));
  return left === null || right === null ? null : { parts: [
    { name: "blank-1", kind: "fraction", value: left }, { name: "blank-2", kind: "fraction", value: right },
  ] };
}

function answer(pair: Pair): Answer {
  const found = answers(pair);
  if (!found) throw new Error("linked calculations must have exact answers");
  return found;
}

export const linkedCalculations: Shape<Limits, Pair> = {
  id: "calc.linked-pair",
  version: 1,
  answerKind: "fraction",
  readLimits(raw) {
    if (isRecord(raw)) {
      const unknown = Object.keys(raw).find(field => field !== "pairs");
      if (unknown !== undefined) return { ok: false, problem: `unknown limit "${unknown}"` };
    }
    if (!isRecord(raw) || !Array.isArray(raw.pairs) || !raw.pairs.length || raw.pairs.length > 100) {
      return { ok: false, problem: "supply 1 to 100 pairs of calculations" };
    }
    const seen = new Set<string>(), pairs: Pair[] = [];
    for (const row of raw.pairs) {
      if (!Array.isArray(row) || row.length !== 2 || row[0] === row[1] ||
          row.some(value => typeof value !== "string" || value.length > 24 || value === "" || strip(value) !== value) ||
          seen.has(canonicalJson(row)) || !answers([row[0], row[1]])) return { ok: false, problem: "supply distinct calculation pairs with exact answers" };
      const pair: Pair = [row[0], row[1]];
      pairs.push(pair);
      seen.add(canonicalJson(pair));
    }
    return { ok: true, limits: { pairs } };
  },
  ...smallSpace<Limits, Pair>({
    list: ({ pairs }) => pairs,
    item: question => ({ question: [...question], answer: answer(question) }),
    difficulty: pair => pair[0].length + pair[1].length,
    width: pair => Math.max(...pair.map(value => value.length)),
  }),
  answer,
  face(pair): FieldsFace {
    return { kind: "fields", prompt: promptOf(pair), rows: pair.map((label, i) => ({ label, blank: `blank-${i + 1}` })) };
  },
  solveAgain(rows) {
    if (rows.length !== 3 || !rows[1].endsWith("□") || !rows[2].endsWith("□")) return null;
    const question: Pair = [strip(rows[1].slice(0, -1)), strip(rows[2].slice(0, -1))];
    if (rows[0] !== promptOf(question) && rows[0] !== "Compare the two calculations.") return null;
    if (question[0] === question[1] || question.some(text => text !== text.trim() || text.length > 24)) return null;
    const answer = answers(question, true);
    return answer ? { question, answer } : null;
  },
  steps(pair) {
    const key = answer(pair);
    const work = pair.map((text, i) => `${text}${text.includes(" = ") ? ", x" : ""} = ${key.parts[i].value}`);
    return [...work, answerLine(key)].map(text => ({ text, marks: [] }));
  },
};
