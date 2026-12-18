import { describe, expect, it } from "vitest";
import { levelCertainty, storedLevelCertainty, strandCertainty } from "@/lib/assessment";
import { allRight, takeTest } from "./scripted-child";

describe("strand certainty: one answer more right or wrong would not change the status", () => {
  it.each([
    [6, 6, "clear"],
    [5, 6, "early-sign"],
    [3, 6, "early-sign"],
    [4, 6, "clear"],
    [0, 6, "clear"],
    [2, 6, "clear"],
    [8, 10, "early-sign"],
    [9, 10, "clear"],
    [1, 1, "early-sign"],
  ] as const)("%i of %i is %s", (correct, total, certainty) => {
    expect(strandCertainty(correct, total)).toBe(certainty);
  });
});

describe("working level certainty: one answer more right or wrong at any level would not change it", () => {
  it("is clear when every level is far from the 70% bar", () => {
    expect(levelCertainty([{ level: 4, correct: 18, total: 18 }, { level: 5, correct: 2, total: 18 }])).toBe("clear");
  });

  it("is an early sign when one more wrong answer drops the working level", () => {
    expect(levelCertainty([{ level: 4, correct: 10, total: 10 }, { level: 5, correct: 7, total: 10 }])).toBe("early-sign");
  });

  it("is an early sign when one more right answer lifts the working level", () => {
    expect(levelCertainty([{ level: 4, correct: 10, total: 10 }, { level: 5, correct: 6, total: 9 }])).toBe("early-sign");
  });
});

describe("an estimated working level is never clear (#242)", () => {
  it("is an early sign when no level reaches the 70% bar, however far below it each level is", () => {
    expect(levelCertainty([{ level: 4, correct: 2, total: 18 }, { level: 5, correct: 1, total: 18 }])).toBe("early-sign");
  });

  it("a stored estimate that was labelled clear reads as an early sign; other stored labels read as they are", () => {
    expect(storedLevelCertainty({ confidence: "low", certainty: "clear" })).toBe("early-sign");
    expect(storedLevelCertainty({ confidence: "normal", certainty: "clear" })).toBe("clear");
    expect(storedLevelCertainty({ confidence: "normal", certainty: "early-sign" })).toBe("early-sign");
    expect(storedLevelCertainty({ confidence: "low" })).toBeUndefined();
  });

  it("a child with every answer wrong gets an estimate, labelled an early sign", () => {
    const { placement } = takeTest({ grade: 5, province: "BC" }, 1, () => false);
    expect(placement.confidence).toBe("low");
    expect(placement.levelCertainty).toBe("early-sign");
  });
});

describe("a finished test labels each area and the working level", () => {
  it("a child with every question right is clear in every area and at the working level", () => {
    const { placement } = takeTest({ grade: 4, province: "BC" }, 1, allRight);
    expect(placement.strands.every((s) => s.certainty === "clear")).toBe(true);
    expect(placement.levelCertainty).toBe("clear");
  });

  it("an area with one wrong answer among its few questions is Secure, but an early sign", () => {
    const { asked, placement } = takeTest({ grade: 4, province: "BC" }, 1, (_, i) => i !== 0);
    expect(placement.route).toBe("up");
    const missed = placement.strands.find((s) => s.correct === s.total - 1)!;
    expect(missed.total).toBe(6);
    expect(missed.status).toBe("secure");
    expect(missed.certainty).toBe("early-sign");
    expect(asked).toHaveLength(42);
  });
});
