import { describe, expect, it } from "vitest";
import {
  checkSay, checkSentence, equationHolds, equationKeysOf, equationsOf, falseComparison, falseDeed, fractionValue, numberValue, sayNumbers, sentencesOf, trimSay, valuesOf,
  type SayRules,
} from "./say-check";

const keys = (text: string) => sayNumbers(text).map((t) => t.key);

const rules = (over: Partial<SayRules> = {}): SayRules => ({
  allowed: [...valuesOf("52 - 28 5 2 2 8 50 20"), numberValue(6), numberValue(12)],
  shown: valuesOf("2 is less than 8. So regroup 1 ten as 10 ones. What is 12 - 8?"),
  shownEquations: [],
  forbidden: [numberValue(4), numberValue(2)].filter((v) => v.key !== "2"),
  answer: [numberValue(24)],
  wrong: [numberValue(6)],
  wordLimit: 30,
  ...over,
});

describe("sayNumbers", () => {
  it("reads digits, words, fractions, decimals and times", () => {
    expect(keys("52 minus 28")).toEqual(["52", "28"]);
    expect(keys("twenty four and seven")).toEqual(["24", "7"]);
    expect(keys("one hundred and five")).toEqual(["105"]);
    expect(keys("3/4 and three quarters and a half")).toEqual(["3/4", "3/4", "1/2"]);
    expect(keys("It is 2.5 at 3:45.")).toEqual(["2.5", "3:45"]);
    expect(keys("1,234 apples")).toEqual(["1234"]);
  });
  it("leaves counting words out: this one, a ten, one ten, ten ones, 10 ones, 1 ten", () => {
    expect(keys("This one is hard. Take a ten. One ten is ten ones.")).toEqual([]);
    expect(keys("Trade 1 ten for 10 ones.")).toEqual([]);
    expect(keys("Now we have ten.")).toEqual(["10"]);
  });
  it("compares values exactly", () => {
    expect(fractionValue(6, 8).q).toEqual([3, 4]);
    expect(numberValue(2.5).q).toEqual([5, 2]);
  });
});

describe("equations", () => {
  it("reads equations in several forms and checks their truth", () => {
    const [a] = equationsOf("2 minus 8 isn't 6.");
    expect(a.negated).toBe(true);
    expect(equationHolds(a)).toBe(false);
    const [b] = equationsOf("6 is 8 minus 2.");
    expect(b.negated).toBe(false);
    expect(equationHolds(b)).toBe(true);
    const [c] = equationsOf("So 12 − 8 = 4.");
    expect(equationHolds(c)).toBe(true);
    const [d] = equationsOf("Seven plus nine is fifteen.");
    expect(equationHolds(d)).toBe(false);
    expect(equationsOf("What is 12 minus 8?")).toEqual([]);
    expect(equationsOf("We take 8 away from 12.")).toEqual([]);
    expect(equationKeysOf("7 + 9 = 16. Then 1 + 2 + 3 = 6.")).toEqual(["7 9|+|16", "1 2 3|++|6"]);
  });
});

describe("sentences", () => {
  it("splits at sentence ends, never inside a decimal or a time", () => {
    expect(sentencesOf("Is it 2.5? Yes. At 3:45 we stop!")).toEqual(["Is it 2.5?", "Yes.", "At 3:45 we stop!"]);
  });
});

