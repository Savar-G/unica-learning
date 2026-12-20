import { describe, expect, it } from "vitest";
import { chooseQuestions } from "../build/row-questions";
import { canonicalJson, pick, seedFrom } from "../hash";
import { SHAPE_REGISTRATIONS } from "../testing/shape-registrations";
import { isInside, type Limits, type Rows } from "../testing/shape-registration";
import { factAdd, factMul, factSub, type FactLimits } from "./facts";
import { SHAPES } from "./index";

const listed = SHAPE_REGISTRATIONS.filter((reg) => SHAPES.get(reg.id)?.list);
const cases = listed.flatMap((reg) => reg.cases.map((c) => [reg.id, c.name, c.limits] as const));

describe("the question of a seed", () => {
  it("is looked at in each small space", () => {
    expect(listed.map((reg) => reg.id)).toEqual(["fact.add", "fact.sub", "fact.mul", "add.repeated", "lcm.pair", "missing.factor", "missing.addend", "div.fact", "div.remainder", "frac.rewrite", "frac.to-mixed", "frac.to-improper", "frac.reduce", "frac.reduce-once", "decimal.place", "decimal.to-fraction", "decimal.expression", "decimal.column", "decimal.from-fraction", "decimal.place-name", "frac.expression", "int.signed", "alg.substitute", "eq.linear", "eq.fraction", "alg.polynomial", "sys2.solve", "root.square", "function.value", "eq.quadratic", "root.simplify", "root.product", "ineq.linear", "complex.product", "eq.rational-roots", "graph.line-grid", "graph.line-slope", "line.equation", "line.model", "line.vertical", "graph.parabola-grid", "graph.read-slope", "graph.read-y-intercept", "graph.read-x-intercept", "graph.read-meet", "graph.read-vertex", "graph.read-turning-point", "graph.read-line-parabola", "parabola.vertex", "parabola.feature", "parabola.coefficient", "parabola.vertex-form-values", "graph.vertex-form", "line.point-slope", "line.intercept", "line.intersections", "line.x-intercept", "line.triangle-area", "root.rationalize", "quadratic.complete-square", "quadratic.square-term", "root.combine", "inequality.linear", "inequality.intersection", "inequality.whole-number-range", "geometry.solid-distance", "geometry.solid-radical-distance", "geometry.right-triangle", "geometry.special-triangle", "geometry.triangle-distance", "quadratic.formula", "quadratic.factor", "poly.remainder", "poly.remainder-linear", "lcm.three", "alg.collect-terms", "alg.column-binomial", "eq.linear-exact", "alg.substitute-exact", "frac.signed-numerator", "int.signed-rewrite", "int.number-line-move", "poly.expand-product", "poly.expand-identity", "poly.factor-common-bracket", "poly.factor-bracket-extended", "poly.factoring-coefficients", "sys2.two-variable", "system.linear", "poly.factor-substitution", "poly.factor-completely", "poly.factor-power-difference", "poly.factor-quadratic", "poly.factor-monic", "mul.line-ten-pairs", "mul.column-ladder", "frac.add-whole-then-fractions", "frac.sub-mixed-then-whole", "frac.mul-fraction-whole-mixed", "frac.sub-largest-denominator-last", "frac.add-fractions-then-mixed", "frac.add-largest-denominator-last", "frac.mul-mixed-products-last", "frac.add-mostly-carrying-review", "frac.add-mixed-addition-pairs", "frac.sub-with-and-without-borrowing", "root.fraction", "root.negative-square", "root.decimal", "eq.common-base", "poly.divide-monomial", "poly.divide", "integral.linear-definite", "limit.quotient-substitution", "log.domain", "log.evaluate", "derivative.polynomial", "limit.polynomial-substitution", "quad.rational-solve", "word.expression", "word.one-equation", "word.count-and-total", "quadratic.formula-monic-surds", "parabola.zeros", "alg.multiply-monomials", "alg.power-monomials", "poly.distribute-monomial", "alg.divide-monomials", "poly.monomial-chain", "eq.literal", "poly.factor-gcf", "geometry.intersection-distance", "geometry.intersection-area", "eq.brackets", "quadratic.complete-square-surds", "poly.special-product", "poly.expand-forms", "eq.fraction-inverse", "frac.rewrite-three", "decimal.stack", "inequality.chained-range", "root.square-and-roots", "line.full-equation", "parabola.crossings", "root.order-mixed", "root.bounds", "line.read-equation", "line.read-features", "line.rule-values", "line.plot-points", "inequality.integer-endpoint", "quadratic.scaled-square", "parabola.complete-square", "parabola.details", "geometry.worksheet", "geometry.right-triangle-test", "geometry.isosceles-height", "line.restricted-range", "line.responses", "inequality.test-condition", "parabola.from-vertex", "parabola.restricted-range", "root.expand-binomial", "root.expand-collect", "root.distribute-surd", "root.product-steps"]);
  });

  it.each(cases)("has an equal chance, because it is the one at the place that the seed picks: %s, %s", (id, _name, limits) => {
    const reg = SHAPE_REGISTRATIONS.find((r) => r.id === id);
    const shape = SHAPES.get(id);
    if (!reg || !shape?.list) throw new Error("no shape");
    const rowsInside = (reg.space as readonly Rows[]).filter((rows) => { const printed = reg.read(rows); return printed !== null && isInside(reg, printed, limits as Limits); });
    const all = shape.list(limits).map((question) => canonicalJson(question));
    expect(new Set(all)).toEqual(new Set(rowsInside.map((rows) => canonicalJson(shape.solveAgain(rows)?.question))));
    const seeds = Array.from({ length: 60 }, (_, i) => seedFrom("place", i));
    expect(seeds.map((seed) => canonicalJson(shape.generate(limits, seed).question))).toEqual(seeds.map((seed) => all[pick(seed, all.length)]));
  });
});

