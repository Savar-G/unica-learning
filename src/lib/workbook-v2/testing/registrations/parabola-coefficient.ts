import { line, said } from "../fraction-facts";
import { rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const key = (value: string) => ({ parts: [{ name: "answer", kind: "signed-number" as const, value }] });
const paper = (rule: string, point: string) => line(`(${point}) on y=ax^2, y=${rule}. a`);
const printedSquares = [[2, 4, [4, 8, 12, 16]], [3, 9, [9]], [4, 16, [16]]] as const;
const known = new Map<string, { rows: Rows; x: number; y: number; square: number; slope: number }>();
for (const [x, square, ordinates] of printedSquares) {
  for (const y of ordinates) {
    const rules = new Map([[x, "x"], [x + x, "2x"], [x + x + x, "3x"]]);
    for (const [rise, term] of rules) {
      if (rise >= y) continue;
      const rows = paper(`${term}+${y - rise}`, `${x},${y}`);
      known.set(rows[0], { rows, x, y, square, slope: rise / x });
    }
  }
}
const range = (min: number, max: number) => ({ min, max });
const limits = { coefficient: range(1, 4), abscissa: range(2, 4), slope: range(1, 3) };
const low = paper("2x+3", "3,9");
const high = paper("3x+10", "2,16");

export const parabolaCoefficientRegistration: ShapeRegistration = {
  id: "parabola.coefficient",
  working: "lines",
  limits: { coefficient: rangeLimit(1, 4), abscissa: rangeLimit(2, 4), slope: rangeLimit(1, 3) },
  read(rows) {
    if (rows.length !== 1) return null;
    const found = known.get(rows[0]);
    if (!found) return null;
    const { x, y, square, slope } = found;
    const quotient = String(y / square);
    return {
      answer: key(quotient),
      features: { coefficient: Number(quotient), abscissa: x, slope },
      widths: { prompt: rows[0].length },
      steps: [`${x} × ${x} = ${square}`, `${y} ÷ ${square} = ${quotient}`, quotient].map(said),
    };
  },
  space: Array.from(known.values(), ({ rows }) => rows),
  cases: [{ name: "positive integer coefficients", limits }],
  smallSpaces: [{
    name: "coefficient of three",
    limits: { ...limits, coefficient: range(3, 3) },
    questions: [paper("x+10", "2,12"), paper("2x+8", "2,12"), paper("3x+6", "2,12")],
  }],
  witnesses: [
    { limit: "coefficient", limits: { ...limits, coefficient: range(4, 4) }, inside: high, outside: low },
    { limit: "abscissa", limits: { ...limits, abscissa: range(3, 3) }, inside: low, outside: high },
    { limit: "slope", limits: { ...limits, slope: range(3, 3) }, inside: high, outside: low },
  ],
  harder: [{ name: "larger coordinates in the substitution", easier: low, harder: high }],
  examples: [{
    name: "substitute the given point and divide by x squared",
    rows: low,
    answer: key("1"),
    steps: ["3 × 3 = 9", "9 ÷ 9 = 1", "1"].map(said),
  }],
  refusedLimits: [{
    name: "zero abscissa",
    raw: { ...limits, abscissa: range(0, 2) },
    problem: "abscissa must be from 2 to 4",
  }],
  refusedRows: [
    { name: "given point does not satisfy the line", rows: paper("2x+2", "3,9") },
    { name: "non-integral coefficient", rows: paper("x+3", "2,5") },
    { name: "zero abscissa cannot determine the coefficient", rows: paper("2x+3", "0,3") },
    { name: "coordinate outside practice range", rows: paper("2x+12", "3,18") },
  ],
};
