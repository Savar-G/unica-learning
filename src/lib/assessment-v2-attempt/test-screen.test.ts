import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { QuestionAnswer } from "@/lib/workbook-v2-bank/ladder-reader";
import { MAX_ANSWER_DIGITS } from "@/lib/workbook-v2/bank/test-rows";
import { markAnswerV2 } from "./marking";
import { twoBoxAnsweredOf } from "./replay";
import {
  ARROW_STEP, BOX_NAMES, BOX_RULES, MAX_BOX_DIGITS, PAD_KEYS, PROGRESS_DOTS, answerProblem, answerReady, applyPadKey, boxHintVisible, doneDots, emptyBoxes,
  EMAIL_MAX, PARENT_QUESTION_COUNT, emailAddress, endHeading, goalQuestionText, isTwoBox, moveFocus, parentEyebrow, pressBox, progressLabel, serverBoxes,
  type AnswerForm, type Boxes, type PadKey,
} from "./test-screen";
import { GOAL_QUESTIONS } from "@/lib/child-goals";

const FORMS: readonly AnswerForm[] = ["number", "fraction", "quotient_remainder"];
const KEYS: Record<AnswerForm, QuestionAnswer> = {
  number: { levelId: "l", topicId: "3-1", form: "number", boxes: ["1"], lowestTerms: false },
  fraction: { levelId: "l", topicId: "3-1", form: "fraction", boxes: ["1", "2"], lowestTerms: false },
  quotient_remainder: { levelId: "l", topicId: "3-1", form: "quotient_remainder", boxes: ["3", "1"], lowestTerms: false },
};

/** The boxes after typing each box's keys in turn, moving to the next box between them, as the pad and keyboard do. */
function typeBoxes(form: AnswerForm, perBox: readonly (readonly PadKey[])[]): Boxes {
  let boxes = emptyBoxes(form);
  perBox.forEach((keys, i) => {
    if (i > 0) boxes = moveFocus(boxes, 1);
    for (const key of keys) boxes = pressBox(boxes, key);
  });
  return boxes;
}
const keys = (text: string): PadKey[] => [...text].map((c) => c as PadKey);

describe("the answer pad (D13)", () => {
  // Keystrokes -> what the box shows -> whether Submit is on -> what the marking stores. The reviewer's rows are ".", "-.",
  // "1.2" in an integer box and the keyboard's infix "1-2".
  it.each<[AnswerForm, string[], string[], boolean, string[] | null]>([
    ["number", [""], [""], false, null],
    ["number", ["."], ["."], false, null],
    ["number", ["-"], ["-"], false, null],
    ["number", ["-."], ["-."], false, null],
    ["number", ["1."], ["1."], true, ["1"]],
    ["number", ["1.2"], ["1.2"], true, ["1.2"]],
    ["number", [".5"], [".5"], true, ["0.5"]],
    ["number", ["-.5"], ["-.5"], true, ["-0.5"]],
    ["number", ["1.2.3"], ["1.23"], true, ["1.23"]],
    ["number", ["007"], ["007"], true, ["7"]],
    ["number", ["-0"], ["-0"], true, ["0"]],
    ["number", ["1-2"], ["12"], true, ["12"]],
    ["number", ["--5"], ["5"], true, ["5"]],
    ["number", ["-5-"], ["-5"], true, ["-5"]],
    ["fraction", ["3", ""], ["3", ""], false, null],
    ["fraction", [".", "4"], ["", "4"], false, null],
    ["fraction", ["1.2", "3"], ["12", "3"], true, ["12", "3"]],
    ["fraction", ["-0", "5"], ["-0", "5"], true, ["0", "5"]],
    ["fraction", ["03", "04"], ["03", "04"], true, ["3", "4"]],
    ["fraction", ["3", "0"], ["3", "0"], false, null],
    ["fraction", ["3", "-4"], ["3", "-4"], true, ["3", "-4"]],
    ["fraction", ["-", "-"], ["-", "-"], false, null],
    ["quotient_remainder", ["-3", "1"], ["-3", "1"], true, ["-3", "1"]],
    ["quotient_remainder", ["7", "-1"], ["7", "1"], true, ["7", "1"]],
    ["quotient_remainder", ["7", "-"], ["7", ""], false, null],
    ["quotient_remainder", ["1.", "2."], ["1", "2"], true, ["1", "2"]],
    ["quotient_remainder", ["7", ""], ["7", ""], false, null],
  ])("%s %j shows %j, Submit %s, stores %j", (form, typed, shown, ready, stored) => {
    const boxes = typeBoxes(form, typed.map(keys));
    expect(boxes.values).toEqual(shown);
    expect(answerReady(boxes)).toBe(ready);
    const marked = markAnswerV2(serverBoxes(boxes.values), KEYS[form]);
    expect(marked.ok ? marked.normalized : null).toEqual(stored);
  });

  it("says why a bottom number of 0 cannot be submitted, in the marking's words", () => {
    expect(answerProblem(typeBoxes("fraction", [["3"], ["0"]]))).toBe("The bottom number cannot be 0.");
    expect(answerProblem(typeBoxes("fraction", [["3"], []]))).toBeNull();
    expect(answerProblem(typeBoxes("fraction", [["3"], ["4"]]))).toBeNull();
  });

  it("lets Submit on exactly when the marking accepts the boxes, keeps only typed characters, and never adds a digit", () => {
    const presses = fc.array(fc.constantFrom<PadKey>(...PAD_KEYS), { maxLength: 14 });
    fc.assert(fc.property(fc.constantFrom(...FORMS), fc.tuple(presses, presses), (form, perBox) => {
      const typed = perBox.slice(0, BOX_NAMES[form].length);
      const boxes = typeBoxes(form, typed);
      expect(answerReady(boxes)).toBe(markAnswerV2(serverBoxes(boxes.values), KEYS[form]).ok);
      boxes.values.forEach((value, i) => {
        const rule = BOX_RULES[form][i];
        expect(value).toMatch(/^-?\d*\.?\d*$/);
        if (!rule.decimal) expect(value).not.toContain(".");
        if (!rule.minus) expect(value).not.toContain("-");
        const digits = value.replace(/\D/g, "").length;
        expect(digits).toBeLessThanOrEqual(Math.min(MAX_BOX_DIGITS, typed[i].filter((k) => /\d/.test(k)).length));
        if (digits === 0) expect(answerReady(boxes)).toBe(false);
      });
    }));
  });

  it("takes every digit of an answer the bank can freeze, and no more", () => {
    expect(MAX_BOX_DIGITS).toBe(MAX_ANSWER_DIGITS);
    const longest = "9".repeat(MAX_ANSWER_DIGITS);
    const typed = [...longest, "1"].reduce((value, key) => applyPadKey(value, key as PadKey), "");
    expect(typed).toBe(longest);
  });

  it("deletes the last character", () => {
    expect(applyPadKey("12", "del")).toBe("1");
    expect(applyPadKey("", "del")).toBe("");
  });

  it("moves to the next box on down or right and the previous on up or left, wrapping (D6)", () => {
    expect(ARROW_STEP).toEqual({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 });
    const boxes = emptyBoxes("quotient_remainder");
    for (const step of [1, -1] as const) expect(moveFocus(moveFocus(boxes, step), step).focus).toBe(0);
  });
});

