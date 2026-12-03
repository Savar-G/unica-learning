import { describe, expect, it } from "vitest";
import { comesBefore, isLevelName, ladderPosition, levelLabel, levelNumber, topicCodeParts } from "./level-names";

describe("level names", () => {
  it.each([
    ["1", 1], ["7", 7], ["12", 12], ["Calc 1", 13], ["Calc 2", 14], ["99", 99],
  ])("puts level %s at ladder place %i", (name, place) => {
    expect(isLevelName(name)).toBe(true);
    expect(ladderPosition(name)).toBe(place);
  });

  it.each(["0", "01", "100", "Calc 3", "calc 1", "Calc1", "Calc-1", "Calc 1 ", "", "U1", "1.5"])("refuses %j as a level name", (name) => {
    expect(isLevelName(name)).toBe(false);
    expect(ladderPosition(name)).toBeNull();
  });

  it("gives the number of a numbered level only", () => {
    expect([levelNumber("1"), levelNumber("12"), levelNumber("Calc 1"), levelNumber("Calc 2"), levelNumber("x")]).toEqual([1, 12, null, null, null]);
  });

  it("labels a numbered level by its number and Calc by its name", () => {
    expect([levelLabel("7"), levelLabel("Calc 1"), levelLabel("Calc 2")]).toEqual(["Level 7", "Calc 1", "Calc 2"]);
  });

  it.each([
    ["12-20", { levelName: "12", topic: 20 }],
    ["Calc 1-20", { levelName: "Calc 1", topic: 20 }],
    ["Calc 2-1", { levelName: "Calc 2", topic: 1 }],
  ])("reads the topic code %s", (code, parts) => {
    expect(topicCodeParts(code)).toEqual(parts);
  });

  it.each([
    ["12-20", "Calc 1", 1, true], ["Calc 1-20", "Calc 2", 1, true], ["11-3", "Calc 2", 5, true], ["Calc 1-4", "Calc 1", 5, true],
    ["Calc 1-1", "12", 20, false], ["Calc 2-1", "Calc 1", 20, false], ["Calc 1-5", "Calc 1", 5, false], ["13-1", "Calc 1", 2, false],
  ] as const)("orders %s against topic %s-%i: before is %s", (code, levelName, topic, before) => {
    expect(comesBefore(topicCodeParts(code)!, levelName, topic)).toBe(before);
  });

  it.each(["Calc 3-1", "12-0", "12-100", "Calc 1-", "Calc-1-2", "12", 7])("refuses the topic code %j", (code) => {
    expect(topicCodeParts(code)).toBeNull();
  });
});
