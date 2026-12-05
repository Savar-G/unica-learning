import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { QuestionAnswer } from "@/lib/workbook-v2-bank/ladder-reader";
import { markAnswerV2 } from "./marking";
import {
  ARROW_STEP, MAX_BOX_DIGITS, PAD_KEYS, PROGRESS_DOTS, allFilled, applyPadKey, boxHintVisible, doneDots, emptyBoxes, endHeading, moveFocus, pressBox,
  questionsLeftLabel, serverBoxes, type PadKey,
} from "./test-screen";

const NUMBER_KEY: QuestionAnswer = { levelId: "l", topicId: "3-1", form: "number", boxes: ["1"], lowestTerms: false };
const keys = fc.array(fc.constantFrom<PadKey>(...PAD_KEYS), { maxLength: 40 });
const typed = (presses: readonly PadKey[]) => presses.reduce(applyPadKey, "");

describe("the answer pad", () => {
  it("only ever makes a box the server reads as a number once it has a digit", () => {
    fc.assert(fc.property(keys, (presses) => {
      const value = typed(presses);
      expect(value).toMatch(/^-?\d*\.?\d*$/);
      expect(value.replace(/\D/g, "").length).toBeLessThanOrEqual(MAX_BOX_DIGITS);
      const [box] = serverBoxes([value]);
      if (/\d/.test(value)) expect(markAnswerV2([box], NUMBER_KEY)).toMatchObject({ ok: true });
    }));
  });

  it("writes a leading zero before a first decimal point, toggles the minus, and deletes the last character", () => {
    expect(typed([".", "5"])).toBe("0.5");
    expect(typed(["-", ".", "5"])).toBe("-0.5");
    expect(typed(["1", "-", "-"])).toBe("1");
    expect(typed(["1", "2", "del"])).toBe("1");
    expect(serverBoxes(["3.", "-4"])).toEqual(["3", "-4"]);
  });

  it("allows Submit only when every box holds a digit (D5)", () => {
    const fraction = emptyBoxes("fraction");
    expect(allFilled(fraction)).toBe(false);
    const top = pressBox(fraction, "3");
    expect(allFilled(top)).toBe(false);
    expect(allFilled(pressBox(moveFocus(top, 1), "-"))).toBe(false);
    expect(allFilled(pressBox(moveFocus(top, 1), "4"))).toBe(true);
  });

  it("moves to the next box on down or right and the previous on up or left, wrapping (D6)", () => {
    expect(ARROW_STEP).toEqual({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 });
    const boxes = emptyBoxes("quotient_remainder");
    for (const step of [1, -1] as const) expect(moveFocus(moveFocus(boxes, step), step).focus).toBe(0);
  });
});

describe("what the question screen says", () => {
  it.each([
    [0, true],
    [1, true],
    [2, true],
    [3, false],
    [4, false],
  ])("after %i two-box questions, the box hint is visible: %s (D7)", (before, visible) => {
    expect(boxHintVisible(before)).toBe(visible);
  });

  it("says how many questions are left without 'about' (D8)", () => {
    expect(questionsLeftLabel(18)).toBe("18 questions left");
    expect(questionsLeftLabel(1)).toBe("1 question left");
  });

  it("fills the dots in step with the answers, never past the last dot", () => {
    expect(doneDots(0, 40)).toBe(0);
    expect(doneDots(20, 20)).toBe(PROGRESS_DOTS / 2);
    fc.assert(fc.property(fc.nat(500), fc.integer({ min: 1, max: 500 }), (answered, left) => {
      const done = doneDots(answered, left);
      expect(done).toBeGreaterThanOrEqual(0);
      expect(done).toBeLessThanOrEqual(PROGRESS_DOTS);
      expect(doneDots(answered + 1, Math.max(1, left - 1))).toBeGreaterThanOrEqual(done);
    }));
  });

  it("names the child at the end when it can (D9)", () => {
    expect(endHeading("Asha")).toBe("Great job, Asha. You did it!");
    expect(endHeading(null)).toBe("Great job. You did it!");
  });
});
