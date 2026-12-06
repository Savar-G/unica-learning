import { answerLine, type Answer } from "../../contract";
import { line, said } from "../fraction-facts";
import { rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max: number) => ({ min, max });
const limits = { slope: range(1, 3), base: range(2, 16) };
const paper = (rising: string, offset: number) => line(`Area (sq units) y=${rising},y=${offset}-x,y=0`);
const key = (area: number): Answer => ({
  parts: [{ name: "answer", kind: "quantity", value: String(area), unit: area === 1 ? "square unit" : "square units" }],
});

const known = new Map<string, { rows: Rows; slope: number; base: number; x: number; height: number; area: number }>();
for (const [slope, rule] of [[1, "x"], [2, "2x"], [3, "3x"]] as const) {
  for (let x = 1; x <= 8; x++) {
    const height = slope * x;
    const base = x + height;
    if (base > 16) continue;
    const rows = paper(rule, base);
    // Divide the triangle into right triangles at the vertical from the crossing.
    const area = x * height / 2 + height * height / 2;
    known.set(rows[0], { rows, slope, base, x, height, area });
  }
}

const easy = paper("x", 2);
const sample = paper("2x", 6);
const harder = paper("3x", 12);

export const lineTriangleAreaRegistration: ShapeRegistration = {
  id: "line.triangle-area",
  working: "fractions",
  limits: { slope: rangeLimit(1, 3), base: rangeLimit(2, 16) },
  read(rows) {
    if (rows.length !== 1) return null;
    const found = known.get(rows[0]);
    if (!found) return null;
    const { slope, base, x, height, area } = found;
    const answer = key(area);
    return {
      answer,
      features: { slope, base },
      widths: { characters: rows[0].length },
      steps: [
        `${base} ÷ (${slope} + 1) = ${x}`,
        `${slope} × ${x} = ${height}`,
        `${base} × ${height} ÷ 2 = ${area}`,
        answerLine(answer),
      ].map(said),
    };
  },
  space: Array.from(known.values(), ({ rows }) => rows),
  cases: [{ name: "triangles bounded by two lines and the x-axis", limits }],
  smallSpaces: [{
    name: "two possible crossings for the same rising line",
    limits: { slope: range(2, 2), base: range(5, 9) },
    questions: [sample, paper("2x", 9)],
  }],
  witnesses: [
    { limit: "slope", limits: { ...limits, slope: range(2, 2) }, inside: sample, outside: easy },
    { limit: "base", limits: { ...limits, base: range(6, 6) }, inside: sample, outside: easy },
  ],
  harder: [{ name: "wider triangle and steeper rising line", easier: easy, harder }],
  examples: [{
    name: "find the crossing height before using base times height",
    rows: sample,
    answer: key(12),
    steps: ["6 ÷ (2 + 1) = 2", "2 × 2 = 4", "6 × 4 ÷ 2 = 12", "12 square units"].map(said),
  }],
  refusedLimits: [{ name: "zero base", raw: { ...limits, base: range(0, 2) }, problem: "base must be from 2 to 16" }],
  refusedRows: [
    { name: "fractional crossing outside this shape", rows: paper("2x", 4) },
    { name: "missing bounding axis", rows: line("Area (sq units) y=2x,y=6-x") },
  ],
};
