import { describe, expect, it } from "vitest";
import type { MathReviewInput } from "@/lib/maya";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { createTextSession } from "@/lib/maya-text";
import { operationResult, type AnswerValue, type FractionOperand, type Operation, type OperationPackage, type QuestionPackage } from "@/lib/question-package";
import { upgradedFractionPackage } from "@/lib/workbook-v2-publish/fraction-copy";

const F = (numerator: number, denominator: number) => ({ type: "fraction" as const, numerator, denominator });
const M = (whole: number, numerator: number, denominator: number) => ({ type: "mixed" as const, whole, numerator, denominator });
const printed = (v: FractionOperand) => (v.type === "number" ? String(v.value) : v.type === "fraction" ? `${v.numerator}⁄${v.denominator}` : `${v.whole} ${v.numerator}⁄${v.denominator}`);

function question(kind: "fraction-add" | "fraction-subtract", a: FractionOperand, b: FractionOperand): OperationPackage {
  const op: Operation = { kind, operands: [a, b] };
  return upgradedFractionPackage({
    id: "v2:composed-synthetic/1/back/1", ref: { source: "workbook", workbookId: "55555555-5555-4555-8555-555555555555", page: 31, question: 1 }, templateId: null, textSource: "code",
    text: `${printed(a)} ${kind === "fraction-add" ? "+" : "−"} ${printed(b)} = □`,
    item: { format: "write-number", scorable: false, parentChecked: false, regions: [{ id: "answer", kind: "box", label: null, answer: operationResult(op) }], checks: [], error: null },
    answer: null, operation: null, steps: [], skill: { standard: "3.5", skills: [] }, level: 5, difficulty: 2, wrongAnswers: [], easierExample: null,
  } as QuestionPackage) as OperationPackage;
}

const CARRY = question("fraction-add", M(7, 12, 17), M(8, 14, 17));
const BORROW = question("fraction-subtract", M(5, 1, 14), M(2, 9, 14));
const CARRY_BOOK = question("fraction-add", M(7, 12, 17), M(9, 14, 17));
const HALF = question("fraction-subtract", F(5, 6), F(1, 3));
const answered = (value: AnswerValue, verdict: string, step = "result") => ({ answers: [{ value, step, problem: "target", verdict }] });

async function talk(pkg: OperationPackage, turns: readonly (readonly [string, string, unknown?])[]) {
  let i = 0;
  const said: string[] = [];
  const session = createTextSession({
    callId: "mixed-talk", package: pkg, clock: () => 10_000, random: 3, childName: "Ava", reviewer: fakeTalkReviewer(), mathReviewer: fakeMathReviewer(),
    model: conversationalFake({ answer: () => reply(turns[i][1], "guide", { step: "combine", ...(turns[i][2] ? { reading: turns[i][2] as never } : {}) }) }),
  });
  await session.start();
  for (; i < turns.length; i++) said.push((await session.child(turns[i][0])).say.join(" "));
  return said;
}

async function turn(pkg: OperationPackage, child: string, say: string, options: { reading?: unknown; act?: string; stream?: boolean } = {}) {
  const parts: string[] = [];
  const math = fakeMathReviewer();
  const out = reply(say, (options.act ?? "guide") as "guide", { step: "combine", ...(options.reading ? { reading: options.reading as never } : {}) });
  const session = createTextSession({
    callId: "mixed-say", package: pkg, clock: () => 10_000, random: 3, childName: "Ava", reviewer: fakeTalkReviewer(), mathReviewer: math,
    model: conversationalFake({ answer: () => out, ...(options.stream ? { stream: { chunk: 7 } } : {}) }), ...(options.stream ? { onSayPart: (x: string) => parts.push(x) } : {}),
  });
  await session.start();
  parts.length = 0;
  const said = (await session.child(child)).say.join(" ");
  return { said, after: session.session, parts: parts.join(" "), asked: math.requests.at(-1) as MathReviewInput | undefined };
}

