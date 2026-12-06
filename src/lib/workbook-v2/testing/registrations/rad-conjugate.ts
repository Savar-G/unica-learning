import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const range = { min: 1, max: 6 };
const limits = { form: "any", firstCoefficient: range, secondCoefficient: range };
const roots = [2, 3, 5, 6, 7].flatMap(radicand =>
  ["", "2", "3", "4"].map(prefix => `${prefix}sqrt(${radicand})`));
const terms = ["1", "2", "3", "4", "5", "6", ...roots];
const magnitude = (text: string) => {
  const radical = /^(\d?)sqrt\((\d)\)$/.exec(text);
  return radical ? Number(radical[1] || "1") * Math.sqrt(Number(radical[2])) : Number(text);
};
function squaredWork(term: string) {
  const root = term.includes("sqrt");
  const coefficient = Number(/^\d/.exec(term)?.[0] ?? 1);
  return [coefficient, coefficient, ...(root ? [Number(term.at(-2))] : [])].join(" × ");
}
const squared = (text: string) => Math.round(magnitude(text) ** 2);
function rows(a: string, b: string): Rows {
  const printed = (term: string) => term.replace(/(\d)?sqrt/, (_, coefficient) => coefficient ? `${coefficient} √` : "√");
  const plus = `(${printed(a)} + ${printed(b)})`, minus = `(${printed(a)} − ${printed(b)})`;
  return line(squared(a) % 2 ? `${plus} ${minus}` : `${minus} ${plus}`);
}
function read(input: Rows) {
  const text = expressionIn(input);
  const found = /^\((.+?)([+-])(.+?)\)\(\1([+-])\3\)$/.exec(text?.replaceAll(" ", "").replaceAll("−", "-").replaceAll("√", "sqrt") ?? "");
  if (!text || !found) return null;
  const [, a, sign, b, otherSign] = found;
  if (sign === otherSign || !terms.includes(a) || !terms.includes(b)) return null;
  const radicand = (term: string) => term.includes("sqrt") ? term.at(-2) : "1";
  const aRadicand = radicand(a), bRadicand = radicand(b);
  if (aRadicand === bRadicand) return null;
  if (text !== expressionIn(rows(a, b))) return null;
  const x = magnitude(a), y = magnitude(b);
  const value = Math.round((x + y) * (x - y));
  return {
    answer: { parts: [{ name: "answer", kind: "signed-number" as const, value: String(value) }] },
    features: { form: aRadicand !== "1" && bRadicand !== "1" ? "two-roots" : "one-root", firstCoefficient: Number(/^\d/.exec(a)?.[0] ?? 1), secondCoefficient: Number(/^\d/.exec(b)?.[0] ?? 1) },
    widths: { answerCharacters: String(value).length },
    steps: [
      said(`${squaredWork(a)} - ${squaredWork(b)} = ${squared(a)} - ${squared(b)}`),
      said(`${squared(a)} - ${squared(b)} = ${value}`),
      said(String(value)),
    ],
  };
}
const example = (name: string, a: string, b: string) => {
  const printed = rows(a, b);
  const fact = read(printed)!;
  return { name, rows: printed, answer: fact.answer, steps: fact.steps };
};

export const radicalConjugatesFacts: ShapeRegistration = {
  id: "rad.conjugate",
  working: "fractions",
  limits: { form: choiceLimit(["one-root", "two-roots"], "any"), firstCoefficient: rangeLimit(1, 6), secondCoefficient: rangeLimit(1, 6) },
  read,
  space: terms.flatMap(a => terms.map(b => rows(a, b)).filter(printed => read(printed) !== null)),
  cases: [{ name: "whole terms and scaled roots", limits }],
  smallSpaces: [{
    name: "one and an unscaled root",
    limits: { form: "one-root", firstCoefficient: { min: 1, max: 1 }, secondCoefficient: { min: 1, max: 1 } },
    questions: ["sqrt(2)", "sqrt(3)", "sqrt(5)", "sqrt(6)", "sqrt(7)"]
      .flatMap(root => [rows("1", root), rows(root, "1")]),
  }],
  witnesses: [
    { limit: "form", limits: { ...limits, form: "one-root" }, inside: rows("3", "2sqrt(2)"), outside: rows("sqrt(3)", "sqrt(5)") },
    { limit: "firstCoefficient", limits: { ...limits, firstCoefficient: { min: 2, max: 3 } }, inside: rows("3", "sqrt(2)"), outside: rows("4", "sqrt(2)") },
    { limit: "secondCoefficient", limits: { ...limits, secondCoefficient: { min: 2, max: 3 } }, inside: rows("sqrt(2)", "3"), outside: rows("sqrt(2)", "4") },
  ],
  harder: [{ name: "two scaled roots", easier: rows("3", "sqrt(2)"), harder: rows("2sqrt(3)", "4sqrt(7)") }],
  examples: [
    example("positive answer", "3", "2sqrt(2)"),
    example("negative answer with the minus bracket first", "2sqrt(3)", "4sqrt(7)"),
  ],
  refusedLimits: [
    { name: "zero coefficient", raw: { ...limits, firstCoefficient: { min: 0, max: 2 } }, problem: "firstCoefficient must be from 1 to 6" },
  ],
  refusedRows: [
    { name: "both brackets use plus", rows: line("(3 + √(2)) (3 + √(2))") },
    { name: "different root in each bracket", rows: line("(3 + √(2)) (3 − √(3))") },
    { name: "like radicals in each bracket", rows: rows("2sqrt(3)", "4sqrt(3)") },
    { name: "brackets in the wrong order", rows: line("(3 − √(2)) (3 + √(2))") },
    { name: "explicit unit root coefficient", rows: line("(3 + 1 √(2)) (3 − 1 √(2))") },
    { name: "missing spaces around signs", rows: line("(3+√(2)) (3−√(2))") },
    { name: "hyphen in place of a minus sign", rows: line("(3 + √(2)) (3 - √(2))") },
  ],
};
