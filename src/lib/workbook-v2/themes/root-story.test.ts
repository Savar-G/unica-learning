import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { readRootStory, solveRootStory } from "./root-story";

describe("exact root stories", () => {
  it("derives the exact rationalized length and marks the finished answer with or without units", () => {
    const story = readRootStory({ exactRoot: { op: "÷", left: { slot: "area" }, right: { squareRoot: { slot: "width" } } } }, ["area", "width"]);
    expect(story).not.toBeNull();
    expect(solveRootStory(story!, { area: 21, width: 7 })).toMatchObject({ ok: true, value: "3sqrt(7)" });
    const key = { name: "answer", kind: "quantity" as const, quantityFormat: "finished-root" as const, value: "3sqrt(7)", unit: "metres" };
    expect(matchAnswer("3√7 metres", key)).toMatchObject({ result: "right" });
    expect(matchAnswer("21/sqrt(7)", key)).toMatchObject({ result: "wrong" });
    expect(matchAnswer("3sqrt(7) kilograms", key)).toBeNull();
  });

  it("rejects unknown slots, floor division and a missing input", () => {
    expect(readRootStory({ exactRoot: { slot: "missing" } }, ["area"])).toBeNull();
    expect(readRootStory({ exactRoot: { op: "quotient", left: { slot: "area" }, right: { number: 2 } } }, ["area"])).toBeNull();
    expect(solveRootStory({ exactRoot: { squareRoot: { slot: "area" } } }, {})).toMatchObject({ ok: false });
  });
});
