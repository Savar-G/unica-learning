import { describe, expect, it } from "vitest";
import { workedSteps, type OperationPackage } from "@/lib/question-package";
import { liveInstructions, liveSession } from "@/lib/maya-live";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { turnBrief } from "@/lib/maya-model";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { createTextSession } from "@/lib/maya-text";
import { childAnswerOf, createSession, mathReviewInput, step, type Session } from "./session";
import { tutorBrief } from "./tutor-prompt";

const num = (value: number) => ({ type: "number" as const, value });
function sum(kind: "add" | "subtract", a: number, b: number): OperationPackage {
  const operation = { kind, operands: [a, b] as [number, number] }, value = kind === "add" ? a + b : a - b;
  const base = SAMPLE_PACKAGES[kind === "add" ? "add-27-39" : "subtract-52-28"];
  return {
    ...base, id: `${kind}-${a}-${b}`, text: `${a} ${kind === "add" ? "+" : "-"} ${b} = ?`, operation, answer: { value: num(value), accepted: [], unit: null }, steps: workedSteps(operation),
    wrongAnswers: [{ value: num(value + 10), cause: "O3", description: "Gives a different result.", step: null }],
  } as OperationPackage;
}
const SUB = SAMPLE_PACKAGES["subtract-52-28"] as OperationPackage;
const FINAL = "The child just said the right final answer.";

function asked(pkg: OperationPackage, question: string, text: string): Session {
  let s = step(createSession({ callId: "any-step", package: pkg, tutor: true, conversational: true }), { type: "start", at: 0 }).session;
  s = step(s, { type: "live_reply", at: 1, text: question }).session;
  return step(s, { type: "child_turn", at: 2, text }).session;
}
const verdict = (s: Session) => childAnswerOf(s, (x) => x)?.verdict;
const solved = (s: Session) => step(s, { type: "live_heard", at: 3 }).session.solved;

describe("the right whole answer counts, whatever step Maya had asked about", () => {
  it.each([
    [SUB, "What is 4 tens minus 2 tens?", "24"], [SUB, "What is 4 tens minus 2 tens?", "it's 24"], [SUB, "What is 12 minus 8?", "I got 24."],
    [SAMPLE_PACKAGES["add-27-39"], "What is 1 plus 2 plus 3?", "66"], [sum("subtract", 84, 42), "What is 8 tens minus 4 tens?", "42"], [sum("subtract", 30, 18), "What is 10 minus 8?", "12"],
  ] as [OperationPackage, string, string][])("%# asked a step, the child gives the whole answer", (pkg, question, text) => {
    const s = asked(pkg, question, text);
    expect(verdict(s)).toBe("right");
    expect(solved(s)).toBe("child");
    expect(mathReviewInput(s, "Not quite.").childAnswer?.verdict).toBe("right");
    const brief = tutorBrief(s);
    expect(brief.asked).toBeNull();
    expect(brief.notes.join(" ")).toContain(FINAL);
  });

  it("asks how they got it when the number is also another step's number", () => {
    const pkg = sum("subtract", 52, 48);
    const s = asked(pkg, "What is 4 tens minus 4 tens?", "4");
    expect(verdict(s)).toBe("right");
    expect(tutorBrief(s).notes.join(" ")).toContain("ask once how they got it");
    expect(tutorBrief(s).notes.join(" ")).not.toContain(FINAL);
    expect(tutorBrief(asked(pkg, "What is 4 tens minus 4 tens?", "the answer is 4")).notes.join(" ")).toContain(FINAL);
  });

  it("still sends a number from another step back to the question", () => {
    const s = asked(SUB, "What is 4 tens minus 2 tens?", "4");
    expect(verdict(s)).toBe("wrong");
    expect(solved(s)).toBeNull();
    expect(tutorBrief(s).asked).toMatchObject({ fits: "another", another: "the ones step (12 − 8 = 4)" });
  });

  it("does not take a guess or a question as the answer", () => {
    for (const text of ["maybe 24?", "is it 24", "24?"]) {
      const s = asked(SUB, "What is 4 tens minus 2 tens?", text);
      expect(verdict(s), text).toBe("unknown");
      expect(solved(s), text).toBeNull();
    }
  });

  it("never accepts a wrong number, for any step question", () => {
    for (const [pkg, answer, questions] of [
      [SUB, 24, [["What is 12 minus 8?", 4], ["What is 4 tens minus 2 tens?", 2], ["What is 52 minus 28?", 24]]],
      [SAMPLE_PACKAGES["add-27-39"], 66, [["What is 7 plus 9?", 16], ["What is 1 plus 2 plus 3?", 6], ["What is 27 plus 39?", 66]]],
      [sum("subtract", 52, 48), 4, [["What is 12 minus 8?", 4], ["What is 4 tens minus 4 tens?", 0]]],
    ] as [OperationPackage, number, [string, number][]][]) for (const [question, value] of questions) for (let n = 0; n <= 120; n++) {
      if (n === answer || n === value) continue;
      const s = asked(pkg, question, String(n));
      expect(verdict(s), `${pkg.text} ${question} ${n}`).toBe("wrong");
      expect(solved(s), `${pkg.text} ${question} ${n}`).toBeNull();
    }
  }, 60_000);
});