describe("a right mixed answer said in a sentence", () => {
  const PLAIN = question("fraction-add", M(2, 3, 17), F(5, 17));
  const WAYS = ["I got", "It's", "So it's", "That's", "The answer is", "My answer is"];
  const accept = async (pkg: OperationPackage, child: string) => (await turn(pkg, child, "That is right.", { act: "accept_answer" })).after;

  it.each(WAYS)("is accepted after \"%s\", with and without a whole to carry", async (lead) => {
    for (const [pkg, value] of [[CARRY, "16 and 9/17"], [CARRY, "16 9/17"], [BORROW, "2 and 3/7"], [PLAIN, "2 and 8/17"], [PLAIN, "2 8/17"]] as const) {
      expect((await accept(pkg, `${lead} ${value}.`)).solved, `${lead} ${value}`).toBe("child");
    }
  });

  it("does not accept another number, or the right one after a different answer", async () => {
    for (const child of ["The answer is 2.", "I got 3 and 8/17.", "The answer is 3 and 8/17.", "The answer is 3. I got 2 and 8/17.", "The answer is 5 and 8/17, 2 and 8/17."]) {
      expect((await accept(PLAIN, child)).solved, child).toBeNull();
    }
  });

  it("asks for simplest form when the amount is right but not simplified", async () => {
    const after = await accept(BORROW, "The answer is 2 and 6/14.");
    expect(after.solved).toBeNull();
    expect(after.equalForm).toEqual(M(2, 6, 14));
  });
});

describe("a step that comes to the same number as the final answer", () => {
  const WHOLE = question("fraction-add", M(3, 2, 9), M(5, 7, 9));
  const RIGHT = "The child just gave the right final answer";
  async function notesFor(turns: readonly (readonly [string, string])[]) {
    const seen: string[] = [];
    let i = 0;
    const session = createTextSession({
      callId: "mixed-notes", package: WHOLE, clock: () => 10_000, random: 3, childName: "Ava", reviewer: fakeTalkReviewer(), mathReviewer: fakeMathReviewer(),
      model: conversationalFake({ answer: (request) => { seen[i] = JSON.stringify(request); return reply(turns[i][1], "guide", { step: "combine" }); } }),
    });
    await session.start();
    for (; i < turns.length; i++) await session.child(turns[i][0]);
    return { last: seen.at(-1)!, solved: session.session.solved };
  }

  it("does not tell Maya that adding the tops was the final answer", async () => {
    const r = await notesFor([["I don't know.", "Add the tops first. What is 2 plus 7?"], ["9.", "Right, 2 plus 7 is 9. What is 3 plus 5?"]]);
    expect(r.last).not.toContain(RIGHT);
    expect(r.solved).toBeNull();
  });

  it("still tells her when the last step gives the final answer", async () => {
    const r = await notesFor([
      ["I don't know.", "Add the tops first. What is 2 plus 7?"], ["9.", "Right, 2 plus 7 is 9. What is 3 plus 5?"],
      ["8.", "Yes. How many wholes are in 9/9?"], ["So it's 9.", "Yes, 9 is right."],
    ]);
    expect(r.last).toContain(RIGHT);
  });
});

