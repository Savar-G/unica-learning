import type { Answer, AnswerPartKind } from "../contract";
import { TEMPLATES } from "../layout/templates";
import { GRID_FIELDS_PRACTICE } from "../layout/practice-ink";
import { said } from "./fraction-facts";
import { rangeLimit, type Rows, type ShapeRegistration } from "./shape-registration";

type Request = "equation" | "features";
const limits = (min: number, max = min) => ({ min, max });
const full = { rise: limits(-3, 3), run: limits(1, 2), intercept: limits(-2, 2) };

export function lineFromGraphFacts(id: string, request: Request): ShapeRegistration {
  const isEquation = request === "equation";
  const title = isEquation ? "Write the equation of the line." : "Read the line shown.";
  const labels = isEquation ? ["Equation□"] : ["Slope□", "y-intercept□"];
  const rows = (rise: number, run: number, b: number): Rows => [
    title, `(${-run}, ${b - rise}) to (${run}, ${b + rise})`, ...labels,
  ];

  function read(input: Rows) {
    if (input.length !== labels.length + 2 || input[0] !== title || labels.some((label, i) => label !== input[i + 2])) return null;
    const dots = /^\((-?[12]), (-?\d)\) to \((-?[12]), (-?\d)\)$/.exec(input[1]);
    if (!dots) return null;
    const [x, y, u, v] = dots.slice(1).map(Number);
    const [dx, dy] = [u - x, v - y];
    const run = dx / 2, rise = dy / 2;
    const intercept = (u * y - x * v) / dx;
    if (x !== -u || u <= 0 || rise === 0 || !Number.isInteger(rise) || Math.abs(rise) > 3 ||
        (run === 2 && rise % 2 === 0) || !Number.isInteger(intercept) || Math.abs(intercept) > 2) return null;
    const scalar = run === 2 ? `${rise}/2` : String(rise);
    const coefficient = scalar === "1" ? "" : scalar === "-1" ? "-" : scalar;
    const constant = intercept > 0 ? `+${intercept}` : intercept < 0 ? String(intercept) : "";
    const mixedSlope = run === 2 && Math.abs(rise) === 3 ? `${rise < 0 ? "-" : ""}1 1/2` : scalar;
    const values = isEquation ? [`y=${coefficient}x${constant}`] : [mixedSlope, String(intercept)];
    const kind: AnswerPartKind = isEquation ? "line-equation" : "fraction";
    const answer: Answer = { parts: values.map((value, i) => ({ name: `blank-${i + 1}`, kind, value })) };
    return { answer, features: { rise, run, intercept }, widths: { answer: values.join(", ").length },
      steps: [said(`Use the rise and run from (${x}, ${y}) to (${u}, ${v}).`), said(values.join(", "))] };
  }

  const range = (lo: number, hi: number) => Array.from({ length: hi - lo + 1 }, (_, i) => i + lo);
  const ruled = rows(1, 2, -1);
  const expect = read(ruled)!;
  return {
    id, working: "read-printed-line",
    templates: new Map([[GRID_FIELDS_PRACTICE, TEMPLATES.get(GRID_FIELDS_PRACTICE)!]]),
    limits: { rise: rangeLimit(-3, 3), run: rangeLimit(1, 2), intercept: rangeLimit(-2, 2) },
    space: range(1, 2).flatMap(run => range(-3, 3).flatMap(rise =>
      range(-2, 2).map(b => rows(rise, run, b)))).filter(input => read(input) !== null),
    read,
    cases: [{ name: "whole and fractional slopes", limits: full }],
    smallSpaces: [{
      name: "one fractional slope at consecutive intercepts",
      limits: { rise: limits(1), run: limits(2), intercept: limits(-1, 0) },
      questions: [ruled, rows(1, 2, 0)],
    }],
    harder: [{ name: "read a fractional slope", easier: rows(1, 1, 0), harder: ruled }],
    witnesses: [
      { limit: "run", limits: { ...full, run: limits(2) }, inside: ruled, outside: rows(1, 1, -1) },
      { limit: "rise", limits: { ...full, rise: limits(1) }, inside: ruled, outside: rows(3, 2, -1) },
      { limit: "intercept", limits: { ...full, intercept: limits(-1) }, inside: ruled, outside: rows(1, 2, 1) },
    ],
    examples: [{ name: "fractional slope and negative intercept", rows: ruled, answer: expect.answer, steps: expect.steps }],
    refusedRows: [
      { name: "missing grid readback", rows: [title, ...labels] },
      { name: "markers outside the graph range", rows: rows(4, 2, 0) },
      { name: "wrong response label", rows: [title, ruled[1], "Points□"] },
    ],
    refusedLimits: [{ name: "unavailable horizontal line", raw: { ...full, rise: limits(0) }, problem: "no question meets these limits" }],
  };
}
