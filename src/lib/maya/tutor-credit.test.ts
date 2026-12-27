import { describe, expect, it } from "vitest";
import { createTextSession } from "@/lib/maya-text";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import type { TurnBrief } from "@/lib/maya-model";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { FIXTURES, type FixtureId } from "@/lib/maya-gate/fixtures";
import { learningEvent } from "@/lib/maya";
import { workedSteps, type OperationPackage, type QuestionPackage } from "@/lib/question-package";
import { codeSentences, noteFacts } from "@/lib/maya-call-note";

const SUBTRACT = SAMPLE_PACKAGES["subtract-52-28"];
type Answer = (brief: TurnBrief, call: number) => unknown;

function session(pkg: QuestionPackage, answer: Answer, stream = false) {
  let now = Date.UTC(2026, 10, 15);
  const parts: string[] = [];
  let beforeEnd: string[] = [];
  const model = conversationalFake({
    answer,
    ...(stream ? { stream: { chunk: 7, beforeEnd: async () => { await new Promise((r) => setTimeout(r, 30)); beforeEnd = [...parts]; } } } : {}),
  });
  const s = createTextSession({ callId: "credit-c", package: pkg, model, clock: () => (now += 500), random: 3, tutor: true, mathReviewer: fakeMathReviewer(), reviewer: fakeTalkReviewer(), onSayPart: (x) => parts.push(x) });
  return { s, parts, before: () => beforeEnd };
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
  const same = structuredClone(SUBTRACT) as OperationPackage;
  same.operation = { kind: "subtract", operands: [96, 52] };
  same.steps = workedSteps(same.operation);
  same.answer = { ...same.answer, value: { type: "number", value: 44 } };
  same.text = "96 − 52 = ?";
  const ONES = "Yes, 6 minus 2 is 4, so write 4 in the ones. What is 9 tens minus 5 tens?";
  const TENS = "Yes, 9 tens minus 5 tens is 4 tens, so write 4 in the tens. What is the whole answer?";

  async function next(child: string) {
    const verdicts: unknown[] = [];
    const { s } = session(same, (brief, n) => {
      verdicts.push((brief as unknown as { childAnswer: { verdict: string } | null }).childAnswer?.verdict);
      return reply(n === 0 ? ONES : TENS, "guide");
    });
    await s.start();
    const first = await s.child("6 minus 2 is 4.");
    expect(s.session.done).toEqual(["ones"]);
    s.boardFates(first.board.map((b) => ({ batchId: b.transactionId, fate: "shown" as const })));
    const out = await s.child(child);
    const digits = out.board.flatMap((b) => b.commands).filter((c) => (c as { op?: string }).op === "put");
    return { done: s.session.done, childFirst: s.session.tutor?.childFirst, verdict: verdicts[1], digits };
  }

  it.each(["9 minus 5 is 4.", "4", "4 tens"])("control: %s is the tens, and its digit draws", async (child) => {
    const r = await next(child);
    expect(r).toMatchObject({ done: ["ones", "tens"], verdict: "right" });
    expect(r.digits).toMatchObject([{ value: "4", target: { column: "tens" } }]);
  });

  it.each(["6 minus 2 is 4.", "six take away two is four", "I did 6 minus 2 and got 4", "I got 4 in the ones."])("%s again credits nothing and draws no tens digit", async (child) => {
    const r = await next(child);
    expect(r).toEqual({ done: ["ones"], childFirst: ["ones"], verdict: "unknown", digits: [] });
  });
});
