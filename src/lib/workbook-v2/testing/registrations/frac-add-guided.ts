import fc from "fast-check";
import type { AnswerPart } from "../../contract";
import { GUIDED_FRACTION_TEMPLATE } from "../../layout/guided-fraction";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import { rangeLimit, type Limits, type Printed, type Rows, type ShapeRegistration } from "../shape-registration";
import { additionSpace, fracAddRegistration, wideAdditionLimits } from "./frac-add";

const remaining = <T>(record: Readonly<Record<string, T>>) =>
  Object.fromEntries(Object.entries(record).filter(([name]) => !["left", "right", "whole"].includes(name)));
const wide = { ...remaining(wideAdditionLimits), relation: "multiple", result: "any" };
const guided = TEMPLATES.get(GUIDED_FRACTION_TEMPLATE)!;
const templates = new Map([[guided.id, guided]]);

const add = ([a, b]: string[], guide: "one" | "both" = "one") => {
  const forms = [a, b];
  const bottom = (s: string) => Number(s.split("/")[1]);
  const target = Math.max(...forms.map(bottom));
  const frames = forms.map(s => guide === "both" || bottom(s) !== target ? `□/${target}` : s);
  const expression = `${a}+${b}=`, rewrite = `${frames.join("+")}=□`;
  return guide === "both" ? [expression, rewrite] : [expression + rewrite];
};
const asGuided = (rows: Rows, guide: "one" | "both"): Rows => {
  const [source] = rows;
  return source ? add(source.replaceAll("⁄", "/").replace(/=□$/, "").split("+").map(s => s.trim()), guide) : [];
};

function read(rows: Rows, guide: "one" | "both"): Printed | null {
  if (rows.length !== 1 && !(rows.length === 2 && rows[0].endsWith("="))) return null;
  const parsed = /^(\d+)\/(\d+)\+(\d+)\/(\d+)=([^+]+)\+([^=]+)=□$/.exec(rows.join(""));
  if (!parsed) return null;
  const [, a, d, b, e, x, y] = parsed;
  const source = fracAddRegistration.read([`${a}/${d}+${b}/${e}=□`]);
  if (!source) return null;
  const target = Math.max(Number(d), Number(e));
  const both = x.startsWith("□") && y.startsWith("□");
  if (both !== (guide === "both")) return null;
  if (d === e || target % Math.min(Number(d), Number(e)) !== 0) return null;
  const terms = [[a, d, x], [b, e, y]];
  const parts: AnswerPart[] = [];
  const rewrites: string[] = [];
  for (const [top, bottom, shown] of terms) {
    if (both || Number(bottom) !== target) {
      if (shown !== `□/${target}`) return null;
      const multiplier = BigInt(target) / BigInt(bottom);
      const number = BigInt(top) * multiplier;
      parts.push({ name: `blank-${parts.length + 1}`, kind: "whole-number", value: String(number) });
      rewrites.push(`${top} × ${multiplier} = ${number}`);
    } else if (shown !== `${top}/${bottom}`) return null;
  }
  parts.push({ ...source.answer.parts[0], name: `blank-${parts.length + 1}` });
  return {
    answer: { parts },
    features: { ...remaining(source.features), result: source.features.regroup === "above" || source.features.reduction === "required" },
    widths: source.widths,
    steps: [...rewrites.map(said), ...source.steps.slice(0, -1), said(parts.map(p => p.value).join(", "))],
  };
}

const measured = new WeakMap<Limits, ReturnType<typeof additionSpace>>();
function measure(limits: Limits) {
  const found = measured.get(limits);
  if (found) return found;
  const result = additionSpace({ ...limits, left: "fraction", right: "fraction", whole: { min: 1, max: 1 } }, limits.result === "carry-or-reduce");
  measured.set(limits, result);
  return result;
}