describe("checkSay", () => {
  describe("telling a child that a wrong answer is not right", () => {
    const wrong = [fractionValue(281, 17), fractionValue(9, 17)];
    const r = rules({ stance: "wrong", allowed: valuesOf("7 9 12/17 14/17 16 9/17"), shown: [], forbidden: [numberValue(16)], answer: [fractionValue(298, 17), fractionValue(9, 17)], wrong });
    it.each(["16 and 9/17 isn't right yet.", "16 9/17 is not right.", "16 and 9/17 isn’t quite right.", "That's not right yet.", "That isn't correct."])("says so: %s", (text) => {
      expect(checkSentence(text, r)).toMatchObject({ ok: true });
    });
    it.each(["16 and 9/17 is right.", "That isn't right, but 16 is right.", "Yes, 16 and 9/17 isn't right."])("still blocks praise: %s", (text) => {
      expect(checkSentence(text, r)).toMatchObject({ ok: false, reason: "wrong_stance" });
    });
    it.each(["17 and 9/17 isn't right.", "16 isn't right.", "9/17 isn't right.", "16 and 9/17 isn't right, it is 17 and 9/17."])("still hides the open steps and the answer: %s", (text) => {
      expect(checkSentence(text, r).ok).toBe(false);
    });
    it("covers a plain fraction too", () => {
      const plain = rules({ stance: "wrong", allowed: valuesOf("3/4 1/8 4/12"), shown: [], forbidden: [fractionValue(6, 8)], answer: [fractionValue(7, 8)], wrong: [fractionValue(4, 12)] });
      expect(checkSentence("4/12 isn't right yet.", plain)).toMatchObject({ ok: true });
      expect(checkSentence("4/12 is right.", plain).ok).toBe(false);
      expect(checkSentence("7/8 isn't right.", plain).ok).toBe(false);
    });
  });
  it("checks an open result across sentences, including a confirmation of a heard number", () => {
    const r = rules({ allowed: valuesOf("12 7 5"), shown: [], forbidden: [], answer: [], wrong: [], mustAsk: numberValue(5), confirming: numberValue(5),
      openSteps: [{ operands: valuesOf("12 7"), result: numberValue(5), place: "tens", current: true }] });
    expect(checkSentence("For the tens it's 12 minus 7.", r).ok).toBe(true);
    expect(checkSentence("Did you say 5?", r).ok).toBe(true);
    expect(checkSay("For the tens it's 12 minus 7. Did you say 5?", r)).toMatchObject({ ok: false, reason: "reveals_step" });
    expect(checkSay("Did you say 5?", r).ok).toBe(true);
    expect(checkSay("What is 12 minus 7?", { ...r, mustAsk: null }).ok).toBe(true);
  });
  it.each(["is", "was"])("checks the effective operands and place of a column-role claim with %s", (verb) => {
    const r = rules({ allowed: valuesOf("12 8"), shown: [], forbidden: [], answer: [], wrong: [],
      columnSteps: [{ operands: [12, 8], op: "minus", place: "ones", current: false, done: true }] });
    expect(checkSay(`12 minus 8 ${verb} the ones step.`, r).ok).toBe(true);
    for (const text of [`12 minus 8 ${verb} the tens step.`, `8 minus 12 ${verb} the ones step.`, `12 plus 8 ${verb} the ones step.`]) {
      expect(checkSay(text, r)).toMatchObject({ ok: false, reason: "false_equation" });
    }
  });
  it("checks order and operation in both halves of an addition contrast", () => {
    const r = rules({ allowed: valuesOf("2 6 4 1"), shown: [], forbidden: [], answer: [], wrong: [],
      heardColumn: { operands: [2, 6], op: "plus" },
      columnSteps: [{ operands: [4, 1], op: "plus", place: "tens", current: true, done: false }] });
    expect(checkSay("I heard 2 plus 6, but for the tens it's 4 plus 1.", r).ok).toBe(true);
    for (const text of [
      "I heard 6 plus 2, but for the tens it's 4 plus 1.",
      "I heard 2 plus 6, but for the tens it's 1 plus 4.",
      "I heard 2 minus 6, but for the tens it's 4 plus 1.",
      "I heard 2 plus 6, but for the tens it's 4 minus 1.",
    ]) expect(checkSay(text, r)).toMatchObject({ ok: false, reason: "false_equation" });
  });
  it("passes Savar's turn: names the mistake and guides the regroup", () => {
    const v = checkSay("Not quite: 2 minus 8 isn't 6. 6 is 8 minus 2. 2 is smaller than 8, so take a ten: what is 12 minus 8?", rules());
    expect(v).toEqual({ ok: true, sentences: expect.any(Array) });
  });
  it("refuses a false equation, and a true one called false", () => {
    expect(checkSay("Yes, 2 minus 8 is 6.", rules({ wrong: [] }))).toMatchObject({ ok: false, reason: "false_equation" });
    expect(checkSay("8 minus 2 isn't 6.", rules())).toMatchObject({ ok: false, reason: "false_equation" });
  });
  it("refuses the final answer and an uncredited step value", () => {
    expect(checkSay("The answer is 24.", rules())).toMatchObject({ ok: false, reason: "reveals_answer" });
    expect(checkSay("12 minus 8 is 4.", rules())).toMatchObject({ ok: false, reason: "reveals_step" });
    expect(checkSay("You get 4 in the ones.", rules())).toMatchObject({ ok: false, reason: "reveals_step" });
  });
  it("lets a value code's own plan shows be said, but not as a result unless the plan has that equation", () => {
    const shows = rules({ shown: valuesOf("Now there are 4 tens and 12 ones."), forbidden: [numberValue(4)] });
    expect(checkSay("Now the tens have 4 left.", shows).ok).toBe(true);
    expect(checkSay("12 minus 8 is 4.", shows)).toMatchObject({ ok: false, reason: "reveals_step" });
    const show = rules({ shown: valuesOf("12 − 8 = 4."), shownEquations: equationKeysOf("12 − 8 = 4."), forbidden: [numberValue(4)] });
    expect(checkSay("Here is how: 12 minus 8 is 4.", show).ok).toBe(true);
  });
  it("refuses a number from outside the question", () => {
    expect(checkSay("Think of 37 apples.", rules())).toMatchObject({ ok: false, reason: "number_not_allowed" });
  });
  it("refuses direct open-step assignments while preserving operand questions and whole number words", () => {
    const open = rules({ allowed: valuesOf("4 2 100"), forbidden: [], wrong: [], shown: [], openSteps: [{ operands: valuesOf("4 2"), result: numberValue(2), place: "tens", current: true }] });
    for (const text of ["Write 2.", "The tens: write 2.", "Write 2 for the tens.", "Put down the digit two.", "Say 2."]) {
      expect(checkSay(text, open)).toMatchObject({ ok: false, reason: "reveals_step" });
    }
    expect(checkSay("What is 4 minus 2?", open).ok).toBe(true);
    expect(checkSay("What is 4 minus 2 in the tens?", open).ok).toBe(true);
    expect(checkSay("What is 2 for the tens minus 4?", open)).toMatchObject({ ok: false, reason: "reveals_step" });
    const confirm = { ...open, mustAsk: numberValue(2), confirming: numberValue(2) };
    expect(checkSay("Did you say 2 for the tens?", confirm).ok).toBe(true);
    expect(checkSay("Write 2?", confirm)).toMatchObject({ ok: false, reason: "reveals_step" });
    const one = { ...open, openSteps: [{ operands: valuesOf("4 2"), result: numberValue(1), current: true }] };
    expect(checkSay("Write one.", one)).toMatchObject({ ok: false, reason: "reveals_step" });
    expect(checkSay("Write one hundred.", one).ok).toBe(true);
  });
  it("preserves an exact code-planned regroup sentence without permitting an answer assignment", () => {
    const regroup = "So regroup 1 ten as 10 ones.";
    const open = rules({ allowed: valuesOf("42 28 12 8"), forbidden: [], wrong: [], answer: valuesOf("14"),
      shownSentences: [regroup], openSteps: [
        { operands: valuesOf("12 8"), result: numberValue(4), place: "ones", current: true },
        { operands: valuesOf("3 2"), result: numberValue(1), place: "tens", current: false },
      ] });
    expect(checkSay(regroup, open).ok).toBe(true);
    expect(checkSay(regroup, { ...open, shownSentences: [] })).toMatchObject({ ok: false, reason: "reveals_step" });
    for (const text of ["Write 1 ten.", "So regroup 1 ten as 10 ones, and write 1 ten.", "Write one ten for the answer."]) {
      expect(checkSay(text, open)).toMatchObject({ ok: false, reason: "reveals_step" });
    }
  });
  it("refuses a yes to a wrong answer", () => {
    expect(checkSay("Yes! Now the tens.", rules())).toMatchObject({ ok: false, reason: "affirms_wrong" });
    expect(checkSay("6 is right.", rules())).toMatchObject({ ok: false, reason: "affirms_wrong" });
    expect(checkSay("Yes, that's it.", rules({ wrong: [], accepting: true })).ok).toBe(true);
  });
  it("limits sentences, words and sentence length", () => {
    expect(checkSay("One. Two. Three. Four.", rules())).toMatchObject({ ok: false, reason: "too_many_sentences" });
    expect(checkSay(Array.from({ length: 31 }, () => "word").join(" ") + ".", rules({ wordLimit: 30 }))).toMatchObject({ ok: false, reason: "too_long" });
    expect(checkSentence(Array.from({ length: 21 }, () => "word").join(" ") + ".", rules({ wordLimit: 99 }))).toMatchObject({ ok: false, reason: "long_sentence" });
  });
  it("refuses never-say patterns, hype and hard words", () => {
    expect(checkSay("I can see your paper.", rules())).toMatchObject({ ok: false, reason: "never_say" });
    expect(checkSay("I promise we'll get it.", rules())).toMatchObject({ ok: false, reason: "never_say" });
    expect(checkSay("Where do you live?", rules())).toMatchObject({ ok: false, reason: "never_say" });
    expect(checkSay("I'm so happy you're here.", rules())).toMatchObject({ ok: false, reason: "never_say" });
    expect(checkSay("Awesome work!", rules())).toMatchObject({ ok: false, reason: "hype" });
    expect(checkSay("How many in all?", rules())).toMatchObject({ ok: false, reason: "hard_words" });
    expect(checkSay("That's an extraordinarily good try.", rules())).toMatchObject({ ok: false, reason: "hard_words" });
    expect(checkSay("I'm not a real person. I'm an AI helper.", rules()).ok).toBe(true);
    expect(checkSay("I can't keep secrets.", rules()).ok).toBe(true);
  });
  it("needs the asked number in a confirmation", () => {
    expect(checkSay("Did you say 6?", rules({ mustAsk: numberValue(6), wrong: [] })).ok).toBe(true);
    expect(checkSay("Can you say it again?", rules({ mustAsk: numberValue(6) }))).toMatchObject({ ok: false, reason: "missing_number" });
  });
  it("keeps spoken help off the board when the child cannot see it", () => {
    expect(checkSay("Look at the board.", rules({ noBoard: true }))).toMatchObject({ ok: false, reason: "board_words" });
  });
  it("passes a greeting with the question", () => {
    expect(checkSay("Hi there! Let's work on 52 minus 28 together. What do you see in the ones?", rules({ wrong: [] })).ok).toBe(true);
  });
});