describe("a wrong mixed answer", () => {
  it.each([
    [CARRY, "I got 15 and 9/17.", M(15, 9, 17), "15 9/17", "the whole number 15 is not right and the fraction 9/17 is right"],
    [BORROW, "I got 3 and 8/14.", M(3, 8, 14), "3 8/14", "the whole number 3 is not right and the fraction 8/14 is not right"],
  ] as const)("tells the reviewer it is wrong, and which part", async (pkg, child, value, shown, fact) => {
    const r = await turn(pkg, child, `${child.slice(6, -1)} isn't right yet. What do you notice about the fractions?`, { reading: answered(value, "wrong") });
    expect(r.said).toContain("isn't right yet.");
    expect(r.asked?.childAnswer).toMatchObject({ value: shown, verdict: "wrong" });
    expect(r.asked?.childFacts.join(" ")).toContain(fact);
  });

  it("says when the child took the fractions the wrong way round", async () => {
    const line = "1/14 is smaller than 9/14. What could you try next?";
    const back = await turn(BORROW, "I got 3 and 8/14.", line, { reading: answered(M(3, 8, 14), "wrong") });
    expect(back.asked?.childFacts.join(" ")).toContain("wrong way round");
    const other = await turn(BORROW, "I got 3 and 5/14.", line, { reading: answered(M(3, 5, 14), "wrong") });
    expect(other.asked?.childFacts.join(" ")).not.toContain("wrong way round");
  });

  it("lets Maya name the child's own right fraction, but never the whole answer", async () => {
    const reading = answered(M(15, 9, 17), "wrong");
    const fine = "Your 9/17 is fine, but look again at the whole number.";
    expect((await turn(CARRY, "I got 15 and 9/17.", `${fine} What could you try next?`, { reading })).said).toContain(fine);
    for (const leak of ["The answer is 16 and 9/17.", "Your 9/17 goes with 16."]) {
      expect((await turn(CARRY, "I got 15 and 9/17.", `${leak} What could you try next?`, { reading })).said).not.toContain(leak);
    }
    expect((await turn(CARRY, "I got 15 and 4/17.", `${fine} What could you try next?`, { reading: answered(M(15, 4, 17), "wrong") })).said).not.toContain("9/17");
  });

  it("lets Maya say the child's whole number is right, but not add the fraction", async () => {
    const reading = answered(M(2, 5, 14), "wrong");
    const fine = "Your 2 wholes are right, so look at the fractions again.";
    expect((await turn(BORROW, "I got 2 and 5/14.", `${fine} What could you try next?`, { reading })).said).toContain(fine);
    expect((await turn(BORROW, "I got 2 and 5/14.", "Your 2 is right and it needs 3/7. What could you try next?", { reading })).said).not.toContain("3/7");
    const wrong = answered(M(3, 5, 14), "wrong");
    expect((await turn(BORROW, "I got 3 and 5/14.", "Your 3 wholes are right. What could you try next?", { reading: wrong })).said).not.toContain("are right");
  });

  it("knows a forgotten whole even when the amount is also a stop on the way", async () => {
    const pkg = question("fraction-add", M(6, 7, 9), M(1, 4, 9));
    const say = "Your 2/9 is right, so let's check the wholes one more time.";
    const r = await turn(pkg, "I got 7 and 2/9.", `${say} What could you try next?`, { reading: answered(M(7, 2, 9), "wrong") });
    expect(r.said).toContain(say);
    expect(r.asked?.childFacts.join(" ")).toContain("the whole number 7 is not right and the fraction 2/9 is right");
  });

  it.each([["4 and 15/14.", F(15, 14)], ["4 and 6/14.", null], ["3 and 1/14.", null]])("does not call true work on the way wrong: %s", async (child, borrowed) => {
    const r = await turn(BORROW, child, "1 whole is the same as 14/14. What could you try next?", borrowed ? { reading: answered(borrowed, "right", "borrow") } : {});
    expect(r.asked?.childAnswer?.verdict).not.toBe("wrong");
    expect(r.asked?.childFacts.join(" ")).not.toContain("not right");
  });
});

describe("a right amount that is not in simplest form yet", () => {
  const cases = [[HALF, "3/6.", "3/6", F(3, 6)], [BORROW, "2 and 6/14.", "2 and 6/14", M(2, 6, 14)]] as const;
  const readings = (value: AnswerValue) => [undefined, answered(value, "right", "combine"), answered(value, "wrong")];

  it.each(cases)("as the first words gets a real reply, whatever the model read (%#)", async (pkg, child, own, value) => {
    for (const reading of readings(value)) for (const stream of [false, true]) {
      const say = `Yes, ${own} is the right amount. Can you write it with smaller numbers?`;
      expect((await turn(pkg, child, say, { reading, stream })).said).toBe(say);
    }
  });

  it.each(cases)("never says the simplest form or calls the amount wrong (%#)", async (pkg, child, own) => {
    const simplest = pkg === HALF ? "1/2" : "2 and 3/7";
    expect((await turn(pkg, child, `${own} is the same as ${simplest}. Can you see why?`)).said).not.toContain(simplest);
    const r = await turn(pkg, child, `${own} isn't right. What could you try next?`);
    expect(r.said).not.toContain("isn't right");
    expect(r.said).toMatch(/right amount|same amount|equal to|right value/);
  });

  it("lets Maya name the two numbers to divide", async () => {
    const line = "6 and 14 can both be divided by 2.";
    expect((await turn(BORROW, "2 and 6/14.", `${line} What do you get?`)).said).toContain(line);
  });

  it.each(["Is it 3/6?", "I think 3/6 maybe.", "My friend says 3/6."])("is not credited when the child is not sure or it is not theirs: %s", async (child) => {
    const say = "3/6 is the right amount. What could you try next?";
    const r = await turn(HALF, child, say, { reading: answered(F(3, 6), "wrong") });
    expect(r.after.equalForm ?? null).toBeNull();
    expect(r.after.done).toEqual([]);
    expect(r.after.solved).toBeNull();
    expect((await turn(HALF, "3/6.", say, { reading: answered(F(3, 6), "wrong") })).after.equalForm).toEqual(F(3, 6));
  });
});

