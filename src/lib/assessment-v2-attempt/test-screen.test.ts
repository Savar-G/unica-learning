import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { QuestionAnswer } from "@/lib/workbook-v2-bank/ladder-reader";
import { MAX_ANSWER_DIGITS } from "@/lib/workbook-v2/bank/test-rows";
import { markAnswerV2 } from "./marking";
import { twoBoxAnsweredOf } from "./replay";
import {
  ARROW_STEP, BOX_NAMES, BOX_RULES, MAX_BOX_DIGITS, PAD_KEYS, PROGRESS_DOTS, answerProblem, answerReady, applyPadKey, arithmeticPrompt, boxHintVisible, doneDots, emptyBoxes,
  PARENT_QUESTION_COUNT, endHeading, goalQuestionText, isQuotientOnlyDivision, isTwoBox, moveFocus, parentEyebrow, pressBox, progressLabel, serverBoxes,
  type NumericAnswerForm as AnswerForm, type Boxes, type PadKey, standaloneMath, symbolicMath,
} from "./test-screen";
import { GOAL_QUESTIONS } from "@/lib/child-goals";

describe("arithmetic question layout", () => {
  it.each([
    ["35÷7=□", "number", { kind: "division-line", dividend: "35", divisor: "7" }],
    ["□R□\n27)351", "quotient_remainder", { kind: "division-bracket", dividend: "351", divisor: "27" }],
    ["□R□\n4)458", "quotient_remainder", { kind: "division-bracket", dividend: "458", divisor: "4" }],
    ["79\n×65", "number", { kind: "multiplication-column", top: "79", bottom: "65" }],
    ["79 × 65 = □", "number", { kind: "multiplication-line", top: "79", bottom: "65" }],
    ["□R□\n9)81", "quotient_remainder", { kind: "division-bracket", dividend: "81", divisor: "9" }],
    ["81 ÷ 9 = □", "number", { kind: "division-line", dividend: "81", divisor: "9" }],
    ["□\n9)81", "number", { kind: "division-bracket", dividend: "81", divisor: "9" }],
    ["458 ÷ 4 = □ R □", "quotient_remainder", { kind: "division-line", dividend: "458", divisor: "4" }],
  ] as const)("recognizes the full prompt %j from its served form", (prompt, form, layout) => {
    expect(arithmeticPrompt(prompt, form)).toEqual(layout);
  });

  it.each([
    ["35÷7=□", "quotient_remainder"], ["□R□\n4)458", "number"], ["79\n×65", "fraction"],
    ["35÷□=5", "number"], ["35÷0=□", "number"], ["35÷7=□ + 1", "number"], ["1.5\n×2", "number"],
    ["81÷9=□\nExplain your work", "number"],
  ] as const)("preserves unmatched or incompatible prompt %j", (prompt, form) => {
    expect(arithmeticPrompt(prompt, form)).toBeNull();
  });

  it("adds a remainder box to exact division and keeps one box for a decimal quotient", () => {
    expect(isQuotientOnlyDivision("8÷2=□", "number")).toBe(true);
    expect(isQuotientOnlyDivision("1÷2=□", "number")).toBe(false);
  });
});

