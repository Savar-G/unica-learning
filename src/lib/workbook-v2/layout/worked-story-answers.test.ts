import { describe, expect, it } from "vitest";
import { evaluateExpression } from "../shapes/rational-expression";
import type { StoryQuestion } from "../shapes/story";
import { STORY_TOPIC_CODES } from "../testing/level-five-repeats";
import { CHILDREN, opened, upTo } from "../testing/worked-story-book";

describe("worked story answers across the repeated topics", () => {
  it.each(STORY_TOPIC_CODES)("ends the working of topic %s with a new and true answer", (code) => {
    for (const child of CHILDREN) {
      const { solution: { equation, result }, answers } = opened(code, {}, child);
      const terms = equation.split(" = "), values = terms.map(term => evaluateExpression(term)!);
      for (const { top, bottom } of values) expect(top * values[0].bottom).toBe(values[0].top * bottom);
      expect(result).toContain(` ${terms.at(-1)} `);
      for (const answer of answers) { const { top, bottom } = evaluateExpression(answer)!; expect(top * values[0].bottom).not.toBe(values[0].top * bottom); }
    }
  });

  const sumOf = ({ solver, slots }: StoryQuestion): string | null => {
    if ("fractionSum" in solver) return solver.fractionSum.join(" + ");
    if (!("op" in solver) || solver.op === "remainder") return null;
    const side = (expr: typeof solver.left) => "slot" in expr ? slots.find(({ name }) => name === expr.slot)!.value : "fraction" in expr ? expr.fraction.join("/") : null;
    return `${side(solver.left)} ${solver.op} ${side(solver.right)}`;
  };

  // The kind of a sum: its operation, and whole numbers, fractions with equal or different bottoms, or both kinds of number.
  const kindOf = (line: string) => {
    const [, left, sign, right] = /^(\S+) ([+×÷]) (\S+)/.exec(line)!, bottoms = [left, right].map(number => number.split("/")[1]);
    return [sign, bottoms.every(bottom => !bottom) ? "whole" : bottoms.some(bottom => !bottom) ? "fraction and whole" : bottoms[0] === bottoms[1] ? "same bottoms" : "other bottoms"].join(" ");
  };
  it.each(STORY_TOPIC_CODES)("works the story of %s with the operation and the kind of numbers of a front question", (code) => {
    for (const bare of code === "5-3" || code === "5-16" ? [false, true] : [false]) for (const child of CHILDREN) {
      const { solution, stories } = opened(code, { codes: upTo(code), bare }, child);
      expect(stories.slice(0, 3).map(sumOf).filter(line => line !== null).map(kindOf)).toContain(kindOf(solution.equation));
    }
  });
});
