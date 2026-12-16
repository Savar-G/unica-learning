import { describe, expect, it } from "vitest";
import type { BookItem } from "../contract";
import { evaluateExpression } from "../shapes/rational-expression";
import { authoredExampleFits } from "./example";
import { exampleBox } from "./variants";
import { workedStory } from "./worked-story";

/** A question of the page with one answer, which is all that a fixed story is compared with. */
const asked = (value: string) => ({ side: "front", face: { kind: "equation", tokens: [] }, answer: { parts: [{ name: "answer", kind: "fraction", value }] } }) as unknown as BookItem;

describe("the two stories that are approved only for a Solution", () => {
  it.each([["5-3", "1 2/5"], ["5-16", "1 3/5"]])("works out %s truly, fits its panel and ends with the answer", (code, answer) => {
    const example = workedStory(code, [], [], [])!;
    const values = example.equation.split(" = ").map(term => evaluateExpression(term)!);
    for (const { top, bottom } of values) expect(top * values[0].bottom).toBe(values[0].top * bottom);
    expect(example.equation.endsWith(` = ${answer}`)).toBe(true);
    expect(example.result).toContain(` ${answer} km.`);
    expect(authoredExampleFits(exampleBox("front", "story"), example)).toBe(true);
  });

  it.each(["1 2/5", "7/5", "1 4/10", "14/10"])("is not shown on a page with the answer %s", (value) => {
    expect(workedStory("5-3", [], [asked(value)], [])).toBeNull();
    expect(workedStory("5-3", [], [asked("2/5")], [])).not.toBeNull();
  });

  it("gives no Solution for a topic without stories", () => {
    expect(workedStory("5-9", [], [], [])).toBeNull();
  });
});