describe("what Maya can say then", () => {
  const run = async (channel: "chat" | undefined, say: string, child = "24", help = "Hi.") => {
    let now = Date.UTC(2026, 11, 26);
    const model = conversationalFake({ answer: (_, i) => reply(i === 0 ? "What is 4 tens minus 2 tens?" : say, "guide") });
    const s = createTextSession({ callId: "any-step", package: SUB, tutor: true, ...(channel ? { channel } : {}), clock: () => (now += 100), model, mathReviewer: fakeMathReviewer(), reviewer: fakeTalkReviewer() });
    await s.start();
    await s.child(help);
    return { said: (await s.child(child)).say.join(" "), session: s.session };
  };

  it.each([["typed chat", "chat"], ["the classic voice", undefined]] as const)("%s says it is right and never Not quite", async (_, channel) => {
    const refused = await run(channel, "Not quite. 24 is the whole answer, but that is later. What is 4 tens minus 2 tens?");
    expect(refused.said).not.toMatch(/not quite|later/i);
    expect(refused.said).toContain("Do you want to try another one?");
    const right = await run(channel, "52 minus 28 is 24. You took away both places. Do you want to try another one?");
    expect(right.said).toContain("52 minus 28 is 24. You took away both places.");
    expect(right.session).toMatchObject({ solved: "child", lastResult: "right" });
    expect((await run(channel, "Yes, that's right! What is 4 tens minus 2 tens?", "34")).said).not.toContain("that's right");
  });

  it("the live voice is told it is the whole answer, and not that it is wrong", async () => {
    let now = Date.UTC(2026, 11, 26);
    const model = { id: "idle", promptVersion: "none", output: 3 as const, propose: async () => { throw new Error("not asked"); } };
    const options = { callId: "44444444-4444-4444-8444-444444444444", package: SUB, model, clock: () => (now += 500), runner: "text" as const, tutor: true, childName: "Robin", grade: 5 };
    const start = async () => {
      const live = liveSession({ ...options, resume: await createTextSession(options).saved(), checker: "checker" });
      await live.start();
      live.say("What is 4 tens minus 2 tens?");
      return live;
    };
    const live = await start();
    const notes = live.hear("24").notes.join(" ");
    expect(notes).toMatch(/right whole answer now/);
    expect(notes).not.toMatch(/it is wrong/);
    expect(notes).toContain("Tell them it is right, if you have not yet.");
    expect(live.session).toMatchObject({ solved: "child", assistance: ["hint"] });
    expect(liveInstructions(live.session)).toContain('When they give 24 as their answer, even by itself, or when you had only asked about one step, that is the right answer to the whole question, not a guess. Begin your reply with "That\'s right".');
    expect(liveInstructions(live.session)).toContain('This is only for that number: when a lone number is wrong, still ask "What makes you think so?" before you say anything about it.');
    const other = await start();
    expect(other.hear("34").notes.join(" ")).not.toMatch(/right whole answer now/);
    expect(other.session.solved).toBeNull();
  });
});

describe("a fraction question, right after an easier example", () => {
  const pkg = SAMPLE_PACKAGES["add-fractions-3-4-1-8"] as OperationPackage;
  const after = (text: string) => {
    const s = step(createSession({ callId: "example", package: pkg }), { type: "start", at: 0 }).session;
    const shown: Session = { ...s, state: "MODEL_EXAMPLE", exampleShown: pkg.easierExample.steps.length, exampleIntroduced: true };
    return turnBrief(step(shown, { type: "child_turn", at: 1, text }).session).notes.join(" ");
  };
  const ACCEPT = "say first that it is right", BACK = "hand our question back now";

  it("tells her to accept the right answer, not to hand the question back", () => {
    for (const text of ["7/8", "it's 7/8", "the answer is 7/8"]) {
      expect(after(text), text).toContain(ACCEPT);
      expect(after(text), text).not.toContain(BACK);
    }
  });

  it("still hands the question back for anything else", () => {
    for (const text of ["okay", "4/12", "5/8", "6/8", "is it 7/8?"]) {
      expect(after(text), text).not.toContain(ACCEPT);
      expect(after(text), text).toContain(BACK);
    }
  });
});