const FORMS = ["number", "fraction", "quotient_remainder", "mixed_number"] as const;
const KEYS: Record<(typeof FORMS)[number], QuestionAnswer> = {
  number: { levelId: "l", topicId: "3-1", form: "number", boxes: ["1"], lowestTerms: false },
  fraction: { levelId: "l", topicId: "3-1", form: "fraction", boxes: ["1", "2"], lowestTerms: false },
  quotient_remainder: { levelId: "l", topicId: "3-1", form: "quotient_remainder", boxes: ["3", "1"], lowestTerms: false },
  mixed_number: { levelId: "l", topicId: "3-1", form: "mixed_number", boxes: ["2", "1", "4"], lowestTerms: true },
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

describe("standalone maths", () => {
  it.each([
    ["Simplify.\n(12x^3y - 6x^2y)/(6x^2y)", "Simplify.", "(12x^3y - 6x^2y)/(6x^2y)", 2],
    ["Solve for x and y.\n3x + 2y = 1\n2x - y = 10", "Solve for x and y.", "3x + 2y = 1\n2x - y = 10", 2],
    ["x^2 = 2x + 15\nWhat is the larger solution?", "What is the larger solution?", "x^2 = 2x + 15", 1],
    ["x^2 + 4x = 7\nWhat is the larger solution? Round to the nearest hundredth.", "What is the larger solution? Round to the nearest hundredth.", "x^2 + 4x = 7", 1],
    ["2 1⁄3 + 1 3⁄4. Write the answer as an improper fraction.", "Write the answer as an improper fraction.", "2 1⁄3 + 1 3⁄4", 2],
    ["5 1⁄2 − 2 3⁄4. Write the answer as an improper fraction.", "Write the answer as an improper fraction.", "5 1⁄2 − 2 3⁄4", 2],
    ["1⁄2 + 2⁄3. Write the answer as an improper fraction.", "Write the answer as an improper fraction.", "1⁄2 + 2⁄3", 2],
  ])("gives %j an instruction to show first and its maths", (prompt, instruction, maths, rows) => {
    expect(standaloneMath(prompt)).toMatchObject({ instruction, maths, rows });
  });

  it.each([
    "Write 32/14 as a mixed number in simplest form. Enter the fraction part.",
    "Rationalize and simplify 12/sqrt(8). Write it as k sqrt(2). What is k?",
    "x − ay is a factor of\nx^2 - xy - 2y^2,\nand a > 0. Find a.",
    "The parabola y = ax^2\nand the line y = x + 2\nmeet at x = 2. Find a.",
    "A rectangular box is\n3 by 4 by 12.\nHow long is the longest diagonal through the box?",
    "Mia has 12 apples. She gives 4 away. How many are left?",
    "3 + 4 = □",
    "12 × 4",
    "Simplify.",
    "",
  ])("leaves %j as it is", (prompt) => {
    expect(standaloneMath(prompt)).toBeNull();
  });
});

describe("the instruction for a typed-expression question", () => {
  it.each([
    // Collecting terms, taking brackets off, single terms and one fraction over another.
    ["5n + 2 + 4n=□", "Simplify.", "5n + 2 + 4n"],
    ["(4k - 3) + (3k + 8)=□", "Simplify.", "(4k - 3) + (3k + 8)"],
    ["6n - (-3n + 4)=□", "Simplify.", "6n - (-3n + 4)"],
    // A minus sign alone only changes the signs, as it does when a bracket is subtracted.
    ["-(6x + 2)=□", "Simplify.", "-(6x + 2)"],
    ["-(2x + 7)=□", "Simplify.", "-(2x + 7)"],
    ["(8k + 6)/2=□", "Simplify.", "(8k + 6)/2"],
    ["(n + 2)/5 - (n - 1)/5=□", "Simplify.", "(n + 2)/5 - (n - 1)/5"],
    ["n/3 − n/7=□", "Simplify.", "n/3 − n/7"],
    ["3 b × 5 d=□", "Simplify.", "3 b × 5 d"],
    ["(− 3 n^2) (− 4 n)=□", "Simplify.", "(− 3 n^2) (− 4 n)"],
    ["(− 3 n^2 k)^3=□", "Simplify.", "(− 3 n^2 k)^3"],
    ["− 3 (2 n^2)^2=□", "Simplify.", "− 3 (2 n^2)^2"],
    // A bracket that holds a sum or a difference is multiplied or raised to a power.
    ["4(3k - 2)=□", "Expand and simplify.", "4(3k - 2)"],
    ["n + 5(n + 1)=□", "Expand and simplify.", "n + 5(n + 1)"],
    ["(n + 4) (n − 1)=□", "Expand and simplify.", "(n + 4) (n − 1)"],
    ["(n + 4) × 3=□", "Expand and simplify.", "(n + 4) × 3"],
    ["(c + d)^2=□", "Expand and simplify.", "(c + d)^2"],
    ["8(n/2 - n/4)=□", "Expand and simplify.", "8(n/2 - n/4)"],
    ["4((3n + 1)/2 - (n - 5)/4)=□", "Expand and simplify.", "4((3n + 1)/2 - (n - 5)/4)"],
    ["5 ((n + 2)^2 − 4 n)=□", "Expand and simplify.", "5 ((n + 2)^2 − 4 n)"],
  ])("%j: %s", (prompt, instruction, maths) => {
    expect(symbolicMath(prompt, "collected_polynomial")).toMatchObject({ instruction, maths });
    expect(symbolicMath(prompt, "complete_factorization")).toMatchObject({ instruction: "Factor completely.", maths });
  });

  it("keeps the instruction a prompt already has, and leaves a sentence alone", () => {
    expect(symbolicMath("Simplify.\n3(n + 1)", "collected_polynomial")).toMatchObject({ instruction: "Simplify.", maths: "3(n + 1)" });
    expect(symbolicMath("At n = 3, n^2 - n=□", "collected_polynomial")).toBeNull();
  });
});

describe("the answer pad (D13)", () => {
  // Keystrokes -> what the box shows -> whether Submit is on -> what the marking stores. The reviewer's rows are ".", "-.",
  // "1.2" in an integer box and the keyboard's infix "1-2".
  it.each<[(typeof FORMS)[number], string[], string[], boolean, string[] | null]>([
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
    ["quotient_remainder", ["7", "-"], ["7", ""], true, ["7", "0"]],
    ["quotient_remainder", ["1.", "2."], ["1", "2"], true, ["1", "2"]],
    ["quotient_remainder", ["7", ""], ["7", ""], true, ["7", "0"]],
    ["quotient_remainder", ["", ""], ["", ""], false, null],
    ["quotient_remainder", ["", "1"], ["", "1"], false, null],
    ["mixed_number", ["2", "1", "4"], ["2", "1", "4"], true, ["2", "1", "4"]],
    ["mixed_number", ["-2", ".2", "8"], ["2", "2", "8"], true, ["2", "2", "8"]],
    ["mixed_number", ["2", "4", "4"], ["2", "4", "4"], false, null],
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
    fc.assert(fc.property(fc.constantFrom(...FORMS), fc.tuple(presses, presses, presses), (form, perBox) => {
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
        if (digits === 0 && (form !== "quotient_remainder" || i === 0)) expect(answerReady(boxes)).toBe(false);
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
    const forms = ["number", "fraction", "number", "number", "quotient_remainder", "number", "fraction", "number", "quotient_remainder", "number"] as const;
    const questions = forms.map((_, i) => ({ id: `q${i}`, prompt: i === 0 ? "9 ÷ 3 = □" : "A question" }));
    const read = {
      ladder: [{ id: "l", name: "3", groups: [{ id: "g", topics: [{ id: "3-1", key: true, tested: true, buildsOn: [], questions }] }] }],
      answers: Object.fromEntries(forms.map((form, i) => [`q${i}`, { ...KEYS[form] }])),
    };
    const rows = forms.map((_, i) => ({ questionId: `q${i}`, levelId: "l", topicId: "3-1" }));
    const counts = rows.map((_, n) => twoBoxAnsweredOf(read, rows.slice(0, n)));
    expect(counts).toEqual([0, 1, 2, 2, 2, 3, 3, 4, 4, 5]);
    // Exact division also consumes one of the three visible box hints.
    expect(forms.flatMap((form, n) => (n === 0 || isTwoBox(form) ? [boxHintVisible(counts[n])] : []))).toEqual([true, true, true, false, false]);
    expect(twoBoxAnsweredOf(read, [{ ...rows[0], questionId: "unknown" }])).toBe(0);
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
    [1, "the region", "For parents · Question 1 of 2"],
    [2, "the main goal", "For parents · Question 2 of 2"],
  ])("numbers step %i (%s) out of every parent question", (n, _step, eyebrow) => {
    expect(parentEyebrow(n)).toBe(eyebrow);
  });

  it("counts the region step and one step per goal question", () => {
    expect(PARENT_QUESTION_COUNT).toBe(1 + GOAL_QUESTIONS.length);
    expect(PARENT_QUESTION_COUNT).toBe(2);
  });

  it("puts the child's first name in a goal question, or \"your child\" when this device has none", () => {
    expect(goalQuestionText(GOAL_QUESTIONS[0].question, "Asha")).toBe("What is your main goal for Asha in math?");
    expect(goalQuestionText(GOAL_QUESTIONS[0].question, " ")).toBe("What is your main goal for your child in math?");
  });
});
