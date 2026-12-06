import type { Answer } from "../../contract";
import { line, said } from "../fraction-facts";
import { rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max: number) => ({ min, max });
const limits = { start: range(1, 4), run: range(2, 4), tail: range(1, 4) };
const paper = (x1: number, y1: number, x2: number, y2: number) =>
  line(`x-intercept point, (${x1},${y1}),(${x2},${y2})`);
const key = (x: number): Answer => ({ parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, 0)` }] });

const known = new Map<string, { rows: Rows; x1: number; y1: number; x2: number; y2: number; cut: number }>();
for (let cut = 4; cut <= 12; cut++) {
  for (let x1 = 1; x1 <= 4; x1++) {
    for (let x2 = x1 + 2; x2 <= x1 + 4; x2++) {
      const y1 = cut - x1, y2 = cut - x2;
      if (y2 < 1 || y2 > 4) continue;
      const rows = paper(x1, y1, x2, y2);
      known.set(rows[0], { rows, x1, y1, x2, y2, cut });
    }
  }
}

const low = paper(1, 3, 3, 1);
const high = paper(4, 8, 8, 4);
const sample = paper(2, 6, 5, 3);

export const xInterceptRegistration: ShapeRegistration = {
  id: "line.x-intercept",
  working: "fractions",
  limits: { start: rangeLimit(1, 4), run: rangeLimit(2, 4), tail: rangeLimit(1, 4) },
  read(rows) {
    if (rows.length !== 1) return null;
    const found = known.get(rows[0]);
    if (!found) return null;
    const { x1, y1, x2, y2, cut } = found;
    return {
      answer: key(cut),
      features: { start: x1, run: x2 - x1, tail: y2 },
      widths: { characters: rows[0].length },
      steps: [
        `(${y2} - ${y1}) ÷ (${x2} - ${x1}) = -1`,
        `${y1} - (-1) × ${x1} = ${cut}`,
        `-1 × ${cut} + ${cut} = 0`,
        `(${cut}, 0)`,
      ].map(said),
    };
  },
  space: Array.from(known.values(), ({ rows }) => rows),
  cases: [{ name: "descending lines through two points", limits }],
  smallSpaces: [{
    name: "vary the first point along lines with the same run and tail",
    limits: { start: range(1, 2), run: range(3, 3), tail: range(3, 3) },
    questions: [paper(1, 6, 4, 3), sample],
  }],
  witnesses: [
    { limit: "start", limits: { ...limits, start: range(2, 2) }, inside: sample, outside: low },
    { limit: "run", limits: { ...limits, run: range(3, 3) }, inside: sample, outside: low },
    { limit: "tail", limits: { ...limits, tail: range(3, 3) }, inside: sample, outside: low },
  ],
  harder: [{ name: "intercept farther from the origin", easier: low, harder: high }],
  examples: [{
    name: "find the slope and set y to zero",
    rows: sample,
    answer: key(8),
    steps: ["(3 - 6) ÷ (5 - 2) = -1", "6 - (-1) × 2 = 8", "-1 × 8 + 8 = 0", "(8, 0)"].map(said),
  }],
  refusedLimits: [{ name: "no horizontal change", raw: { ...limits, run: range(0, 2) }, problem: "run must be from 2 to 4" }],
  refusedRows: [
    { name: "line with another slope", rows: paper(2, 6, 5, 2) },
    { name: "answers must come after both points", rows: line("x-intercept point, (2,6)") },
  ],
};