describe("a row in order", () => {
  const wide = (tables: number[], order: FactLimits["order"], max = 10): FactLimits => ({ tables, second: { min: 0, max }, result: { min: 0, max: 100 }, order });
  const texts = (limits: FactLimits, items: number) => (factMul.orderedRuns?.(limits, items) ?? []).map((run) => run.map(({ a, b }) => `${a}×${b}`));

  it("is a part of one table when a table is long enough, and each such part is there", () => {
    const rows = texts(wide([2, 5], "up"), 9);
    for (const row of rows) expect(new Set(row.map((t) => t.split("×")[0])).size).toBe(1);
    expect(rows.map(([first]) => first)).toEqual(["2×0", "2×1", "2×2", "5×0", "5×1", "5×2"]);
  });

  it("goes on with the next table when no table is long enough", () => {
    expect(texts(wide([2, 5], "up", 2), 6)).toEqual([["2×0", "2×1", "2×2", "5×0", "5×1", "5×2"]]);
    expect(texts(wide([2, 5], "down", 2), 6)).toEqual([["5×2", "5×1", "5×0", "2×2", "2×1", "2×0"]]);
  });

  it("is only for limits that ask for one", () => expect(factMul.orderedRuns?.(wide([2], "mixed"), 3)).toBeNull());
});

describe("multiplication in adjacent factor-of-ten pairs", () => {
  const shape = SHAPES.get("mul.line-ten-pairs");
  const limits = { a: { min: 27, max: 28 }, base: { min: 3, max: 4 } };

  it("offers every pair-aligned run without splitting a pair", () => {
    expect(shape?.orderedRuns?.(limits, 4)).toEqual([
      [{ a: 27, b: 3 }, { a: 27, b: 30 }, { a: 27, b: 4 }, { a: 27, b: 40 }],
      [{ a: 27, b: 4 }, { a: 27, b: 40 }, { a: 28, b: 3 }, { a: 28, b: 30 }],
      [{ a: 28, b: 3 }, { a: 28, b: 30 }, { a: 28, b: 4 }, { a: 28, b: 40 }],
    ]);
  });

  it("uses a later run to leave a required pair on the other side", () => {
    if (!shape) throw new Error("Missing factor-of-ten shape");
    const a = { min: 27, max: 27 };
    const front = { id: "front", shape, limits: { a, base: { min: 2, max: 4 } }, items: 4, seedOf: () => "front" };
    const back = { id: "back", shape, limits: { a, base: { min: 2, max: 2 } }, items: 2, seedOf: () => "back" };
    const chosen = chooseQuestions([[front], [back]]);
    expect(chosen.get(front)).toEqual([{ a: 27, b: 3 }, { a: 27, b: 30 }, { a: 27, b: 4 }, { a: 27, b: 40 }]);
    expect(chosen.get(back)).toEqual([{ a: 27, b: 2 }, { a: 27, b: 20 }]);
  });

  it("refuses a row that would leave a pair unfinished", () => {
    expect(shape?.orderedRuns?.(limits, 3)).toEqual([]);
  });
});

describe("the swapped form", () => {
  const limits: FactLimits = { tables: [5], second: { min: 1, max: 10 }, result: { min: 0, max: 100 }, order: "mixed" };
  it("turns the two numbers round, and says whether the row allows it", () => {
    expect(factMul.swapped?.({ a: 5, b: 7 }, limits)).toEqual({ question: { a: 7, b: 5 }, inLimits: false });
    expect(factMul.swapped?.({ a: 5, b: 7 }, { ...limits, tables: [5, 7] })).toEqual({ question: { a: 7, b: 5 }, inLimits: true });
    expect(factAdd.swapped?.({ a: 3, b: 5 }, { ...limits, tables: [3, 5] })).toEqual({ question: { a: 5, b: 3 }, inLimits: true });
  });
  it("is not there for two equal numbers, and not for subtraction", () => {
    expect([factMul.swapped?.({ a: 5, b: 5 }, limits), factAdd.swapped?.({ a: 5, b: 5 }, limits)]).toEqual([null, null]);
    expect(factSub.swapped).toBeUndefined();
  });
});
