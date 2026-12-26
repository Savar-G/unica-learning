import { describe, expect, it } from "vitest";
import { TUTOR_PROMPT } from "./tutor-prompt";
import { CONVERSATION_PROMPT } from "@/lib/maya-model";
import { givesOther } from "@/lib/maya-live-answer";
import { falseEquationResults, readAnswer } from "./numbers";
import { timesSaid } from "./times-said";

describe("a child who says four sevens", () => {
  it("is read as 4 times 7", () => {
    expect([
      "And four sevens are twenty eight.", "Four sevens is 28", "4 7s are 28", "4 7's make 28", "Six sevens, that's 42.", "It's because seven eights are fifty six", "What is four sevens?", "Twenty-three sixes equals 138", "I did 3 twelves.",
    ].map(timesSaid)).toEqual([
      "And four times seven are twenty eight.", "Four times seven is 28", "4 times 7 are 28", "4 times 7 make 28", "Six times seven, that's 42.", "It's because seven times eight are fifty six", "What is four times seven?", "Twenty-three times six equals 138", "I did 3 times twelve.",
    ]);
  });

  it("leaves places, fractions, counting and clocks alone", () => {
    const same = ["4 tens and 6 ones", "Four tens are 40.", "three sevenths is less", "I counted by sevens.", "Two sixes in 66", "It's 7 o'clock", "There were 3 of them.", "The ones are 16.", "seven and seven is fourteen"];
    expect(same.map(timesSaid)).toEqual(same);
  });

  it("is sure of a right fact and finds a wrong one", () => {
    expect(readAnswer(timesSaid("And four sevens are twenty eight."))).toEqual(readAnswer("And four times seven are twenty eight."));
    expect(readAnswer(timesSaid("Four sevens are twenty eight.")).sure).toBe(true);
    expect(falseEquationResults(timesSaid("Four sevens are twenty seven."))).toEqual([{ type: "number", value: 27 }]);
  });
});

describe("Maya's words for multiplying", () => {
  it("has the rule in typed chat and in the classic voice", () => {
    for (const prompt of [TUTOR_PROMPT, CONVERSATION_PROMPT]) expect(prompt).toContain('Say multiplying as "4 times 7 is 28", never "four sevens are 28"');
  });

  it("keeps a right answer after a fact said the child's way", () => {
    expect(givesOther("Four sevens are twenty eight.", "46 × 7 = ?", 322, { known: new Set([46, 7, 322]), step: false }))
      .toBe(givesOther("Four times seven is twenty eight.", "46 × 7 = ?", 322, { known: new Set([46, 7, 322]), step: false }));
  });
});