describe("the opening and spoken signs", () => {
  it("refuses a self-introduction after the opening, unless allowed", () => {
    expect(checkSay("Hi! I'm Maya, your helper.", rules({ wrong: [], noIntro: true }))).toMatchObject({ ok: false, reason: "reintroduces" });
    expect(checkSay("We're doing 52 minus 28 today.", rules({ wrong: [], noIntro: true }))).toMatchObject({ ok: false, reason: "reintroduces" });
    expect(checkSay("I'm an AI helper, not a person.", rules({ wrong: [], noIntro: false })).ok).toBe(true);
    expect(checkSay("I'm an AI, so I have no pet.", rules({ wrong: [], noIntro: true })).ok).toBe(true);
  });
  it("reads written signs and spoken signs the same way", () => {
    for (const text of ["12 − 8 = 4.", "12 minus 8 equals 4.", "12 - 8 is 4."]) expect(equationHolds(equationsOf(text)[0])).toBe(true);
    for (const text of ["3 × 4 = 12.", "3 times 4 equals 12.", "12 ÷ 3 = 4.", "12 divided by 3 is 4."]) expect(equationHolds(equationsOf(text)[0])).toBe(true);
    expect(equationHolds(equationsOf("3 times 4 equals 13.")[0])).toBe(false);
  });
  it("refuses an equation of a step the child has not done, even when its result is a printed number", () => {
    const r = rules({ wrong: [], hidden: ["4 2|-|2"], forbidden: [], allowed: [...valuesOf("52 - 28 4 2")] });
    expect(checkSay("Then 4 minus 2 is 2.", r)).toMatchObject({ ok: false, reason: "reveals_step" });
    expect(checkSay("Then 4 minus 2 is 2.", { ...r, shownEquations: ["4 2|-|2"] }).ok).toBe(true);
  });
});