it("a right mixed answer lets Maya say why it is in simplest form", async () => {
  const line = "3 and 7 share no number except 1.";
  const r = await turn(BORROW, "2 and 3/7.", `That's right: 2 and 3/7. ${line}`, { act: "accept_answer", reading: answered(M(2, 3, 7), "right") });
  expect(r.said).toContain(line);
});

describe("the steps on the way", () => {
  it("lets Maya repeat a fraction the child has found, before it is made simpler", async () => {
    const say = [
      ["4 and 15/14.", "Yes, 15/14 is right. What is 15 minus 9?", answered(F(15, 14), "right", "borrow")],
      ["15 take away 9 is 6, so 6/14.", "That's right: the fraction part is 6/14. What is 4 minus 2 for the whole numbers?", answered(F(6, 14), "right", "combine")],
      ["4 take away 2 is 2.", "Right, 4 minus 2 is 2. Now look at 6/14: what number divides both 6 and 14?", answered({ type: "number", value: 2 }, "right", "wholes")],
    ] as const;
    expect(await talk(BORROW, say)).toEqual(say.map((x) => x[1]));
    const leak = [...say.slice(0, 2), ["4 take away 2 is 2.", "Right, 6/14 is the same as 3/7. What is the whole answer?", answered({ type: "number", value: 2 }, "right", "wholes")]] as const;
    expect((await talk(BORROW, leak)).at(-1)).not.toContain("3/7");
  });

  it("stays on the simplest form until the child finds it", async () => {
    const first = ["3/6.", "3/6 is the right amount. Can you write it in simplest form?"] as const;
    const agree = "Right, 3 divides both. What do you get when you divide the top and bottom of 3/6 by 3?";
    expect((await talk(HALF, [first, ["You can divide them by 3.", agree]])).at(-1)).toBe(agree);
    expect((await talk(HALF, [first, ["You can divide them by 4.", agree]])).at(-1)).not.toContain("Right,");
    const scripted = (await talk(HALF, [first, ["Hmm, okay.", "3/6 is the same as 1/2. Do you see it?"]])).at(-1)!;
    expect(scripted).not.toContain("5/6 − 1/3");
    expect(scripted).not.toContain("1/2");
  });

  it("does not take two words joined by a dash for one hard word", async () => {
    const say = "You used 15 after borrowing—that is the way. What is 15 minus 9?";
    expect(await talk(BORROW, [["4 and 15/14.", say, answered(F(15, 14), "right", "borrow")]])).toEqual([say]);
  });

  it("lets Maya repeat the leftover fraction a child found early, but never the whole answer", async () => {
    const first = ["26/17.", "Yes, 26/17 is right. What is 7 plus 8?", answered(F(26, 17), "right", "combine")] as const;
    const early = "It makes 1 whole and 9/17.";
    const say = "You have 1 whole and 9/17 from the fractions. What is 7 plus 8 for the wholes?";
    expect((await talk(CARRY, [first, [early, say]])).at(-1)).toBe(say);
    expect((await talk(CARRY, [first, [early, "So the answer is 16 and 9/17. What is 7 plus 8?"]])).at(-1)).not.toContain("9/17");
    expect((await talk(CARRY, [first, ["How?", say]])).at(-1)).not.toContain("9/17");
  });

  it("credits a step said with the fraction part of a mixed number", async () => {
    const pkg = question("fraction-add", M(1, 3, 4), M(2, 1, 2));
    const say = "Right, 2/4 is the same amount as 1/2. What is 3/4 plus 2/4?";
    expect(await talk(pkg, [["1/2 is 2/4.", say, answered(F(2, 4), "right", "common")]])).toEqual([say]);
  });

  it.each([
    ["I can't take 9 from 1.", true], ["1/14 is smaller than 9/14.", true], ["1/14 is bigger than 9/14.", false], ["I can't take 1 from 9.", false], ["It is 8.", false],
  ])("agrees with a remark only when it is true: %s", async (child, agrees) => {
    const say = "Right, so we need more fourteenths. What could you take from the 5?";
    expect((await talk(BORROW, [[child, say]]))[0] === say).toBe(agrees);
  });
});

