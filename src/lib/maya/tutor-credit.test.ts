import { describe, expect, it } from "vitest";
import { createTextSession } from "@/lib/maya-text";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import type { TurnBrief } from "@/lib/maya-model";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { FIXTURES, type FixtureId } from "@/lib/maya-gate/fixtures";
import { learningEvent, step, type Session } from "@/lib/maya";
import { workedSteps, type OperationPackage, type QuestionPackage } from "@/lib/question-package";
import { codeSentences, noteFacts } from "@/lib/maya-call-note";
import type { TutorBrief } from "@/lib/maya/tutor-prompt";

const SUBTRACT = SAMPLE_PACKAGES["subtract-52-28"];
type Answer = (brief: TurnBrief, call: number) => unknown;

function session(pkg: QuestionPackage, answer: Answer, stream = false, chat = false) {
  let now = Date.UTC(2026, 10, 15);
  const parts: string[] = [];
  let beforeEnd: string[] = [];
  const model = conversationalFake({
    answer,
    ...(stream ? { stream: { chunk: 7, beforeEnd: async () => { await new Promise((r) => setTimeout(r, 30)); beforeEnd = [...parts]; } } } : {}),
  });
  const math = fakeMathReviewer();
  const s = createTextSession({ callId: "credit-c", package: pkg, model, clock: () => (now += 500), random: 3, tutor: true, mathReviewer: math, reviewer: fakeTalkReviewer(), onSayPart: (x) => parts.push(x), ...(chat ? { channel: "chat" as const } : {}) });
  return { s, parts, math, model, before: () => beforeEnd };
}

const afterRight: Answer = (_brief, n) => (n === 0 ? reply("Yes, 24. What did you write?", "guide") : reply("Bye for now.", "close"));

describe("tutor core credit of a final answer (part C)", () => {
  it.each(["Actually, my answer is 36.", "Actually, my answer is 12.", "No, my answer is 4.", "My answer is 36."])("a new wrong final answer replaces the right one: %s", async (wrong) => {
    const { s } = session(SUBTRACT, afterRight);
    await s.start();
    await s.child("It's 24.");
    expect(s.session.solved).toBe("child");
    await s.child(wrong);
    const trace = await s.finish({ reason: "child_stopped" });
    const event = learningEvent(s.session, { parentId: "p", childId: "c" });
    expect(event?.result).toBe("blank");
    const facts = noteFacts({ outcome: trace.outcome!, event, package: s.session.package, question: SUBTRACT.ref });
    expect(codeSentences(facts).join(" ")).not.toContain("with no help");
  });

  it("control: a work value after the right answer keeps the credit", async () => {
    const { s } = session(SUBTRACT, (_brief, n) => (n === 0 ? reply("Yes, 24. How did you get the ones?", "guide") : reply("Bye for now.", "close")));
    await s.start();
    await s.child("It's 24.");
    await s.child("12 minus 8 is 4.");
    await s.finish({ reason: "child_stopped" });
    expect(learningEvent(s.session, { parentId: "p", childId: "c" })?.result).toBe("right");
  });
});

describe("the voice stream's yes to a word answer (part C)", () => {
  const yes: Answer = () => reply("Yes, that's right! What do you get?", "guide");
  const wrongWords: [FixtureId, string][] = [["CLAIM_GT", "I circle no."], ["CLAIM_TF", "It's false."], ["SPOT_MUL", "I tick yes."], ["COMPARE_FRACTIONS", "It's false."]];
  for (const [id, wrong] of wrongWords) {
    it(`control: the whole message gets no yes for a wrong word (${id})`, async () => {
      const { s } = session(FIXTURES[id], yes);
      await s.start();
      expect((await s.child(wrong)).say.join(" ")).not.toContain("that's right");
    });
    it(`the stream says no yes for a wrong word (${id})`, async () => {
      const { s, parts, before } = session(FIXTURES[id], yes, true);
      await s.start();
      parts.length = 0;
      await s.child(wrong);
      expect(before().join(" ")).not.toContain("that's right");
      expect(parts.join(" ")).not.toContain("that's right");
    });
  }
  const rightWords: [FixtureId, string][] = [["CLAIM_GT", "I circle yes."], ["CLAIM_TF", "It's true."], ["COMPARE_FRACTIONS", "It's true."]];
  for (const [id, right] of rightWords) {
    it(`control: the stream says yes for the right word (${id})`, async () => {
      const { s, parts, before } = session(FIXTURES[id], yes, true);
      await s.start();
      parts.length = 0;
      await s.child(right);
      expect(before().join(" ")).toContain("that's right");
    });
  }
});

