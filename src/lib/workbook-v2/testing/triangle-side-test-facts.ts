import type { Answer } from "../contract";
import { TEMPLATES } from "../layout/templates";
import { expressionIn, line, said } from "./fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "./shape-registration";

const range = (min: number, max = min) => ({ min, max });
export function triangleSideTestFacts(test: boolean): ShapeRegistration {
  const modes = test ? ["right", "not-right"] : ["height"];
  const limits = test ? { mode: "any", size: range(1, 8) } : { size: range(1, 8) };
  const template = test ? "full-width-math-6" : "labelled-geometry-1x3-short-answer";
  const entries = modes.flatMap(mode => Array.from({ length: 8 }, (_, i) => {
    const size = i + 1, a = 3 * size, b = 4 * size, c = (mode === "right" ? 5 : 6) * size;
    const printed = test ? `Right triangle: ${a}, ${b}, ${c}?` : `Equal sides ${13 * size}, base ${10 * size}; h`;
    const value = test ? (a * a + b * b === c * c ? "yes" : "no") : String(Math.sqrt((13 * size) ** 2 - (5 * size) ** 2));
    const answer: Answer = { parts: [{ name: "answer", kind: test ? "yes-no" : "whole-number", value }] };
    const work = test ? `The leg squares sum to ${a * a + b * b}. The longest side squared is ${c * c}.` :
      `Half the base is ${5 * size}. Subtract its square from the square of an equal side.`;
    return { shown: line(printed), answer, features: test ? { mode, size } : { size }, widths: { prompt: printed.length }, steps: [said(work), said(value)] };
  }));
  const example = entries[0];
  return {
    id: test ? "geometry.right-triangle-test" : "geometry.isosceles-height", working: "parabola-rule",
    templates: new Map([[template, TEMPLATES.get(template)!]]),
    limits: { ...(test ? { mode: choiceLimit(modes, "any") } : {}), size: rangeLimit(1, 8) },
    space: entries.map(entry => entry.shown),
    read: input => entries.find(entry => expressionIn(input) === expressionIn(entry.shown)) ?? null,
    cases: [{ name: "small and scaled triangles", limits }],
    smallSpaces: [{ name: "two sizes", limits: { ...(test ? { mode: modes[0] } : {}), size: range(1, 2) }, questions: [example.shown, entries[1].shown] }],
    witnesses: [
      { limit: "size", limits: { ...limits, size: range(1) }, inside: example.shown, outside: entries[1].shown },
      ...(test ? [{ limit: "mode", limits: { ...limits, mode: "right" }, inside: example.shown, outside: entries[8].shown }] : []),
    ],
    harder: [{ name: "larger lengths", easier: example.shown, harder: entries[1].shown }],
    examples: [{ name: "work from the lengths shown", rows: example.shown, answer: example.answer, steps: example.steps }],
    refusedRows: [{ name: "malformed side data", rows: line("Triangle with no side lengths") }],
    refusedLimits: [{ name: "size larger than the scale", raw: { ...limits, size: range(9) }, problem: "size must be from 1 to 8" }],
  };
}
