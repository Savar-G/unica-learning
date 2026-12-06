import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, oftenWide, rangeLimit, type ShapeRegistration } from "../shape-registration";

const whole = ["position", "keep-positive", "opposite-positive", "opposite-negative"];
const countTo = (maximum: number) => Array.from({ length: maximum }, (_, i) => i + 1);
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "fraction", value }] });
const fixtures = new Map<string, { mode: string; magnitude: number; denominator: number | null; working: string; value: string }>();
function record(text: string, mode: string, magnitude: number, denominator: number | null, working: string, value: string) {
  fixtures.set(text, { mode, magnitude, denominator, working, value });
}
for (const n of countTo(16)) {
  record(`${n} to the left of 0`, "position", n, null, `0 - ${n}`, String(-n));
  record(`+(+${n})`, "keep-positive", n, null, `0 + ${n}`, String(n));
  record(`-(+${n})`, "opposite-positive", n, null, `0 - ${n}`, String(-n));
  record(`-(-${n})`, "opposite-negative", n, null, `0 - (-${n})`, String(n));
  for (const denominator of countTo(16).filter(bottom => bottom > n)) {
    const scale = countTo(n).filter(d => n % d === 0 && denominator % d === 0).at(-1)!;
    const value = `${n / scale}/${denominator / scale}`;
    record(`Opposite of (-${n}/${denominator})`, "opposite-fraction", n, denominator, `0 - (-${n}/${denominator})`, value);
  }
}
const all = { magnitude: { min: 1, max: 16 }, denominator: { min: 2, max: 16 }, mode: "any" };
const position = "5 to the left of 0";
const positive = "-(-5)";
const proper = "Opposite of (-6/8)";
const magnitudeRule = rangeLimit(1, 16);
const magnitudes = fc.tuple(fc.integer({ min: 1, max: 6 }), fc.integer({ min: 9, max: 16 })).map(([min, max]) => ({ min, max }));
const denominatorRule = oftenWide(rangeLimit(2, 16), all.denominator);
const steps = (working: string, value: string) => [`${working} = ${value}`, value].map(said);
export const signedRewriteFacts: ShapeRegistration = {
  id: "int.signed-rewrite",
  working: "signed-expressions",
  limits: {
    magnitude: { ...magnitudeRule, values: fc.oneof(magnitudeRule.values, magnitudes) },
    denominator: { ...denominatorRule, allows: (value, limit) => value === null || denominatorRule.allows(value, limit) },
    mode: choiceLimit([...whole, "opposite-fraction"], "any"),
  },
  read(printed) {
    const text = expressionIn(printed) ?? "", fixture = fixtures.get(text);
    if (!fixture) return null;
    return {
      answer: key(fixture.value),
      features: { magnitude: fixture.magnitude, denominator: fixture.denominator, mode: fixture.mode },
      widths: { characters: text.length * 10 + fixture.value.length },
      steps: steps(fixture.working, fixture.value),
    };
  },
  space: [...fixtures.keys()].map(line),
  cases: [{ name: "every paired sign", limits: all }],
  smallSpaces: [{ name: "opposite of two negative integers", limits: { ...all, mode: "opposite-negative", magnitude: { min: 4, max: 5 } }, questions: ["-(-4)", positive].map(line) }],
  witnesses: [
    { limit: "magnitude", limits: { ...all, magnitude: { min: 5, max: 5 } }, inside: line(position), outside: line(proper) },
    { limit: "denominator", limits: { ...all, denominator: { min: 8, max: 8 } }, inside: line(proper), outside: line("Opposite of (-6/7)") },
    { limit: "mode", limits: { ...all, mode: "opposite-negative" }, inside: line(positive), outside: line(position) },
  ],
  harder: [{ name: "interpret a pair of signs", easier: line(position), harder: line(positive) }],
  examples: [
    { name: "read a negative position", rows: line(position), answer: key("-5"), steps: steps("0 - 5", "-5") },
    { name: "the opposite of a negative number", rows: line(positive), answer: key("5"), steps: steps("0 - (-5)", "5") },
    { name: "the opposite of a negative fraction in lowest terms", rows: line(proper), answer: key("3/4"), steps: steps("0 - (-6/8)", "3/4") },
  ],
  refusedLimits: [{ name: "no proper fraction meets the bounds", raw: { ...all, mode: "opposite-fraction", magnitude: { min: 8, max: 8 }, denominator: { min: 2, max: 8 } }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "a whole-number pair needs two signs", rows: line("-(5)") },
    { name: "the fraction must be proper", rows: line("Opposite of (-8/6)") },
    { name: "a location must have a positive distance", rows: line("0 to the left of 0") },
  ],
};