describe("a late repeat of a done column's sum is not credit for the next column", () => {
  async function next(top: number, bottom: number, child: string, ones?: string) {
    const pkg = structuredClone(SUBTRACT) as OperationPackage;
    pkg.operation = { kind: "subtract", operands: [top, bottom] };
    pkg.steps = workedSteps(pkg.operation);
    pkg.answer = { ...pkg.answer, value: { type: "number", value: top - bottom } };
    pkg.text = `${top} − ${bottom} = ?`;
    const trade = top % 10 < bottom % 10 ? 1 : 0;
    const [a, b] = [(top % 10) + 10 * trade, bottom % 10];
    const [c, d] = top > 99 ? [12, 8] : [Math.floor(top / 10) - trade, Math.floor(bottom / 10)];
    const units = (n: number) => `${n} ${n === 1 ? "ten" : "tens"}`;
    const tens = `${units(c)} minus ${units(d)}`;
    const verdicts: unknown[] = [];
    const says = [
      `${trade ? "We trade 1 ten for 10 ones. " : ""}What is ${a} minus ${b}?`,
      `Yes, ${a} minus ${b} is ${a - b}, so write ${a - b} in the ones. What is ${tens}?`,
      `Yes, ${tens} is ${units(c - d)}, so write ${c - d} in the tens. What is the whole answer?`,
    ];
    const { s } = session(pkg, (brief, n) => {
      verdicts.push((brief as unknown as { childAnswer: { verdict: string } | null }).childAnswer?.verdict);
      return reply(says[n], "guide");
    });
    const shown = (out: { board: { transactionId: string }[] }) => s.boardFates(out.board.map((x) => ({ batchId: x.transactionId, fate: "shown" as const })));
    await s.start();
    shown(await s.child("I don't know how to start."));
    shown(await s.child(ones ?? `${a} minus ${b} is ${a - b}.`));
    expect(s.session.done).toEqual(["ones"]);
    const before = s.session;
    const out = await s.child(child);
    const digits = out.board.flatMap((x) => x.commands).filter((x) => (x as { op?: string }).op === "put");
    return { done: s.session.done, childFirst: s.session.tutor?.childFirst, verdict: verdicts[2], digits, before };
  }

  it.each([
    [96, 52, "9 minus 5 is 4."],
    [96, 52, "4"],
    [96, 52, "4 tens"],
    [96, 52, "9 minus 5 is 4, so I wrote 4"],
    [98, 54, "8 minus 4 is 4 and 9 minus 5 is 4."],
    [98, 54, "8 minus 4 is 4, so I wrote 4 in the tens."],
    [98, 54, "8 minus 4 is 4, then in the tens I wrote 4."],
    [95, 51, "nine minus five is four"],
    [95, 51, "The ones is 4 and the tens is 4."],
    [90, 46, "eight minus four is four"],
    [97, 52, "7 minus 2 is 5, so I wrote 4"],
    [52, 41, "2 minus 1 is one, so I wrote one in the tens"],
    [96, 52, "I did the ones, now I got 4"],
    [96, 52, "I did the ones and got 4, um, and for the tens I got 4"],
    [96, 52, "I did the ones and got 4, no wait, the tens is 4"],
    [97, 52, "I did the ones, I got 4"],
    [96, 52, "6 minus 2 is 4, then I got 4"],
    [96, 52, "6 minus 2 is 4, um... 9 minus 5... it's 4"],
    [96, 52, "6 minus 2 is 4, I got 4 in the tens"],
    [96, 52, "6 minus 2 is 4, no wait, 9 minus 5 is 4"],
    [96, 52, "6 minus 2 is 4, no wait, I got 4 in the tens"],
    [96, 52, "The tens is 5, no, I got 4"],
    [96, 52, "I did the ones and got 5, no, 4, and the tens is 4"],
    [96, 52, "The ones, four, so I wrote four in the tens"],
    [96, 52, "The ones, four, so nine minus five is four"],
    [97, 52, "The ones, five, so I wrote four"],
    [96, 52, "I did the ones and got 5, no, 4 instead, and the tens is 4"],
    [96, 52, "4 in the ones, and the tens is 4"],
    [96, 52, "4 in the tens, so I wrote 4"],
    [96, 52, "4 for the ones, then I got 4"],
    [96, 52, "4 in the ones, so 9 minus 5 is 4"],
    [96, 52, "I got 5 in the ones, no, 4, and the tens is 4"],
    [97, 52, "5 in the ones, so I wrote 4"],
    [96, 52, "The ones, 4 tens"],
    [96, 52, "Okay, the ones, 4 tens"],
  ])("control: on %i - %i, %s is the tens, and its digit draws", async (top, bottom, child) => {
    const r = await next(top, bottom, child);
    expect(r).toMatchObject({ done: ["ones", "tens"], verdict: "right" });
    expect(r.digits).toMatchObject([{ value: String(Math.floor((top - bottom) / 10)), target: { column: "tens" } }]);
  });

  it("control: a finished ones column named before the tens answer does not hide it", async () => {
    const four = await next(97, 52, "I did the ones column, so now 4");
    expect(four.verdict).toBe("right");
    expect(four.digits).toMatchObject([{ value: "4", target: { column: "tens" } }]);
    expect((await next(45, 42, "I did the ones column, so now 0")).verdict).toBe("right");
    expect(await next(45, 42, "5 minus 2 is 3, I got 0")).toMatchObject({ done: ["ones", "tens"], verdict: "right" });
    expect(await next(45, 42, "The ones, three, so I got 0")).toMatchObject({ done: ["ones", "tens"], verdict: "right" });
    expect(await next(45, 42, "3 in the ones, so I got 0")).toMatchObject({ done: ["ones", "tens"], verdict: "right" });
  });

  it("control: the tens subtraction said before its written digit still draws", async () => {
    expect((await next(96, 52, "6 minus 2 is 4, then for 9 minus 5 I wrote 4")).digits).toMatchObject([{ value: "4", target: { column: "tens" } }]);
  });

  it.each([
    [72, 28, "I gave 10 to the ones, so I got 4", "4"],
    [72, 28, "I gave one to the ones, so I got 4", "4"],
    [72, 28, "I put 10 in the ones, so that's 4", "4"],
    [72, 28, "I gave a ten to the ones, so I wrote 4", "4"],
    [30, 19, "I gave a ten to the ones, so I wrote one", "1"],
    [30, 19, "I gave one to the ones, so I got one", "1"],
    [52, 38, "I gave one to the ones, so I got one", "1"],
    [52, 38, "I gave one to the ones, so I got one ten", "1"],
    [72, 28, "I traded one ten to the ones, so now I got 4 in the tens", "4"],
    [72, 28, "I borrowed one from the tens, so I got 4", "4"],
    [72, 28, "I gave 1 ten to the ones column, so I got 4", "4"],
    [72, 28, "I put 10 in the ones place, so I got 4 in the tens", "4"],
    [52, 38, "I took one from the tens column, so I got 1", "1"],
  ])("on %i - %i, a trade told before the tens answer keeps its credit and draws: %s", async (top, bottom, child, value) => {
    const r = await next(top, bottom, child);
    expect(r.done).toEqual(["ones", "tens"]);
    expect(r.verdict).toBe("right");
    expect(r.digits).toMatchObject([{ value, target: { column: "tens" } }]);
  });

  describe.each([["complete", false], ["streamed", true]] as const)("a trade told on chat, %s reply", (_name, stream) => {
    async function told(child: string, { top = 72, bottom = 28, steps = ["12 minus 8 is 4."], asks = ["What is 12 minus 8?", "Yes, 12 minus 8 is 4, so write 4 in the ones. What is 6 tens minus 2 tens?"], chat = true } = {}) {
      const pkg = structuredClone(SUBTRACT) as OperationPackage;
      pkg.operation = { kind: "subtract", operands: [top, bottom] };
      pkg.steps = workedSteps(pkg.operation);
      pkg.answer = { ...pkg.answer, value: { type: "number", value: top - bottom } };
      pkg.text = `${top} − ${bottom} = ?`;
      const { s, math, model } = session(pkg, (_brief, n) => reply(asks[n] ?? "Yes, that's right! What is the whole answer?", "guide"), stream, chat);
      await s.start();
      const digits: unknown[] = [];
      const turn = async (x: string) => {
        const out = await s.child(x);
        s.boardFates(out.board.map((b) => ({ batchId: b.transactionId, fate: "shown" as const })));
        digits.push(...out.board.flatMap((b) => b.commands).filter((c) => (c as { op?: string }).op === "put"));
        return out;
      };
      for (const x of ["I don't know how to start.", ...steps]) await turn(x);
      const said = (await turn(child)).say.join(" ");
      const brief = (model.briefs as unknown as TutorBrief[]).find((b) => b.childTurn === child)!;
      const reviewed = math.requests.filter((r) => r.childTurn === child).map((r) => r.childAnswer);
      return { brief, reviewed, said, digits, session: s.session };
    }

    it.each([
      "I took one from the tens place, so I got 4",
      "I took one from the tens column, so I got 4",
      "I borrowed one from the tens place, so I got 4",
      "I took 1 from the tens place, so I got 4",
      "I took one from the tens place, so I got 4 tens",
      "I took one from the tens, so I got 4",
      "I gave one to the ones place, so I got 4",
    ])("the brief and the math review read the tens, not the traded 1: %s", async (child) => {
      const r = await told(child);
      expect(r.brief.childAnswer).toEqual({ value: 4, verdict: "right" });
      expect(r.brief.asked).toMatchObject({ fits: "asked", childValue: 4 });
      expect(r.reviewed.length).toBeGreaterThan(0);
      for (const x of r.reviewed) expect(x).toEqual({ value: 4, verdict: "right", right: 44 });
      expect(r.said).toContain("that's right");
      expect(r.session.done).toEqual(["ones", "tens"]);
      expect(r.session.turns.findLast((t) => t.speaker === "child")!.text).toBe(child);
    });

    it("a trade from the hundreds place reads the tens too", async () => {
      const r = await told("I took one from the hundreds place, so it's 4", { top: 724, bottom: 281, steps: ["4 minus 1 is 3."], asks: ["What is 4 minus 1?", "Yes, 4 minus 1 is 3, so write 3 in the ones. What is 12 tens minus 8 tens?"] });
      expect(r.brief.childAnswer).toEqual({ value: 4, verdict: "right" });
      expect(r.session.done).toEqual(["ones", "tens"]);
    });

    it.each([
      [72, 28, "I took one from the tens place"],
      [72, 28, "I took one from the tens."],
      [72, 28, "I borrowed 1 from the tens column."],
      [72, 28, "I gave one to the ones place"],
      [52, 38, "I took one from the tens place"],
      [52, 38, "I took one from the tens"],
    ])("on %i - %i, a trade alone is no wrong answer and earns no 1: %s", async (top, bottom, child) => {
      const asks = ["What is 12 minus 8?", `Yes, 12 minus 8 is 4, so write 4 in the ones. What is ${top === 72 ? "6 tens minus 2 tens" : "4 tens minus 3 tens"}?`];
      for (const steps of [["12 minus 8 is 4."], []]) {
        const r = await told(child, { top, bottom, steps, asks });
        expect(r.brief.childAnswer).toEqual({ value: null, verdict: "unknown" });
        for (const x of r.reviewed) expect(x).toMatchObject({ value: null, verdict: "unknown" });
        expect(r.session.done).toEqual(steps.length ? ["ones"] : []);
        expect(r.session.tutor?.childFirst ?? []).not.toContain("tens");
      }
    });

    it.each([
      ["I took one from the tens place, so I got 5", 5],
      ["I took one from the tens, so I got 5", 5],
      ["I borrowed one from the tens column, so I got 5 tens", 5],
      ["I took one from the tens place, so I got 1", 1],
      ["I took one from the tens place, so I got 1 in the tens", 1],
      ["I got 1 in the tens place", 1],
    ])("a wrong tens result is the wrong answer, with no praise or credit: %s", async (child, value) => {
      const r = await told(child);
      expect(r.brief.childAnswer).toEqual({ value, verdict: "wrong" });
      expect(r.said).not.toContain("that's right");
      expect(r.session.done).toEqual(["ones"]);
    });

    it.each([
      "I took one from the tens place, so I think I got 4",
      "I took one from the tens place, so I got 4?",
      "I took one from the tens place, so I got 4 in the ones",
      "I took one from the tens place, so now it's 6",
      "I took one from the ones place, so I got 4",
    ])("an unsure, wrong-column or partway result stays unjudged: %s", async (child) => {
      const r = await told(child);
      expect(r.brief.childAnswer).toEqual({ value: null, verdict: "unknown" });
      expect(r.session.done).toEqual(["ones"]);
    });

    it("a trade the question does not have is still the wrong answer", async () => {
      const r = await told("I took one from the tens place, so I got 4", { top: 97, bottom: 52, steps: ["7 minus 2 is 5."], asks: ["What is 7 minus 2?", "Yes, 7 minus 2 is 5, so write 5 in the ones. What is 9 tens minus 5 tens?"] });
      expect(r.brief.childAnswer).toEqual({ value: 1, verdict: "wrong" });
      expect(r.session.done).toEqual(["ones"]);
    });

    const hinted = (hint: string) => told("6 minus 2 is 4.", {
      chat: false,
      steps: ["12 minus 8 is 4.", "Can you give me a hint?"],
      asks: ["We trade 1 ten for 10 ones. What is 12 minus 8?", "Yes, 12 minus 8 is 4, so write 4 in the ones. What is 6 tens minus 2 tens?", `${hint} What is 6 tens minus 2 tens?`, "Yes, 6 tens minus 2 tens is 4 tens, so write 4 in the tens. What is the whole answer?"],
    });

    const inOneMessage = (hint: string) => told("6 minus 2 is 4.", {
      chat: false,
      asks: ["We trade 1 ten for 10 ones. What is 12 minus 8?", `Yes, 12 minus 8 is 4, so write 4 in the ones. ${hint} What is 6 tens minus 2 tens?`, "Yes, 6 tens minus 2 tens is 4 tens, so write 4 in the tens. What is the whole answer?"],
    });
    const ownAfter = async (hint: string) => {
      const both = [await hinted(hint), await inOneMessage(hint)];
      for (const r of both) {
        expect(r.session.turns.some((t) => t.speaker === "maya" && t.text.includes(`${hint} What is 6 tens`))).toBe(true);
        expect(r.session.done).toEqual(["ones", "tens"]);
        expect(r.digits).toMatchObject([{ value: "4", target: { column: "ones" } }, { value: "4", target: { column: "tens" } }]);
      }
      return both.map((r) => r.session.tutor?.childFirst);
    };

    it.each([
      "1 ten is 10 ones, and the number stays the same.",
      "We trade a ten for ten ones. The value stays the same.",
      "The number is still the same after regrouping.",
      "Trading a ten keeps the same value.",
      "The total stays the same.",
      "1 ten is the same as 10 ones.",
      "When we trade from the tens, the number 72 stays the same.",
      "One ten is the same as ten ones.",
      "10 ones is the same as 1 ten.",
      "Ten ones is the same as one ten.",
      "6 tens and 12 ones is the same as 72.",
      "7 tens and 2 ones is the same as 6 tens and 12 ones.",
      "72 is still the same number.",
      "When we trade 1 ten for 10 ones, the value stays the same.",
      "Every time we trade, the total stays the same.",
      "Trading a ten for ten ones keeps the same value.",
      "Trading from the tens column keeps the same value.",
      "Use the same method.",
      "Trading changes both columns, but the total stays the same.",
      "When we regroup both columns, the number stays the same.",
      "The number stays the same when we regroup both columns.",
      "When we trade in both columns, the total stays the same.",
      "Both ways work because the number stays the same.",
      "The total stays the same, in all.",
      "When we trade a ten for ones, the total stays the same.",
      "Trading a ten for ones keeps the same value.",
      "When we put 10 in the ones, the total stays the same.",
      "We changed both groups, but the total stays the same.",
      "Both ways are fine. The number stays the same.",
      "Trading changes both places, but the value stays the same.",
    ])("a hint that a trade keeps the number gives no digit, alone or after the ones: %s", async (hint) => {
      expect(await ownAfter(hint)).toEqual([["ones", "tens"], ["ones", "tens"]]);
    });

    it.each([
      "The value stays the same, and the two digits are the same.",
      "The number stays the same, and the tens digit is the same.",
      "The number is the same.",
      "The number stays the same in the tens.",
      "For the tens, the number stays the same.",
      "For the ones and the tens, the number stays the same.",
      "The number stays the same for both.",
      "The tens number stays the same.",
      "Both numbers stay the same.",
      "For both digits, the number stays the same.",
      "For both columns, the number stays the same.",
      "For both, the value stays the same.",
      "In each column, the number stays the same.",
      "For the next one, the number stays the same.",
      "The number stays the same in every column.",
      "The number stays the same, so both digits are the same.",
      "The tens column keeps the same value.",
      "The tens column keeps the number the same.",
      "After trading, the tens column still keeps the same value.",
      "For the tens, it keeps the same value.",
      "Trading keeps the same value in both columns.",
      "One ten is the same as ten ones, and the tens digit is the same.",
      "The tens digit is the same as the ones, and 1 ten is the same as 10 ones.",
      "In both columns, the number stays the same.",
      "The number stays the same, in all columns.",
      "The trade is done and the tens column keeps the same value.",
      "The total stays the same, and both digits are the same.",
      "It is 4 in both columns.",
      "Trading changes both columns, and both digits are the same.",
      "Trading changes both columns, but it is 4 in both columns.",
      "Trading a ten for ones keeps the same value in both columns.",
      "When we trade a ten for ones, the number stays the same for both.",
      "When we trade a ten for ones, the tens digit is the same.",
      "When we trade a ten, for the tens the number stays the same.",
      "When we put 10 in the ones, the number stays the same in the tens.",
      "When we put 4 in the ones, the number stays the same.",
      "It is 4 in both places.",
      "Change both columns to 4.",
      "We changed both groups to 4.",
      "Trading changes both places, but it is 4 in both places.",
      "Trading changes both places, and both digits are the same.",
      "Both ways are fine, and both digits are the same.",
    ])("control: a hint that shares the digit still gives the tens, alone or after the ones: %s", async (hint) => {
      expect(await ownAfter(hint)).toEqual([["ones"], ["ones"]]);
    });

    it.each([
      "Trading changes both columns. Write it in both columns.",
      "We changed both groups. Write it in both groups.",
      "Both ways are fine. Write it in both places.",
    ])("control: a neutral phrase does not hide a digit to write in both: %s", async (hint) => {
      expect((await inOneMessage(hint)).session.tutor?.childFirst).toEqual(["ones"]);
    });

    it.each([
      "I took one from the tens place, so I got 5 tens?",
      "I took one from the tens place, so I got 5 in the tens?",
      "I took one from the tens place, so I think I got 5 tens",
      "I took one from the tens place, so I got 5?",
    ])("an unsure wrong tens result is not judged: %s", async (child) => {
      const r = await told(child);
      expect(r.brief.childAnswer).toEqual({ value: null, verdict: "unknown" });
      expect(r.session.done).toEqual(["ones"]);
    });

    it.each(["I took one from the tens place, so I got 5 tens", "I took one from the tens place, so I got 5 in the tens. What is next?"])("control: a sure wrong tens result is still wrong: %s", async (child) => {
      expect((await told(child)).brief.childAnswer).toEqual({ value: 5, verdict: "wrong" });
    });

    describe.each<[string, { top?: number; bottom?: number; steps: string[]; asks?: string[] }, string[], string, string[], string[]]>([
      ["the ones in 72 - 28", { steps: [] }, ["tens place", "tens column", "tens"], "ones", [], ["ones"]],
      ["the tens in 724 - 281", { top: 724, bottom: 281, steps: ["4 minus 1 is 3."], asks: ["What is 4 minus 1?", "Yes, 4 minus 1 is 3, so write 3 in the ones. What is 12 tens minus 8 tens?"] }, ["hundreds place", "hundreds"], "tens", ["ones"], ["ones", "tens"]],
    ])("asked %s, the column that gets the trade", (_name, options, from, to, before, after) => {
      const trades = [...from.map((x) => `I took one from the ${x}`), `I gave one to the ${to}`, `I took one from the ${from.at(-1)} and gave it to the ${to}`];

      it.each(trades)("%s, so I got 5 is wrong and earns nothing", async (trade) => {
        const r = await told(`${trade}, so I got 5`, options);
        expect(r.brief.childAnswer).toEqual({ value: 5, verdict: "wrong" });
        expect(r.said).not.toContain("that's right");
        expect(r.session.done).toEqual(before);
      });

      it.each(trades)("%s, so I got 4 is right and earns that column only", async (trade) => {
        const r = await told(`${trade}, so I got 4`, options);
        expect(r.brief.childAnswer).toEqual({ value: 4, verdict: "right" });
        expect(r.session.done).toEqual(after);
        expect(r.session.tutor?.childFirst).toEqual(after);
      });

      it.each(trades.flatMap((x) => [x, `${x}, so I got 5?`, `${x}, so I think I got 5`, `${x}, so I got 4?`]))("%s is not judged", async (child) => {
        const r = await told(child, options);
        expect(r.brief.childAnswer).toEqual({ value: null, verdict: "unknown" });
        expect(r.session.done).toEqual(before);
      });
    });

    it("asked the ones, a result named as the tens earns no ones", async () => {
      const wrong = await told("I took one from the tens place, so I got 5 tens", { steps: [] });
      expect(wrong.brief.childAnswer).toEqual({ value: 5, verdict: "wrong" });
      expect(wrong.session.done).toEqual([]);
      const tens = await told("I took one from the tens place, so I got 4 tens", { steps: [] });
      expect(tens.brief.childAnswer?.verdict).toBe("unknown");
      expect(tens.session.done).toEqual([]);
      const unsure = await told("I took one from the tens place, so I got 5 tens?", { steps: [] });
      expect(unsure.brief.childAnswer).toEqual({ value: null, verdict: "unknown" });
    });

    it("asked the ones, a result named as the ones is read there", async () => {
      expect((await told("I took one from the tens place, so I got 5 in the ones", { steps: [] })).brief.childAnswer).toEqual({ value: 5, verdict: "wrong" });
      const right = await told("I took one from the tens place, so I got 4 in the ones", { steps: [] });
      expect(right.brief.childAnswer).toEqual({ value: 4, verdict: "right" });
      expect(right.session.done).toEqual(["ones"]);
    });

    it("a trade told after the right final answer does not take it back", async () => {
      const r = await told("I took one from the tens place", { steps: ["The answer is 44."], asks: ["What is 12 minus 8?", "Yes, 44. How did you get the tens?"] });
      expect(r.session.solved).toBe("child");
    });
  });

  it("a zero said after the trade is the tens", async () => {
    expect(await next(41, 38, "I gave one to the ones, so I got 0")).toMatchObject({ done: ["ones", "tens"], verdict: "right" });
  });

  it.each([
    [52, 38, "I gave one to the ones"],
    [52, 38, "I put 1 ten in the ones"],
    [52, 38, "I took one from the tens"],
    [52, 38, "I took one from the tens column"],
    [52, 38, "I gave 1 ten to the ones column"],
    [72, 28, "I gave 1 ten to the ones column, so I got 4 in the ones"],
    [72, 28, "I took one from the ones column, so I got 4"],
    [32, 19, "I borrowed one from the tens"],
    [52, 38, "I gave one to the ones, so I got 1 in the ones"],
    [72, 28, "I gave one to the ones, so I got 4 in the ones"],
    [72, 28, "I gave one to the ones, so I got 4 ones"],
    [72, 28, "I gave one to the ones, so I got 4 in the hundreds"],
    [72, 28, "I gave one to the ones, so 12 minus 8 is 4"],
    [72, 28, "I gave two to the ones, so I got 4"],
    [72, 28, "I took one from the ones, so I got 4"],
    [72, 28, "I did not give one to the ones, so I got 4"],
    [72, 28, "I gave one to the ones, so I got 5"],
    [72, 28, "I gave one to the ones, so I got 4, no, 5"],
    [72, 28, "I gave one to the ones, so I got 4?"],
  ])("on %i - %i, %s is no tens answer and draws nothing", async (top, bottom, child) => {
    const r = await next(top, bottom, child);
    expect(r).toMatchObject({ done: ["ones"], digits: [] });
    expect(r.verdict).not.toBe("right");
    expect(r.childFirst ?? []).not.toContain("tens");
  });

  it.each([
    [30, 19, "I gave one to the ones, and I got one there"],
    [72, 28, "I gave one to the ones, so I got 4 there"],
    [97, 52, "I gave one to the ones, so I got 4"],
    [72, 28, "I gave one to the hundreds, so I got 4"],
    [72, 28, "I gave one to the ones, so I think I got 4"],
    [72, 28, "I gave one to the ones, so my friend got 4"],
  ])("on %i - %i, an unclear place, trade or speaker gets no credit: %s", async (top, bottom, child) => {
    const r = await next(top, bottom, child);
    expect(r).toMatchObject({ done: ["ones"], verdict: "unknown" });
    expect(r.childFirst ?? []).not.toContain("tens");
  });

  it("control: a trade from the hundreds told before the tens answer keeps its credit", async () => {
    expect(await next(724, 281, "I took one from the hundreds, so it's 4")).toMatchObject({ done: ["ones", "tens"], verdict: "right" });
  });

  it.each(["four minus three is one", "I did four minus three and got one."])("control: a tens result said as a word still draws: %s", async (child) => {
    expect((await next(47, 34, child)).digits).toMatchObject([{ value: "1", target: { column: "tens" } }]);
  });

  it.each([
    [96, 52, "6 minus 2 is 4."],
    [96, 52, "six take away two is four"],
    [96, 52, "I did 6 minus 2 and got 4"],
    [96, 52, "6 minus 2, that's 4."],
    [96, 52, "6 minus 2 is 4, so I wrote 4"],
    [96, 52, "6 minus 2 is 4. I wrote down 4."],
    [96, 52, "6 minus 2 is 4, so 4."],
    [96, 52, "6 minus 2 is 4, so I got 4"],
    [96, 52, "6 minus 2 is 4, so that's 4"],
    [96, 52, "6 minus 2 is 4, so I wrote 4 and moved to the tens"],
    [96, 52, "The ones, four"],
    [97, 52, "For the ones, I got 4"],
    [96, 52, "I got 4 in the ones."],
    [96, 52, "The ones is 4."],
    [96, 52, "For the ones, I got 4."],
    [96, 52, "I did 6 ones minus 2 ones and got 4."],
    [98, 54, "8 minus 4 is 4"],
    [98, 54, "eight minus four is four"],
    [98, 54, "8 minus 4 is 4, so I wrote 4 in the ones."],
    [95, 51, "five minus one is four"],
    [95, 51, "I did five minus one and got four."],
    [90, 46, "ten minus six is four"],
    [54, 43, "four minus three is one"],
    [52, 41, "2 minus 1 is one"],
    [52, 41, "2 minus 1 is one, so I wrote one"],
    [96, 52, "I did the ones and got 4"],
    [96, 52, "I did the ones. I got 4."],
    [96, 52, "I finished the ones, um, and got 4"],
    [97, 52, "I did the ones and got 4"],
    [52, 41, "I did the ones and got one"],
    [96, 52, "6 minus 2 is 4, I got 4"],
    [96, 52, "6 minus 2 is 4, um, it's 4"],
    [96, 52, "6 minus 2 is 4, before the tens I wrote 4"],
    [96, 52, "6 minus 2 is 4, before 9 minus 5 I wrote 4"],
    [96, 52, "I wrote 4 before the tens"],
    [96, 52, "6 minus 2 is 4, no wait, I got 4"],
    [96, 52, "I did the ones and got 5, no, I got 4"],
    [96, 52, "I did the ones and got 6, no, 5, no, 4"],
    [96, 52, "The ones is five... no wait... it's four"],
    [96, 52, "I got 5 in the ones, no, I got 4"],
    [97, 52, "7 minus 2 is 5, no, I wrote 4"],
    [52, 41, "I did the ones and got two, no, I got one"],
    [96, 52, "The ones, four, so I wrote four"],
    [96, 52, "The ones, four, so I wrote four and moved to the tens"],
    [96, 52, "The ones, four, so I put four"],
    [96, 52, "The ones, four, so I got four"],
    [96, 52, "The ones is four, so I wrote four"],
    [96, 52, "I did the ones and got 5, no, 4 instead"],
    [96, 52, "I did the ones and got 5, no, four instead."],
    [96, 52, "4 in the ones, so I wrote 4"],
    [96, 52, "I got 4 in the ones, so I put 4"],
    [96, 52, "I got four in the ones, so I wrote four"],
    [96, 52, "I wrote four in the ones, so I got four"],
    [96, 52, "4 for the ones, so I wrote 4"],
    [96, 52, "4 in the ones, so I wrote 4 and moved to the tens"],
    [96, 52, "I got 5 in the ones, no, 4, so I wrote 4"],
    [52, 41, "one in the ones column, so I wrote one"],
    [96, 52, "I took 2 from the ones and got 4"],
    [96, 52, "I got 5 in the ones, so I wrote 4"],
    [72, 28, "I got 10 in the ones, so I wrote 4"],
    [96, 52, "The hundreds, 4"],
  ])("on %i - %i, %s again credits nothing and draws no tens digit", async (top, bottom, child) => {
    const r = await next(top, bottom, child);
    expect(r).toMatchObject({ done: ["ones"], verdict: "unknown", digits: [] });
    expect(r.childFirst ?? []).not.toContain("tens");
  });

  it.each([
    [96, 52, "9 minus 5 is 4."],
    [96, 52, "4"],
    [72, 28, "6 minus 2 is 4."],
    [72, 28, "I gave one to the ones, so I got 4"],
    [97, 52, "9 minus 5 is 4."],
  ])("on %i - %i, Maya's yes to the ones does not take the child's own tens: %s", async (top, bottom, child) => {
    const r = await next(top, bottom, child);
    expect(r.before.tutor?.childFirst).toEqual(["ones"]);
    expect(r.childFirst).toEqual(["ones", "tens"]);
  });

  it.each(["4", "I got 4.", "6 minus 2 is 4, so I wrote 4"])("the first ones answer is never the tens too: %s", async (ones) => {
    const r = await next(96, 52, "6 minus 2 is 4.", ones);
    expect(r.before.tutor?.childFirst).toEqual(["ones"]);
    expect(r).toMatchObject({ done: ["ones"], childFirst: ["ones"] });
  });

  it("one answer for the tens is not the hundreds too", async () => {
    const r = await next(724, 281, "I took one from the hundreds, so it's 4");
    expect(r.childFirst).toEqual(["ones", "tens"]);
  });

  const ownsTens = (before: Session, change: (s: Session) => void, child = "9 minus 5 is 4.") => {
    const s = structuredClone(before);
    change(s);
    return step(s, { type: "child_turn", at: s.now! + 500, text: child }).session.tutor?.childFirst?.includes("tens") ?? false;
  };
  const mayaSays = (text: string) => (s: Session) => { s.turns.findLast((t) => t.speaker === "maya")!.text = text; };

  it.each([
    "Yes, 6 minus 2 is 4, so write 4 in the ones. What is 9 tens minus 5 tens?",
    "Yes, 6 ones minus 2 ones is 4 ones. What is 9 tens minus 5 tens?",
    "Yes, the ones digit is 4. What is 9 tens minus 5 tens?",
  ])("control: the tens stay the child's own after %s", async (text) => {
    expect(ownsTens((await next(96, 52, "4")).before, mayaSays(text))).toBe(true);
  });

  it.each([
    "Yes, 4. 9 tens minus 5 tens is 4 tens. What is 9 tens minus 5 tens?",
    "Yes, write 4 in the ones. Write 4 in the tens. What is 9 tens minus 5 tens?",
    "Yes, write 4 in the ones and in the tens. What is 9 tens minus 5 tens?",
    "Yes, 6 minus 2 is 4. The tens digit is the same. What is 9 tens minus 5 tens?",
    "Yes, the tens and ones are 4. What is 9 tens minus 5 tens?",
    "Yes, 6 minus 2 is 4. 9 minus 5 is 4. What is 9 tens minus 5 tens?",
    "Yes, 6 minus 2 is 4. The answer is 44. What is 9 tens minus 5 tens?",
    "Yes, it is 4. What is 9 tens minus 5 tens?",
  ])("Maya gave the tens, or may have: %s", async (text) => {
    expect(ownsTens((await next(96, 52, "4")).before, mayaSays(text))).toBe(false);
  });

  it.each(["note:9 − 5 = 4", "note:4 tens", "note:44", "digit:tens"])("the board gave the tens: %s", async (key) => {
    const { before } = await next(96, 52, "4");
    expect(ownsTens(before, () => {})).toBe(true);
    expect(ownsTens(before, (s) => { s.tutor!.drawn.push(key); })).toBe(false);
  });

  async function afterHint(hint: string, yes = "Yes, 6 minus 2 is 4, so write 4 in the ones.") {
    const pkg = structuredClone(SUBTRACT) as OperationPackage;
    pkg.operation = { kind: "subtract", operands: [96, 52] };
    pkg.steps = workedSteps(pkg.operation);
    pkg.answer = { ...pkg.answer, value: { type: "number", value: 44 } };
    pkg.text = "96 − 52 = ?";
    const ask = "What is 9 tens minus 5 tens?";
    const says = ["What is 6 minus 2?", `${yes} ${ask}`, hint.endsWith("?") ? hint : `${hint} ${ask}`, "What is the whole answer?"];
    const { s } = session(pkg, (_brief, n) => reply(says[n], "guide"));
    await s.start();
    for (const child of ["I don't know how to start.", "6 minus 2 is 4.", "Can you give me a hint?", "9 minus 5 is 4."]) {
      const out = await s.child(child);
      s.boardFates(out.board.map((x) => ({ batchId: x.transactionId, fate: "shown" as const })));
    }
    expect(s.session.turns.filter((t) => t.speaker === "maya").map((t) => t.text).slice(1)).toEqual(says);
    expect(s.session.done).toEqual(["ones", "tens"]);
    return s.session.tutor?.childFirst;
  }

  it.each([
    "Both digits are the same.",
    "The tens digit is the same.",
    "Write the same digit again.",
    "Both digits match.",
    "So is 9 minus 5.",
    "The tens digit is 4.",
  ])("a later hint gave the tens, so the step is done but not the child's own: %s", async (hint) => {
    expect(await afterHint(hint)).toEqual(["ones"]);
  });

  async function afterTensHint(hint: string) {
    const pkg = structuredClone(SUBTRACT) as OperationPackage;
    pkg.operation = { kind: "subtract", operands: [965, 521] };
    pkg.steps = workedSteps(pkg.operation);
    pkg.answer = { ...pkg.answer, value: { type: "number", value: 444 } };
    pkg.text = "965 − 521 = ?";
    const ask = "What is 6 tens minus 2 tens?";
    const says = ["What is 5 minus 1?", `Yes, 5 minus 1 is 4, so write 4 in the ones. ${ask}`, hint.endsWith("?") ? hint : `${hint} ${ask}`, "That's right. What is 9 hundreds minus 5 hundreds?", "What is the whole answer?"];
    const { s } = session(pkg, (_brief, n) => reply(says[n], "guide"));
    await s.start();
    for (const child of ["I don't know how to start.", "5 minus 1 is 4.", "Can you give me a hint?", "6 minus 2 is 4.", "9 minus 5 is 4."]) {
      const out = await s.child(child);
      s.boardFates(out.board.map((x) => ({ batchId: x.transactionId, fate: "shown" as const })));
    }
    expect(s.session.turns.filter((t) => t.speaker === "maya").map((t) => t.text).slice(1)).toEqual(says);
    expect(s.session.done).toEqual(["ones", "tens", "hundreds"]);
    return s.session.tutor?.childFirst;
  }

  it.each([
    ["The tens digit is the same as the ones.", ["ones", "hundreds"]],
    ["The ones and tens are the same.", ["ones", "hundreds"]],
    ["The tens digit is the same.", ["ones", "hundreds"]],
    ["The same digit goes in the tens.", ["ones", "hundreds"]],
    ["The tens digit is the same as the ones, so what is 6 tens minus 2 tens?", ["ones", "hundreds"]],
    ["The hundreds digit is the same as the ones.", ["ones", "tens"]],
    ["All three digits are the same.", ["ones"]],
    ["All the digits are the same as the ones.", ["ones"]],
    ["The digits are the same, so what is 6 tens minus 2 tens?", ["ones"]],
    ["When we trade a ten for ones, the total stays the same.", ["ones", "tens", "hundreds"]],
    ["Trading a ten for ones keeps the same value.", ["ones", "tens", "hundreds"]],
    ["When we put 10 in the ones, the total stays the same.", ["ones", "tens", "hundreds"]],
    ["Trading changes both columns, but the total stays the same.", ["ones", "tens", "hundreds"]],
    ["Use the same method.", ["ones", "tens", "hundreds"]],
    ["Use the same approach.", ["ones", "tens", "hundreds"]],
    ["Let's do the same thing again.", ["ones", "tens", "hundreds"]],
    ["What is 6 tens minus 2 tens?", ["ones", "tens", "hundreds"]],
  ])("a shared-digit hint takes only the columns it names: %s", async (hint, own) => {
    expect(await afterTensHint(hint)).toEqual(own);
  });

  it("a shared-digit hint counts when Maya never said the ones digit", async () => {
    expect(await afterHint("Both digits are the same.", "Yes, that's right.")).toEqual(["ones"]);
  });

  it.each([
    "Use the same method.",
    "Do the same for the tens.",
    "What is 9 minus 5?",
  ])("control: a later hint that gives no digit keeps the child's own tens: %s", async (hint) => {
    expect(await afterHint(hint)).toEqual(["ones", "tens"]);
  });

  it.each([
    ["Yes, 6 minus 2 is 4. So is 9 minus 5.", false],
    ["Yes, 6 minus 2 is 4, and so is 9 tens minus 5 tens.", false],
    ["Yes, 6 minus 2 is 4. So are the tens.", false],
    ["Yes, 4 goes in the ones and in the tens.", false],
    ["Yes, write 4 in the ones. Do the same in the tens.", false],
    ["Yes, 4 goes in the ones. What is 9 tens minus 5 tens?", true],
    ["Yes, the 4 goes in the ones column. What is 9 tens minus 5 tens?", true],
    ["Yes, the 4 stays in the ones. What is 9 tens minus 5 tens?", true],
    ["Yes, 1 ten is 10 ones, and the number stays the same. 4 goes in the ones. What is 9 tens minus 5 tens?", true],
    ["Yes, 4 stays in the ones and in the tens. What is 9 tens minus 5 tens?", false],
    ["Yes, 6 minus 2 is 4. Use the same method. What is 9 tens minus 5 tens?", true],
    ["Yes, 6 minus 2 is 4. So what is 9 tens minus 5 tens?", true],
  ])("after %s the tens are the child's own: %s", async (text, own) => {
    expect(ownsTens((await next(96, 52, "4")).before, mayaSays(text))).toBe(own);
  });

  it("a shared-digit hint counts when the child only copied the ones digit", async () => {
    const { before } = await next(96, 52, "4");
    const copied = (text: string) => ownsTens(before, (s) => {
      s.done = [];
      s.passed = ["ones"];
      mayaSays(text)(s);
    });
    expect(copied("Both digits are the same. What is 9 tens minus 5 tens?")).toBe(false);
    expect(copied("Use the same method. What is 9 tens minus 5 tens?")).toBe(true);
  });

  it("a shared-digit note on the board gives the tens", async () => {
    const { before } = await next(96, 52, "4");
    expect(ownsTens(before, (s) => { s.tutor!.drawn.push("note:Same digit"); })).toBe(false);
    expect(ownsTens(before, (s) => { s.tutor!.drawn.push("note:Same method"); })).toBe(true);
  });

  it("control: a shared-digit hint takes nothing before a matching digit is known", async () => {
    const { before } = await next(724, 281, "4");
    expect(ownsTens(before, mayaSays("Yes, 3 in the ones. Two digits are the same. What is 12 tens minus 8 tens?"), "12 minus 8 is 4.")).toBe(true);
  });

  it("the same sum in both columns stays given once Maya says it", async () => {
    const { before } = await next(66, 22, "4");
    expect(ownsTens(before, () => {}, "6 minus 2 is 4.")).toBe(false);
  });
});
