import { afterAll, describe, expect, inject, it } from "vitest";
import { TRIPLE_REWRITE_TEMPLATE } from "../layout/fraction-rewrite-place";
import type { Rect } from "../contract";
import { TEMPLATES, type PageTemplate, type TokenPlace } from "../layout/templates";
import { SHAPES } from "../shapes";
import { readShapeFingerprints } from "./shape-fingerprints";
import { checkShape, SAMPLE_SEED, SEEDS, type ShapeReport } from "./shape-harness";
import { SHAPE_REGISTRATIONS } from "./shape-registrations";

declare module "vitest" {
  interface ProvidedContext {
    shapeShard?: { index: number; count: number };
  }
}

const finiteLimitCounts = new Map([
  ["geometry.area-proof", 10],
  ["geometry.worksheet", 52],
  ["geometry.isosceles-height", 34],
  ["root.order-mixed", 28],
  ["inequality.chained-range", 51],
  ["geometry.intersection-distance", 4],
  ["geometry.intersection-area", 50],
  ["geometry.solid-radical-distance", 52],
  ["poly.factor-completely", 15],
  ["eq.fraction", 28],
]);
const expansionId = "poly.expand-forms";
const rewriteId = "frac.rewrite";
const recallId = "mul.line-recall";

describe("registered shapes", () => {
  const { index, count } = inject("shapeShard") ?? { index: 1, count: 1 };
  const assigned = SHAPE_REGISTRATIONS.filter((_, i) => i % count === index - 1);
  const reports: ShapeReport[] = [];
  const fingerprints = readShapeFingerprints();
  const wide = TEMPLATES.get("expressions-wide-1x10")!;
  const recallTemplate = TEMPLATES.get("facts-2x10-wide-answer")!;
  const tripleTemplate = TEMPLATES.get(TRIPLE_REWRITE_TEMPLATE)!;
  const diagnosticReadback = { ...wide, id: "diagnostic-expansion-readback", holds: { ...wide.holds, "characters in an answer": 64 } };
  const blanks = TEMPLATES.get("blanks-1x10")! as PageTemplate<TokenPlace>;
  const rewriteSide = ({ frame, places }: PageTemplate<TokenPlace>["sides"]["front"]) => {
    const base = places[0];
    const one = base.forms[1];
    const down = (rect: Rect): Rect => ({ ...rect, y: rect.y + base.slot.h });
    const two = one.map(({ text, area }) => ({
      text: text && down(text),
      area: area && { answer: down(area.answer), reach: down(area.reach) },
    }));
    return { frame, places: [{ ...base, forms: [one, [...one, ...two]],
      question: { ...base.question, h: base.question.h * 2 } }] };
  };
  const rewriteReadback = { ...blanks, id: "diagnostic-rewrite-readback",
    holds: { "places in its line": 10, "characters in a number": 5, "characters in an answer": 3 },
    sides: { front: rewriteSide(blanks.sides.front), back: rewriteSide(blanks.sides.back) } };

  it.each(assigned)("$id passes every check on at least 1,000 seeds", (registration) => {
    const { id } = registration;
    const report = checkShape(SHAPES.get(id)!, registration, {
      fingerprints,
      ...(id === recallId ? { templates: new Map([[recallTemplate.id, recallTemplate]]) } : {}),
      ...(id === "frac.rewrite-three" ? { templates: new Map([[tripleTemplate.id, tripleTemplate]]) } : {}),
      diagnosticReadback: id === expansionId ? diagnosticReadback : id === rewriteId ? rewriteReadback : undefined,
    });
    reports.push(report);
    expect(report.failures.map((f) => f.message)).toEqual([]);
    expect(report.evidence.seeds).toBeGreaterThanOrEqual(1000);
    const finite = finiteLimitCounts.get(id);
    if (finite === undefined) expect(report.evidence.spaces).toBeGreaterThanOrEqual(60);
    else expect(report.evidence.spaces).toBe(finite);
    expect(SEEDS).toBe(1000);
  });

  it("line.triangle-area reads the offset line and uses the full triangle base", () => {
    const shape = SHAPES.get("line.triangle-area")!;
    const hit = shape.solveAgain(["Area (sq units) y=x+1,y=7-x,y=0=□"]);
    expect(hit?.question).toEqual({ slope: 1, base: 7, intercept: 1 });
    expect(hit?.answer.parts).toEqual([{ name: "answer", kind: "quantity", value: "16", unit: "sq units" }]);
    expect(shape.steps(hit?.question).map(step => step.text)).toContain("8 × 4 ÷ 2 = 16");
  });

  it.each([
    ["parabola.vertex", "Vertex of y=x^2/2+x+3/2=□", "Vertex of y=x^2/2+1x+3/2=□"],
    ["parabola.vertex", "Vertex of y=x^2/2-x+3/2=□", "Vertex of y=x^2/2-1x+3/2=□"],
    ["eq.quadratic", "x^2-x-42=0, x=□", "x^2-1x-42=0, x=□"],
    ["quadratic.complete-square", "x^2+x=30, x=□", "x^2+1x=30, x=□"],
    ["quadratic.factor", "2x^2-x-3=0, x=□", "2x^2-1x-3=0, x=□"],
  ])("%s reads both spellings of a unit coefficient", (id, current, previous) => {
    const shape = SHAPES.get(id)!;
    const read = shape.solveAgain([current]);
    expect(read).not.toBeNull();
    expect(shape.solveAgain([previous])).toEqual(read);
  });

  afterAll(() => {
    if (reports.length) console.info(`[shape-harness] ${reports.map((r) => `${r.shape} v${r.version}: ${Math.round(r.durationMs)} ms, ${r.evidence.seeds} seeds, ${r.evidence.spaces} of ${r.evidence.limits} limits, ${r.evidence.questions} questions`).join("; ")} (fast-check seed ${SAMPLE_SEED})`);
  });
});
