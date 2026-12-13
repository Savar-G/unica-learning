import fc from "fast-check";
import { FRACTION_STORY_PAIRS, type Answer } from "../../contract";
import { canonicalJson } from "../../hash";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const controls = [
  { route: "model path", firstSpeed: 4, secondSpeed: 8, hours: 2.5, distance: 16 },
  { route: "model trail", firstSpeed: 5, secondSpeed: 9, hours: 2.5, distance: 16.5 },
  { route: "model lane", firstSpeed: 6, secondSpeed: 10, hours: 2.5, distance: 23 },
  { route: "model road", firstSpeed: 7, secondSpeed: 12, hours: 2.5, distance: 20 },
  { route: "model route", firstSpeed: 8, secondSpeed: 15, hours: 2.5, distance: 30.5 },
  { route: "model circuit", firstSpeed: 9, secondSpeed: 16, hours: 3, distance: 34 },
  { route: "model loop", firstSpeed: 10, secondSpeed: 18, hours: 3.5, distance: 51 },
];
/** Half-hours as a mixed number: 1 -> "1/2", 3 -> "1 1/2", 4 -> "2". */
const halves = (count: number) => {
  const whole = Math.floor(count / 2);
  return count % 2 === 0 ? `${whole}` : whole === 0 ? "1/2" : `${whole} 1/2`;
};
/** Each trip's own split, solved in half-hours: x = (b·h − d) / (b − a), y = h − x. */
const split = ({ firstSpeed, secondSpeed, hours, distance }: (typeof controls)[number]) => {
  const xHalves = (2 * (secondSpeed * hours - distance)) / (secondSpeed - firstSpeed);
  const yHalves = 2 * hours - xHalves;
  if (!Number.isInteger(xHalves) || xHalves <= 0 || yHalves <= 0) throw new Error("control needs a positive half-hour split");
  return { x: halves(xHalves), y: halves(yHalves) };
};
const has = (value: unknown, list: unknown) =>
  Array.isArray(list) && list.some(item => canonicalJson(item) === canonicalJson(value));
const examples = controls.map(({ route, firstSpeed, secondSpeed, hours, distance }, i) => {
  const rows = [
    `On the ${route}, a traveller goes at ${firstSpeed} km/h for the first part and ${secondSpeed} km/h for the second. They travel ${distance} km in ${hours} hours. How long do they spend at each speed?`,
    "x: Hours at first speed□", "y: Hours at second speed□",
  ];
  const { x, y } = split(controls[i]);
  const answer: Answer = { parts: [{ name: "x", kind: "fraction", value: x }, { name: "y", kind: "fraction", value: y }] };
  const steps = [`x + y = ${hours}`, `${firstSpeed}x + ${secondSpeed}y = ${distance}`, `x = ${x}, y = ${y}`, `${x}, ${y}`].map(said);
  return { name: route, rows, answer, steps, features: { journeys: controls[i] }, widths: { characters: rows[0].length } };
});
const tooShort = { ...controls[0], distance: 1 };

export const wordTwoSpeedsFacts: ShapeRegistration = {
  id: "word.two-speeds",
  working: "story-system",
  templates: new Map([[FRACTION_STORY_PAIRS, TEMPLATES.get(FRACTION_STORY_PAIRS)!]]),
  limits: { journeys: {
    values: fc.subarray(controls, { minLength: 1 }),
    allows: has,
    widen: (a, b) => controls.filter(control => has(control, a) || has(control, b)),
    bad: [undefined, [], [tooShort], [controls[0], controls[0]]],
  } },
  read: rows => examples.find(example => JSON.stringify(example.rows) === JSON.stringify(rows)) ?? null,
  space: examples.map(example => example.rows),
  cases: [{ name: "recover a different half-hour split for each trip", limits: { journeys: controls } }],
  smallSpaces: [{ name: "two journeys", limits: { journeys: controls.slice(0, 2) }, questions: examples.slice(0, 2).map(example => example.rows) }],
  witnesses: [{ limit: "journeys", limits: { journeys: controls.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "greater speeds", easier: examples[0].rows, harder: examples[6].rows }],
  examples,
  refusedLimits: [{ name: "distance too short", raw: { journeys: [tooShort] },
    problem: "journeys need distinct speeds and a positive half-hour multiple at each speed" }],
  refusedRows: [{ name: "duplicated speed caption", rows: [examples[0].rows[0], examples[0].rows[1], examples[0].rows[1]] }],
};
