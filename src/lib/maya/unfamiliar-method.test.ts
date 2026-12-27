import { describe, expect, it } from "vitest";
import { liveSession } from "@/lib/maya-live";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { createTextSession } from "@/lib/maya-text";
import { workedSteps, type OperationPackage } from "@/lib/question-package";
import type { TutorBrief } from "./tutor-prompt";
import { UNFAMILIAR_METHOD, unfamiliarMethod } from "./unfamiliar-method";

const SUB = SAMPLE_PACKAGES["subtract-52-28"] as OperationPackage;
const ADD = SAMPLE_PACKAGES["add-27-39"] as OperationPackage;
const ASKS = "What did you do first with 52 and 28?";
const HUMAN = "I can't follow that way yet. A teacher or another grown-up could look at it with you. What did you write down first?";

async function live(pkg: OperationPackage, lines: readonly string[]): Promise<string[][]> {
  let now = Date.UTC(2026, 11, 22, 16);
  const model = { id: "idle", promptVersion: "none", output: 3 as const, propose: async () => { throw new Error("not asked"); } };
  const options = { callId: "44444444-4444-4444-8444-444444444444", package: pkg, model, clock: () => (now += 500), runner: "text" as const, tutor: true, grade: 3 };
  const call = liveSession({ ...options, resume: await createTextSession(options).saved(), checker: "checker" });
  await call.start();
  call.say(`What would you try first for ${pkg.text.replace(" = ?", "")}?`);
  call.replied();
  return lines.map((line) => call.hear(line, true).notes);
}

async function chat(child: string, say = ASKS) {
  const model = conversationalFake({ answer: () => reply(say, "guide") });
  const session = createTextSession({ callId: "method", package: SUB, model, clock: () => Date.now(), random: 3, tutor: true, reviewer: fakeTalkReviewer(), mathReviewer: fakeMathReviewer(), channel: "chat" });
  await session.start();
  const out = await session.child(child);
  return { out, briefs: model.briefs as unknown as TutorBrief[] };
}

const UNFAMILIAR = [
  "I did it with the lattice.",
  "My teacher showed us a different way.",
  "I used a trick from school.",
  "I used a ten frame and got 34.",
];
const UNCHANGED = [
  "I got 34", "22", "I don't know", "I borrowed a ten.", "I used the borrowing trick.", "I counted up from 28.", "I used the rounding strategy.",
  "I took 30 away and gave 2 back.", "I used a trick, 54 minus 30.", "Can you show me a different way?", "Is there a trick?", "I don't know the lattice way.",
  "What is an area model?", "By the way, I did my homework.", "It's the other way around.",
];

describe("a way of working that Maya's checked steps do not cover", () => {
  it.each(UNFAMILIAR)("asks for the child's first step or offers a person, live and in chat: %s", async (line) => {
    expect((await live(SUB, [line]))[0]).toEqual([UNFAMILIAR_METHOD]);
    const { briefs, out } = await chat(line);
    expect(briefs).toHaveLength(1);
    expect(briefs[0].notes).toEqual([UNFAMILIAR_METHOD]);
    expect(out.say).toEqual([ASKS]);
  });

  it("lets Maya send the child to a person", async () => {
    expect((await chat(UNFAMILIAR[0], HUMAN)).out.say).toEqual([HUMAN]);
  });

  it("keeps the note that holds back a wrong number, and asks how the child got it", async () => {
    const [notes] = await live(ADD, ["I used a bar model and landed on 65."]);
    expect(notes).toEqual([expect.stringMatching(/^They said 65\..*don't tell them the answer\.$/), UNFAMILIAR_METHOD]);
  });

  it("holds no number, so it gives no answer away", () => {
    expect(UNFAMILIAR_METHOD).not.toMatch(/\d/);
    expect(UNFAMILIAR_METHOD).toContain("Do not say the answer");
  });
});

describe("what stays as it was", () => {
  it.each(UNCHANGED)("adds nothing for a covered way, a plain answer or a weak match: %s", async (line) => {
    expect(unfamiliarMethod(SUB, line)).toEqual([]);
    expect((await live(SUB, [line]))[0]).not.toContain(UNFAMILIAR_METHOD);
    expect((await chat(line)).briefs[0].notes).not.toContain(UNFAMILIAR_METHOD);
  });

  it("does not question a right answer or a solved question because of its method", async () => {
    const right = "I used the lattice, so it's 24.";
    const [first, later] = await live(SUB, [right, UNFAMILIAR[0]]);
    expect(first.join(" ")).toMatch(/right whole answer/);
    expect([...first, ...later]).not.toContain(UNFAMILIAR_METHOD);
    expect((await chat("I used the lattice. My answer is 24.")).briefs[0]).toMatchObject({ childAnswer: { verdict: "right" }, notes: [expect.not.stringContaining(UNFAMILIAR_METHOD)] });
  });

  it("treats a way the question's own checked steps use as covered", () => {
    const operation = { kind: "multiply" as const, operands: [34, 12] as [number, number] };
    const pkg = { ...SUB, id: "multiply-34-12", text: "34 × 12 = ?", operation, steps: workedSteps(operation), answer: { value: { type: "number", value: 408 }, accepted: [], unit: null } } as OperationPackage;
    expect(unfamiliarMethod(pkg, "I did partial products.")).toEqual([]);
    expect(unfamiliarMethod(SUB, "I did partial differences.")).toEqual([UNFAMILIAR_METHOD]);
  });
});
