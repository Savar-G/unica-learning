import { describe, expect, it } from "vitest";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { mathFacts, mathNeed, mathReviewInput, memoryWordingHistoryStore, type MathReviewInput, type MathReviewResult } from "@/lib/maya";
import { mayaCalls } from "@/lib/maya-call";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { createTextSession } from "@/lib/maya-text";
import type { OperationPackage } from "@/lib/question-package";

const FRACTION = SAMPLE_PACKAGES["add-fractions-3-4-1-8"] as OperationPackage;
const COLUMN = SAMPLE_PACKAGES["subtract-52-28"] as OperationPackage;
const P = "00000000-0000-4000-8000-0000000000aa", C = "00000000-0000-4000-8000-0000000000bb", W = "00000000-0000-4000-8000-0000000000cc";
const right = (numerator: number, denominator: number, step: string) => ({ value: { type: "fraction", numerator, denominator }, step, problem: "target", verdict: "right" });
const FALSE: MathReviewResult = { verdict: "false", reason: "the test calls this false" };
const FINE_THEN = "The pieces are different sizes. What do you notice about 4 and 8?";
const guide = (say: string) => reply(say, "guide", { step: "common" });

async function turn(say: string, options: { math?: Parameters<typeof fakeMathReviewer>[0]; noReviewer?: boolean; stream?: boolean; pkg?: OperationPackage; child?: string; out?: unknown; limit?: number } = {}) {
  const parts: string[] = [];
  const math = fakeMathReviewer(options.math);
  const session = createTextSession({
    callId: "maths-check", package: options.pkg ?? FRACTION, clock: () => 10_000, random: 3, childName: "Ava", reviewer: fakeTalkReviewer(), mathReviewer: options.noReviewer ? null : math,
    ...(options.limit ? { mathReviewTimeLimitMs: options.limit } : {}),
    model: conversationalFake({ answer: () => options.out ?? guide(say), ...(options.stream ? { stream: { chunk: 7 } } : {}) }),
    ...(options.stream ? { onSayPart: (x: string) => parts.push(x) } : {}),
  });
  await session.start();
  parts.length = 0;
  const out = await session.child(options.child ?? "How do I start?");
  return { said: out.say.join(" "), parts, math, session };
}

describe("a question with no tutor kind gets the maths review", () => {
  it.each([false, true])("sends the question, the steps, the answer and the child's turn (stream %s)", async (stream) => {
    const r = await turn(FINE_THEN, { stream });
    expect(r.said).toBe(FINE_THEN);
    const asked = r.math.requests.find((x) => x.sentence === "The pieces are different sizes.") as MathReviewInput;
    expect(asked.question).toBe(FRACTION.text);
    expect(asked.steps.length).toBeGreaterThan(1);
    expect(asked.steps.every((s) => typeof s.work === "string" && s.work.length > 0)).toBe(true);
    expect(asked.answer).toBe("7/8");
    expect(asked.childTurn).toBe("How do I start?");
  });

  it("tells the reviewer code's own verdict on the child's answer", async () => {
    const r = await turn("", { child: "I got 4/12.", out: reply("4/12 isn't right yet. What do you notice about 4 and 8?", "guide", { step: "common", reading: { answers: [{ ...right(4, 12, "result"), verdict: "wrong" }] } }) });
    expect(r.said).toContain("4/12 isn't right yet.");
    expect(r.math.requests[0].childAnswer).toMatchObject({ value: "4/12", verdict: "wrong", right: "7/8" });
  });

  it.each([false, true])("a first sentence the reviewer calls false is replaced by code's own line (stream %s)", async (stream) => {
    const say = "Fourths are the smaller pieces here. What do you notice about 4 and 8?";
    const r = await turn(say, { stream, math: (x) => (x.sentence.startsWith("Fourths") ? FALSE : { verdict: "true", reason: "all true" }) });
    expect(r.said).not.toContain("Fourths");
    expect(r.said.length).toBeGreaterThan(0);
    expect(r.parts.join(" ")).not.toContain("Fourths");
    expect(JSON.stringify(r.session.trace())).toContain("math: the test calls this false");
  });

  it.each(["throw", "bad_json"] as const)("a review that fails (%s) does not let the sentence through", async (failure) => {
    const r = await turn(FINE_THEN, { math: () => failure });
    expect(r.said).not.toContain("different sizes");
    expect(r.said.length).toBeGreaterThan(0);
  });

  it("a missing reviewer does not let the sentence through", async () => {
    const r = await turn(FINE_THEN, { noReviewer: true, stream: true });
    expect(r.said).not.toContain("different sizes");
    expect(r.parts.join(" ")).not.toContain("different sizes");
  });

  it("a question type with no facts gets only code's own lines", async () => {
    const strange = { ...FRACTION, steps: FRACTION.steps.filter((s) => s.kind === "result") } as OperationPackage;
    expect(mathFacts(strange)).toBeNull();
    const r = await turn(FINE_THEN, { pkg: strange, stream: true });
    expect(r.said).not.toContain("different sizes");
    expect(r.math.requests).toHaveLength(0);
  });

  it("a column sum without the tutor is reviewed too", async () => {
    const r = await turn("There are not enough ones on top for this yet. What do you notice about 2 and 8?", { pkg: COLUMN });
    expect(r.math.requests.map((x) => x.question)).toContain(COLUMN.text);
  });

  it("friendly words with no maths need no maths review", async () => {
    const { session } = await turn(FINE_THEN);
    expect(mathNeed("Thanks for telling me.", session.session)).toBe("none");
    expect(mathNeed("1 whole is the same as 15/14.", session.session)).toBe("review");
    expect(mathReviewInput(session.session, "x").question).toBe(FRACTION.text);
  });
});