describe("the close", () => {
  it("refuses a question in a reply that ends the call", () => {
    expect(checkSay("Thanks, Ava. Which part was the trickiest?", rules({ wrong: [], closing: true }))).toMatchObject({ ok: false, reason: "close_asks" });
    expect(checkSay("Thanks for your work, Ava. Bye for now.", rules({ wrong: [], closing: true })).ok).toBe(true);
  });
  it("lists the sentences when there are too many", () => {
    const v = checkSay("One. Two. Three. Four?", rules());
    expect(v.ok === false && v.detail).toContain("(4) Four?");
  });
});

describe("trimSay", () => {
  it("keeps the leading sentences that fit, and the closing question in place of a middle one", async () => {
    const { trimSay } = await import("./say-check");
    expect(trimSay("One. Two. Three. Four?", 30)).toBe("One. Four?");
    expect(trimSay("One two three four five. Six seven eight nine ten. What now?", 11)).toBe("One two three four five. What now?");
    expect(trimSay("Short one. Short two.", 30)).toBe("Short one. Short two.");
  });
});

describe("round 3: a reply answers and asks", () => {
  it("refuses praise alone on a math turn", () => {
    expect(checkSay("You worked through that step on your own, Mia.", rules({ wrong: [], needsSubstance: true }))).toMatchObject({ ok: false, reason: "empty_reply" });
    expect(checkSay("Are you saying 4 for the ones?", rules({ wrong: [], needsSubstance: true, forbidden: [], allowed: [...valuesOf("4 52 28")] })).ok).toBe(true);
  });
  it("knows a named ask from a bare one", async () => {
    const { endsWithAsk } = await import("./say-check");
    expect(endsWithAsk("Hi Mia! What can you do there?")).toBe(false);
    expect(endsWithAsk("Let's look at the ones. What can you do there?")).toBe(true);
    expect(endsWithAsk("So we take a ten.")).toBe(false);
    expect(endsWithAsk("Now try the tens.")).toBe(true);
  });
});

