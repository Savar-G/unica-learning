import fc from "fast-check";
import { FRACTION_STORY_PAIRS, type Answer } from "../../contract";
import { canonicalJson } from "../../hash";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const controls = [
  { route: "model path", firstSpeed: 4, secondSpeed: 8, hours: 2.5, distance: 16 },
  { route: "model trail", firstSpeed: 5, secondSpeed: 9, hours: 2.5, distance: 18.5 },
  { route: "model lane", firstSpeed: 6, secondSpeed: 10, hours: 2.5, distance: 21 },
  { route: "model road", firstSpeed: 7, secondSpeed: 12, hours: 2.5, distance: 25 },
  { route: "model route", firstSpeed: 8, secondSpeed: 15, hours: 2.5, distance: 30.5 },
  { route: "model circuit", firstSpeed: 9, secondSpeed: 16, hours: 2.5, distance: 33 },
  { route: "model loop", firstSpeed: 10, secondSpeed: 18, hours: 2.5, distance: 37 },
];
const has = (value: unknown, list: unknown) =>
  Array.isArray(list) && list.some(item => canonicalJson(item) === canonicalJson(value));
const examples = controls.map(({ route, firstSpeed, secondSpeed, hours, distance }, i) => {
  const rows = [
    `On the ${route}, a traveller goes at ${firstSpeed} km/h for the first part and ${secondSpeed} km/h for the second. They travel ${distance} km in ${hours} hours. How long do they spend at each speed?`,
    "x: Hours at first speed□", "y: Hours at second speed□",
  ];
  const answer: Answer = { parts: [{ name: "x", kind: "fraction", value: "1" }, { name: "y", kind: "fraction", value: "1 1/2" }] };
  const steps = [`x + y = ${hours}`, `${firstSpeed}x + ${secondSpeed}y = ${distance}`, "x = 1, y = 1 1/2", "1, 1 1/2"].map(said);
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
  cases: [{ name: "recover one and one and a half hours", limits: { journeys: controls } }],
  smallSpaces: [{ name: "two journeys", limits: { journeys: controls.slice(0, 2) }, questions: examples.slice(0, 2).map(example => example.rows) }],
  witnesses: [{ limit: "journeys", limits: { journeys: controls.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "greater speeds", easier: examples[0].rows, harder: examples[6].rows }],
  examples,
  refusedLimits: [{ name: "distance too short", raw: { journeys: [tooShort] },
    problem: "journeys need distinct speeds and a positive half-hour multiple at each speed" }],
  refusedRows: [{ name: "duplicated speed caption", rows: [examples[0].rows[0], examples[0].rows[1], examples[0].rows[1]] }],
};
