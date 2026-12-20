import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { deriveComposedStory, readComposedStory } from "./composed-story";

describe("composed workbook stories", () => {
  it("solves two exact expressions from the bound quantities and marks them in order", () => {
    const story = readComposedStory({ composed: { type: "pair", formulas: ["($total - 8)/2", "($total + 8)/2"] } }, ["total"]);
    expect(story).not.toBeNull();
    expect(deriveComposedStory(story!, { total: 22 })?.value).toBe("(7, 15)");
    const key = { name: "answer", kind: "quantity" as const, quantityFormat: "ordered-coordinates" as const, value: "(7, 15)", unit: "hours" };
    expect(matchAnswer("7, 15 hours", key)?.result).toBe("right");
    expect(matchAnswer("15, 7", key)?.result).toBe("wrong");
  });

  it("compares the calculated amounts and accepts a statement with the unit", () => {
    const story = readComposedStory({ composed: { type: "higher",
      labels: ["Higher", "Lower"], formulas: ["$later", "$earlier"] } }, ["later", "earlier"]);
    expect(deriveComposedStory(story!, { later: 21, earlier: 13 })?.value).toBe("Higher 8");
    const key = { name: "answer", kind: "quantity" as const, quantityFormat: "compared-quantity" as const, value: "Higher 8", unit: "centimetres" };
    expect(matchAnswer("8 centimetres higher", key)?.result).toBe("right");
    expect(matchAnswer("Lower 8", key)?.result).toBe("wrong");
  });

  it("expands and collects a polynomial area using its printed parameters", () => {
    const story = readComposedStory({ composed: { type: "area", variable: "u",
      terms: [{ sign: 1, left: [1, "$long"], right: [1, "$short"] }] } }, ["long", "short"]);
    expect(deriveComposedStory(story!, { long: 7, short: 2 })?.value).toBe("u^2+9u+14");
  });

  it("keeps reduction exact and rejects unknown operands", () => {
    const story = readComposedStory({ composed: { type: "root", formulas: ["sqrt{$rise^2 + $run^2}"] } }, ["rise", "run"]);
    expect(deriveComposedStory(story!, { rise: 2, run: 4 })?.value).toBe("2sqrt(5)");
    expect(readComposedStory({ composed: { type: "whole", formulas: ["$undeclared + 1"] } }, ["rise"])).toBeNull();
    expect(deriveComposedStory(story!, { rise: 4 })).toBeNull();
  });
});