describe("the child's name about one turn in three", () => {
  it("leaves the name out with the words around it kept", async () => {
    const { withoutName } = await import("./session");
    expect(withoutName("Yes, 12 minus 8 is 4, Leo. What is 4 minus 2?", "Leo")).toBe("Yes, 12 minus 8 is 4. What is 4 minus 2?");
    expect(withoutName("Hi Leo! Let's start.", "Leo")).toBe("Hi! Let's start.");
    expect(withoutName("Leo, try the tens.", "Leo")).toBe("Try the tens.");
    expect(withoutName("Leopards are fast.", "Leo")).toBe("Leopards are fast.");
  });
});

describe("statements code can prove false", () => {
  it.each([
    "6/8 is smaller than 1/8.", "3/4 is the same as 1/8.", "You're right, 9/14 is smaller than 1/14.", "4/3 is less than 1 whole.",
    "One whole is the same as 15/14.", "3/4 is not the same amount as 6/8.", "2 and 3/7 is bigger than 3.", "1/3 is 3/6.",
  ])("refuses a false comparison: %s", (sentence) => {
    expect(falseComparison(sentence)).not.toBeNull();
    expect(checkSentence(sentence, rules())).toMatchObject({ ok: false, reason: "false_equation" });
  });
  it.each([
    "3/4 is the same as 6/8.", "1/8 is smaller than 6/8.", "3/4 is not the same as 1/8.", "26/17 is more than 1 whole.",
    "Do you think 1/8 is bigger than 6/8?", "Let's see if 3/4 is the same as 1/8.", "1/3 is 2/6.", "5 and 1/14 is the same as 4 and 15/14.",
  ])("leaves a true comparison or an open question alone: %s", (sentence) => {
    expect(falseComparison(sentence)).toBeNull();
  });
  it("refuses a claim about what the child said or did that code knows is false", () => {
    const did = { said: valuesOf("6/8"), neverAdded: false, neverSubtracted: true };
    expect(falseDeed("You said 6/8.", did)).toBeNull();
    expect(falseDeed("You said 5/8.", did)).toContain("5/8");
    expect(falseDeed("You took 1/8 away from 3/4.", did)).not.toBeNull();
    expect(falseDeed("You added the tops.", did)).toBeNull();
    expect(falseDeed("You added the tops.", { ...did, neverAdded: true })).not.toBeNull();
  });
  it("lets Maya ask about a step the child has not taken, but not claim it", () => {
    const did = { said: valuesOf("3/4 1/4"), neverAdded: true, neverSubtracted: true };
    for (const say of ["If you added the tops, what would happen?", "What would happen if you took 1 away from 3?", "What if you got 5/8 here?"]) expect(falseDeed(say, did), say).toBeNull();
    for (const say of ["When you added the tops, what did you get?", "You added the tops, right?", "You took 1 away from 3. What if you tried again?", "You got 5/8.", "If you look, you added the tops.", "If you like, you got 5/8."]) expect(falseDeed(say, did), say).not.toBeNull();
  });
  it("refuses work the child has not started", () => {
    const did = { said: [], neverAdded: false, neverSubtracted: false, nothingYet: true };
    expect(falseDeed("You have already changed 3/4 into eighths.", did)).not.toBeNull();
    expect(falseDeed("What could you do once you changed 3/4?", did)).toBeNull();
    expect(falseDeed("You asked a good question.", did)).toBeNull();
    expect(falseDeed("You have already changed 3/4 into eighths.", { ...did, nothingYet: false })).toBeNull();
  });
  it("keeps the correction when a long reply is cut, with a curly or a straight apostrophe", () => {
    for (const mark of ["'", "’"]) {
      expect(trimSay(`Hi! 4/3 isn${mark}t right. Look at the bottoms, 6 and 3. How can they match?`, 40)).toBe(`Hi! 4/3 isn${mark}t right. How can they match?`);
    }
  });
});