describe("what the question screen says", () => {
  it.each([
    [1, true],
    [2, true],
    [3, true],
    [4, false],
    [5, false],
  ])("on the attempt's two-box question number %i, the box hint is visible: %s (D7)", (ordinal, visible) => {
    expect(boxHintVisible(ordinal - 1)).toBe(visible);
  });

  it("counts the attempt's answered two-box questions from the stored answers and the pinned forms, with one-box questions between (D7)", () => {
    const forms: AnswerForm[] = ["number", "fraction", "number", "number", "quotient_remainder", "number", "fraction", "number", "quotient_remainder", "number"];
    const read = { answers: Object.fromEntries(forms.map((form, i) => [`q${i}`, { ...KEYS[form] }])) };
    const rows = forms.map((_, i) => ({ questionId: `q${i}` }));
    const counts = rows.map((_, n) => twoBoxAnsweredOf(read, rows.slice(0, n)));
    expect(counts).toEqual([0, 0, 1, 1, 1, 2, 2, 3, 3, 4]);
    // The hint on each two-box question, by its ordinal 1..4 in the attempt: shown on the first three only.
    expect(forms.flatMap((form, n) => (isTwoBox(form) ? [boxHintVisible(counts[n])] : []))).toEqual([true, true, true, false]);
    expect(twoBoxAnsweredOf(read, [{ questionId: "unknown" }])).toBe(0);
  });

  it("names the question on screen, never how many are left (D8)", () => {
    expect(progressLabel(0)).toBe("Question 1");
    expect(progressLabel(11)).toBe("Question 12");
    expect(progressLabel(36)).toBe("Question 37");
  });

  it("fills one dot per answered question and never the whole row before the End screen (D8)", () => {
    expect([0, 1, 5, 11, 12, 40].map(doneDots)).toEqual([0, 1, 5, 11, 11, 11]);
    fc.assert(fc.property(fc.nat(500), (answered) => {
      expect(doneDots(answered)).toBeLessThan(PROGRESS_DOTS);
      expect(doneDots(answered + 1)).toBeGreaterThanOrEqual(doneDots(answered));
    }));
  });

  it("names the child at the end when it can (D9)", () => {
    expect(endHeading("Asha")).toBe("Great job, Asha. You did it!");
    expect(endHeading(null)).toBe("Great job. You did it!");
  });
});

describe("the parent's steps after the test (UNI-345)", () => {
  // P5: the region is question 1, so every goal question's count includes it.
  it.each([
    [1, "the region", "For parents · Question 1 of 4"],
    [2, "the main goal", "For parents · Question 2 of 4"],
    [3, "the feeling about math", "For parents · Question 3 of 4"],
    [4, "the math help now", "For parents · Question 4 of 4"],
  ])("numbers step %i (%s) out of every parent question", (n, _step, eyebrow) => {
    expect(parentEyebrow(n)).toBe(eyebrow);
  });

  it("counts the region step and one step per goal question", () => {
    expect(PARENT_QUESTION_COUNT).toBe(1 + GOAL_QUESTIONS.length);
    expect(PARENT_QUESTION_COUNT).toBe(4);
  });

  it.each([
    ["parent@example.com", "parent@example.com"],
    ["  parent@example.com ", "parent@example.com"],
    ["parent@example", null],
    ["pa rent@example.com", null],
    ["parent@exa\0mple.com", null],
    [`${"a".repeat(EMAIL_MAX)}@example.com`, null],
    ["", null],
    [42, null],
  ])("reads %j as the address %j", (value, address) => {
    expect(emailAddress(value)).toBe(address);
  });

  it("puts the child's first name in a goal question, or \"your child\" when this device has none", () => {
    expect(goalQuestionText(GOAL_QUESTIONS[0].question, "Asha")).toBe("What is your main goal for Asha in math?");
    expect(goalQuestionText(GOAL_QUESTIONS[1].question, " ")).toBe("How does your child feel about math right now?");
    expect(goalQuestionText(GOAL_QUESTIONS[2].question, null)).toBe("What math help does your child get now, other than school?");
  });
});
