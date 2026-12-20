import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, type ShapeRegistration } from "../shape-registration";

const modes = ["secant", "horizontal", "origin"] as const;
type Mode = (typeof modes)[number];
const term = (n: number) => n === 1 ? "x" : `${n}x`;
const product = (n: number) => n < 0 ? `(${n}) × (${n})` : `${n} × ${n}`;
const lengths = [1, 2, 3];

function distanceFact(text: string, mode: Mode, value: string, work: string[]) {
  const answer: Answer = { parts: [{ name: "answer", kind: "simplest-radical", value }] };
  return { text, answer, steps: [...work, value].map(said), widths: { characters: text.length }, features: { mode } };
}

function secant(left: number, right: number) {
  const slope = left + right;
  const intercept = -left * right;
  const low = left ** 2, high = right ** 2;
  const dx = right - left, dy = high - low;
  const factor = slope === 7 ? 5 : 1;
  const base = (1 + slope ** 2) / factor ** 2;
  return distanceFact(`Crossing distance: x^2, ${term(slope)}+${intercept}`, "secant", `${dx * factor}sqrt(${base})`, [
    `(${left}) + ${right} = ${slope}`, `(${left}) × ${right} = ${-intercept}`,
    `${product(left)} = ${low}`, `${product(right)} = ${high}`,
    `${right} - (${left}) = ${dx}`, `${high} - ${low} = ${dy}`,
    `${product(dx)} + ${product(dy)} = ${dx ** 2 + dy ** 2}`,
  ]);
}

const horizontalWork = (r: number) => [`${r} × ${r} = ${r ** 2}`, `${r} - (-${r}) = ${2 * r}`];
const horizontal = (r: number) => distanceFact(`Crossing distance: x^2, ${r ** 2}`, "horizontal", String(2 * r), horizontalWork(r));

function origin(rise: number, fall: number, low: number, high: number, x: number) {
  const y = rise * x + low, squared = x * x + y * y;
  return distanceFact(`y=${term(rise)}+${low}, y=${high}-${term(fall)}; origin distance`, "origin", String(Math.sqrt(squared)), [
    `(${high} - ${low}) ÷ (${rise} + ${fall}) = ${x}`,
    `${rise} × (${x}) + ${low} = ${y}`,
    `${product(x)} + ${product(y)} = ${squared}`,
  ]);
}

function originCases() {
  const result: ReturnType<typeof origin>[] = [];
  for (let x = -12; x <= 12; x++) {
    if (x === 0) continue;
    for (let y = 1; y <= 20; y++) {
      if (!Number.isInteger(Math.hypot(x, y))) continue;
      for (let rise = 1; rise <= 12; rise++) for (let fall = 1; fall <= 12; fall++) {
        const low = y - rise * x, high = y + fall * x;
        if (low >= 1 && low <= 20 && high >= 1 && high <= 20) result.push(origin(rise, fall, low, high, x));
      }
    }
  }
  return result;
}

const distances = [
  ...Array.from({ length: 8 }, (_, i) => secant(-1, i + 2)), secant(-2, 3), secant(-2, 4),
  ...lengths.map(horizontal),
  ...originCases(),
];
const horizontalRows = (r: number) => line(horizontal(r).text);

export const intersectionDistanceFacts: ShapeRegistration = {
  id: "geometry.intersection-distance",
  working: "intersection",
  limits: { mode: choiceLimit(modes, "any") },
  space: distances.map(fact => line(fact.text)),
  read: rows => distances.find(fact => fact.text === expressionIn(rows)) ?? null,
  cases: [...modes, "any"].map(mode => ({ name: mode, limits: { mode } })),
  smallSpaces: [{ name: "three horizontal distances", limits: { mode: "horizontal" }, questions: lengths.map(horizontalRows) }],
  examples: [{ name: "distance from a sloped crossing", ...secant(-2, 4), rows: line(secant(-2, 4).text) }],
  witnesses: [{ limit: "mode", limits: { mode: "horizontal" }, inside: horizontalRows(2), outside: line(origin(1, 2, 1, 10, 3).text) }],
  harder: [{ name: "higher horizontal line", easier: horizontalRows(1), harder: horizontalRows(3) }],
  refusedRows: [
    { name: "nonintegral crossings", rows: line("Crossing distance: x^2, 2x+3.5") },
    { name: "intercept above bound", rows: line("Crossing distance: x^2, 9x+10") },
    { name: "crossing without an exact whole distance", rows: line("y=x+5, y=13-x; origin distance") },
    { name: "opposing intercept above bound", rows: line("y=x+9, y=21-x; origin distance") },
  ],
  refusedLimits: [{ name: "unknown distance mode", raw: { mode: "other" }, problem: 'mode must be "secant" or "horizontal" or "origin" or "any"' }],
};