describe.each([["chat", false], ["family", true]] as const)("a %s call with the tutor setting off", (kind, voice) => {
  it("still reviews the maths", async () => {
    let id = 0;
    const clock = () => Date.UTC(2026, 11, 26, 16, 0, 0) + id * 1000;
    const math = fakeMathReviewer((x) => (x.sentence.startsWith("Fourths") ? FALSE : { verdict: "true", reason: "all true" }));
    const store = memoryCallStore({ testFamilies: [] });
    const calls = mayaCalls({
      tutorFamilies: false, store, connections: memoryConnectionLog(store, clock), history: memoryWordingHistoryStore(),
      events: learningEvents(memoryLearningEventStore({ children: [{ id: C, parentId: P }], tests: [] })), rebuild: async () => true,
      model: () => conversationalFake({ answer: () => guide("Fourths are the smaller pieces here. What do you notice about 4 and 8?") }), reviewer: () => fakeTalkReviewer(), mathReviewer: () => math,
      isTestFamily: async () => false, canChat: async () => true, canCallVoice: async () => true, alerts: { send: async () => {}, list: async () => [] }, clock,
      newId: () => `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`, seed: () => 3,
    });
    const input = { kind, parentId: P, childId: C, childName: "Ava", grade: 5, startedBy: P, package: { ...FRACTION, ref: { source: "workbook" as const, workbookId: W, page: 1, question: 1 } } };
    const started = voice ? await calls.startVoice(input as never) : await calls.start(input as never);
    if (!started.ok) throw new Error(started.error);
    if (voice) {
      const opened = await calls.openVoice(started.view.id, { speechToText: "fake", voice: "fake" }, "Ava");
      if (!opened.ok) throw new Error(opened.error);
      await opened.call.start();
      await opened.call.child("How do I start?");
      await opened.call.settled();
    } else {
      const answered = await calls.input(started.view.id, started.view.revision, { type: "child", text: "How do I start?" }, "Ava");
      if (!answered.ok) throw new Error(answered.error);
    }
    expect(math.requests.map((x) => x.sentence)).toContain("Fourths are the smaller pieces here.");
    const live = store.rows()[0].live as unknown as { text: { session: { turns: { speaker: string; text: string }[] } } };
    const said = live.text.session.turns.filter((t) => t.speaker === "maya").map((t) => t.text);
    expect(said.length).toBeGreaterThan(1);
    expect(said.join(" ")).not.toContain("Fourths");
  });
});