export function guidedAdditionRegistration(id: string, guide: "one" | "both"): ShapeRegistration {
  const both = guide === "both";
  const rows = (...pair: [string, string]) => add(pair, guide);
  const simple = rows("1/2", "1/4");
  const beyond = rows("1/2", "3/4");
  const witness = (limit: string, choice: unknown, inside: Rows, outside: Rows) =>
    ({ limit, limits: { ...wide, [limit]: choice }, inside, outside });
  const tiny = { ...wide, bottom: { min: 2, max: 4 }, common: { min: 4, max: 4 }, relation: "double" };

  return {
    id, working: "fractions", templates,
    limits: {
      ...remaining(fracAddRegistration.limits),
      bottom: { ...fracAddRegistration.limits.bottom, values: fc.oneof({ weight: 8, arbitrary: fc.constant(wideAdditionLimits.bottom) },
        { weight: 1, arbitrary: rangeLimit(2, 20).values }) },
      common: { ...fracAddRegistration.limits.common, values: fc.oneof({ weight: 8, arbitrary: fc.constant(wideAdditionLimits.common) },
        { weight: 1, arbitrary: rangeLimit(2, 20).values }) },
      regroup: { ...fracAddRegistration.limits.regroup, values: fc.constantFrom("any", "any", "any", "any", "any", "any", "below", "above", "at-least-one") },
      reduction: { ...fracAddRegistration.limits.reduction, values: fc.constantFrom("any", "any", "any", "any", "any", "any", "required", "none") },
      relation: { ...fracAddRegistration.limits.relation, values: fc.constantFrom("multiple", "double"),
        widen: () => "multiple", bad: [undefined, "any", "equal", "coprime"] },
      pairs: { ...fracAddRegistration.limits.pairs, values: fc.constantFrom<string>('"any"', '"any"', '"any"', '"any"', '"any"', '"any"', '[[2,4]]', '[[2,4],[3,6]]')
        .map((value): unknown => JSON.parse(value), value => JSON.stringify(value)) },
      result: {
        values: fc.constantFrom("any", "any", "any", "carry-or-reduce"),
        allows: (actual, limit) => limit === "any" || actual === true,
        widen: () => "any", bad: [undefined, null, "above", "none"],
      },
    },
    read: printed => read(printed, guide),
    samePrintedRows: (expected, actual) => expected.join("") === actual.join(""),
    space: {
      count: limits => measure(limits).count,
      easiest: limits => asGuided(measure(limits).easiest, guide),
      hardest: limits => asGuided(measure(limits).hardest, guide),
      widest: limits => asGuided(measure(limits).widest, guide),
    },
    cases: [
      { name: "related denominators", limits: wide },
      { name: "carry or reduce", limits: { ...wide, result: "carry-or-reduce" } },
      { name: "denominators through twelve", limits: { ...wide, bottom: { min: 2, max: 12 } } },
      { name: "double through twelve", limits: { ...wide, bottom: { min: 2, max: 12 }, relation: "double" } },
      { name: "double through twenty", limits: { ...wide, relation: "double" } },
      { name: "double with carry or reduction", limits: { ...wide, relation: "double", result: "carry-or-reduce" } },
      { name: "carry or reduction within eighths", limits: { ...wide, bottom: { min: 2, max: 8 }, result: "carry-or-reduce" } },
      { name: "related denominators through sixteen", limits: { ...wide, bottom: { min: 2, max: 16 }, regroup: "below" } },
      { name: "double within twelfths with carry or reduction", limits: { ...wide, bottom: { min: 2, max: 12 }, relation: "double", result: "carry-or-reduce" } },
    ],
    smallSpaces: [{
      name: "halves and quarters", limits: tiny,
      questions: [["1/2", "1/4"], ["1/2", "3/4"], ["1/4", "1/2"], ["3/4", "1/2"]].map(pair => add(pair, guide)),
    }],
    witnesses: [
      witness("bottom", { min: 2, max: 4 }, simple, rows("1/2", "1/6")),
      witness("common", { min: 2, max: 4 }, simple, rows("1/2", "1/6")),
      witness("relation", "double", simple, rows("1/2", "1/6")),
      witness("pairs", [[2, 4]], simple, rows("1/2", "1/6")),
      witness("regroup", "below", simple, beyond),
      witness("reduction", "required", rows("1/2", "1/6"), simple),
      witness("result", "carry-or-reduce", beyond, simple),
    ],
    harder: [{ name: "a larger denominator conversion", easier: simple, harder: rows("1/2", "1/10") }],
    examples: [{
      name: "quarters and a simplified sum", rows: simple,
      answer: { parts: [
        { name: "blank-1", kind: "whole-number", value: "2" },
        ...(both ? [{ name: "blank-2", kind: "whole-number" as const, value: "1" }] : []),
        { name: both ? "blank-3" : "blank-2", kind: "fraction", value: "3/4" },
      ] },
      steps: ["1 × 2 = 2", ...(both ? ["1 × 1 = 1"] : []), "1/2 + 1/4 = 2/4 + 1/4", "2/4 + 1/4 = 3/4", both ? "2, 1, 3/4" : "2, 3/4"].map(said),
    }],
    refusedLimits: [{ name: "no unequal denominators in halves", raw: { ...wide, bottom: { min: 2, max: 2 } }, problem: "no question meets these limits" }],
    refusedRows: [
      { name: "wrong denominator", rows: ["1/2+1/4=□/8+□/8=□"] },
      { name: "wrong fixed operand", rows: ["1/2+1/4=□/4+3/4=□"] },
      { name: "no numerator blank", rows: ["1/2+1/4=2/4+1/4=□"] },
      { name: "wrong number of blanks", rows: add(["1/2", "1/4"], both ? "one" : "both") },
      { name: "equal denominators", rows: ["1/3+2/3=□/3+□/3=□"] },
    ],
  };
}

export const fracAddGuidedRegistration = guidedAdditionRegistration("frac.add-guided", "one");