describe("the whole numbers before borrowing", () => {
  const say = "Yes, 5 minus 2 is 3. Now look at the fractions: can you take 9 from 1?";

  it("agrees with the true sum and tells the reviewer the wholes are not finished", async () => {
    const r = await turn(BORROW, "5 minus 2 is 3.", say);
    expect(r.said).toBe(say);
    expect(r.asked?.childAnswer?.verdict).not.toBe("wrong");
    expect(r.asked?.childFacts.join(" ")).toContain("5 - 2 = 3 is true");
    expect(r.asked?.childFacts.join(" ")).toContain("not the whole-number part of the answer");
  });

  it("still calls 3 wrong on its own, and once the child has borrowed", async () => {
    expect((await turn(BORROW, "3.", say)).said).not.toContain("Yes,");
    expect((await turn(BORROW, "3.", "3 isn't right yet. Can you take 9 from 1?")).asked?.childAnswer).toMatchObject({ value: "3", verdict: "wrong" });
    const after = await talk(BORROW, [["4 and 15/14.", "Right. What is 15 minus 9?", answered(F(15, 14), "right", "borrow")], ["5 minus 2 is 3.", say]]);
    expect(after.at(-1)).not.toContain("Yes,");
  });
});

describe("a right amount the child asks about", () => {
  const ask = "2 and 6/14 is the right amount. Can you write it in simplest form?";

  it.each(["is it 2 6/14", "Is it 2 and 6/14?", "I think it's 2 6/14.", "Maybe 2 and 6/14?"])("is called the right amount, never wrong: %s", async (child) => {
    const r = await turn(BORROW, child, ask);
    expect(r.said).toBe(ask);
    expect(r.asked?.childFacts.join(" ")).toContain("2 6/14 is the right amount for the whole question");
    expect(r.asked?.childFacts.join(" ")).not.toContain("not right");
    expect((await turn(BORROW, child, `Yes, ${ask}`)).said).toBe(`Yes, ${ask}`);
    expect((await turn(BORROW, child, "2 and 6/14 is right, so the answer is 2 and 3/7.")).said).not.toContain("3/7");
  });

  it("does the same for plain fractions", async () => {
    const say = "3/6 is the right amount. Can you write it in simplest form?";
    expect((await turn(HALF, "is it 3/6?", say)).said).toBe(say);
  });

  it("does not call it wrong when the child takes it back, and still calls a wrong amount wrong", async () => {
    const back = await turn(BORROW, "2 6/14, no wait, 3 6/14.", "3 and 6/14 isn't right yet. Can you take 9 from 1?", { reading: answered(M(3, 6, 14), "wrong") });
    expect(back.asked?.childFacts.join(" ")).not.toContain("2 6/14 is not right");
    expect((await turn(BORROW, "is it 3 6/14?", "3 and 6/14 is the right amount. Can you write it in simplest form?")).said).not.toContain("right amount");
  });

  it("answers a typed step without and", async () => {
    const say = "16 and 26/17 is right so far. How many wholes are in 26/17?";
    expect((await turn(CARRY_BOOK, "16 26/17", say)).said).toBe(say);
  });
});
