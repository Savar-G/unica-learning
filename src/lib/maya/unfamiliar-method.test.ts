import { describe, expect, it } from "vitest";
import { liveInstructions, liveSession } from "@/lib/maya-live";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { createTextSession } from "@/lib/maya-text";
import { workedSteps, type OperationPackage } from "@/lib/question-package";
import { TUTOR_PROMPT, type TutorBrief } from "./tutor-prompt";
import { UNEXPLAINED_METHOD, UNFAMILIAR_METHOD, unfamiliarMethod } from "./unfamiliar-method";

const SUB = SAMPLE_PACKAGES["subtract-52-28"] as OperationPackage;
const ADD = SAMPLE_PACKAGES["add-27-39"] as OperationPackage;
const STICKERS = { ...SUB, id: "stickers-52-28", text: "Ada has 52 stickers. She gives away 28 stickers. How many stickers are left?" } as OperationPackage;
const ASKS = "What did you do first with 52 and 28?";
const PERSON = "I can't follow that way yet, and that's okay. A teacher or another grown-up could look at it with you.";
const HUMAN = "I can't follow that way yet. A teacher or another grown-up could look at it with you. What did you write down first?";

async function live(pkg: OperationPackage, lines: readonly string[], ask = `What would you try first for ${pkg.text.replace(" = ?", "")}?`, helpAfterFirst?: string): Promise<string[][]> {
  let now = Date.UTC(2026, 11, 22, 16);
  const model = { id: "idle", promptVersion: "none", output: 3 as const, propose: async () => { throw new Error("not asked"); } };
  const options = { callId: "44444444-4444-4444-8444-444444444444", package: pkg, model, clock: () => (now += 500), runner: "text" as const, tutor: true, grade: 3 };
  const call = liveSession({ ...options, resume: await createTextSession(options).saved(), checker: "checker" });
  await call.start();
  call.say(ask);
  call.replied();
  return lines.map((line, index) => {
    const { notes } = call.hear(line, true);
    if (index === 0 && helpAfterFirst) {
      call.say(helpAfterFirst);
      call.replied();
    }
    return notes;
  });
}

async function chat(child: string, say = ASKS, then?: { child: string; say: string }, pkg = SUB) {
  let next = say;
  const model = conversationalFake({ answer: () => reply(next, "guide") });
  const session = createTextSession({ callId: "method", package: pkg, model, clock: () => Date.now(), random: 3, tutor: true, reviewer: fakeTalkReviewer(), mathReviewer: fakeMathReviewer(), channel: "chat" });
  await session.start();
  let out = await session.child(child);
  if (then) { next = then.say; out = await session.child(then.child); }
  return { out, briefs: model.briefs as unknown as TutorBrief[] };
}

async function chatAll(lines: readonly string[], pkg = SUB) {
  const model = conversationalFake({ answer: () => reply(ASKS, "guide") });
  const session = createTextSession({ callId: "method", package: pkg, model, clock: () => Date.now(), random: 3, tutor: true, reviewer: fakeTalkReviewer(), mathReviewer: fakeMathReviewer(), channel: "chat" });
  await session.start();
  for (const line of lines) await session.child(line);
  return model.briefs as unknown as TutorBrief[];
}

const UNFAMILIAR = [
  "I did it with the lattice.",
  "My teacher showed us a different way.",
  "I used a trick from school.",
  "I used a ten frame and got 34.",
  "I used a bar model for 52 minus 28.",
  "I used a bar model for 52 - 28.",
];
const UNCHANGED = [
  "I got 34", "22", "I don't know", "I borrowed a ten.", "I used the borrowing trick.", "I counted up from 28.", "I used the rounding strategy.",
  "I took 30 away and gave 2 back.", "I used a trick, 52 minus 2.", "I used a ten frame. I got 4.", "I used a trick, 54 minus 30.", "Can you show me a different way?", "Is there a trick?", "I don't know the lattice way.",
  "What is an area model?", "By the way, I did my homework.", "It's the other way around.",
];

describe("a way of working that Maya's checked steps do not cover", () => {
  it.each(UNFAMILIAR)("asks for the child's first step or offers a person, live and in chat: %s", async (line) => {
    expect((await live(SUB, [line]))[0].at(-1)).toBe(UNFAMILIAR_METHOD);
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

  it.each([[SUB, "I used the lattice. I got 34."], [ADD, "I used a bar model, I got 56."]])("asks even with a wrong number, and names no cause: %#", async (pkg, line) => {
    const [notes] = await live(pkg, [line], `What is ${pkg.text.replace(" = ?", "")}?`);
    expect(notes.at(-1)).toBe(UNFAMILIAR_METHOD);
    expect(notes.join(" ")).not.toMatch(/likely mistake/);
    const { briefs } = await chat(line, ASKS, undefined, pkg);
    expect(briefs[0].notes).toEqual([UNFAMILIAR_METHOD]);
    expect(briefs[0].facts.join(" ")).not.toMatch(/likely mistake/);
  });

  it("suggests a person when the child then says they don't know, live and in chat", async () => {
    expect((await live(SUB, [UNFAMILIAR[0], "I don't know", "I don't know"])).slice(1)).toEqual([[UNEXPLAINED_METHOD], [UNEXPLAINED_METHOD]]);
    const { briefs, out } = await chat(UNFAMILIAR[0], ASKS, { child: "I don't know", say: PERSON });
    expect(briefs.map((b) => b.notes)).toEqual([[UNFAMILIAR_METHOD], [UNEXPLAINED_METHOD]]);
    expect(out.say).toEqual([PERSON]);
  });

  it.each([["Um.", "I'm stuck."], ["I don't know. Sorry.", "Um, I don't know."]])("still suggests a person after a pause or a sorry: %s %s", async (between, last) => {
    expect((await live(SUB, [UNFAMILIAR[0], between, last]))[2]).toEqual([UNEXPLAINED_METHOD]);
    expect((await chatAll([UNFAMILIAR[0], between, last])).at(-1)!.notes).toEqual([UNEXPLAINED_METHOD]);
  });

  it.each(["I can't remember.", "I forgot.", "I'm not sure.", "I dunno.", "I can't explain it.", "I don't remember.", "Um, I can’t remember. Sorry.", "I can't remember what I did.", "I forgot how I did it.", "I'm not sure why.", "I can't remember what I did first.", "I forgot what I did first.", "I'm not sure why it works.", "I can't explain how it works."])("keeps to the child's own way when they are only unsure: %s", async (line) => {
    const lines = ["34", "I used the lattice.", line, "I don't know."];
    expect((await live(SUB, lines)).slice(2)).toEqual([[UNEXPLAINED_METHOD], [UNEXPLAINED_METHOD]]);
    expect((await chatAll(lines)).slice(2).map((b) => b.notes)).toEqual([[UNEXPLAINED_METHOD], [UNEXPLAINED_METHOD]]);
  });

  it.each(["I used a bar model for 52 minus 28.", "I used a bar model. 52 minus 28 is 34."])("reads a word problem's own sum like the printed sum: %s", async (line) => {
    for (const pkg of [SUB, STICKERS]) {
      const notes = await live(pkg, [line, "I don't know"], "What is 52 minus 28?");
      expect([notes[0].at(-1), notes[1]]).toEqual([UNFAMILIAR_METHOD, [UNEXPLAINED_METHOD]]);
      expect((await chatAll([line, "I don't know"], pkg)).map((b) => b.notes)).toEqual([[UNFAMILIAR_METHOD], [UNEXPLAINED_METHOD]]);
    }
  });

  it("puts the child's way before the not-quite rule when their number fits nothing", async () => {
    const { briefs, out } = await chat("I don't know", "What is 12 minus 8?", { child: "I used the lattice. I got 34.", say: ASKS });
    expect(briefs[1]).toMatchObject({ asked: { fits: "none" }, notes: [UNFAMILIAR_METHOD] });
    expect(out.say).toEqual([ASKS]);
    const rule = TUTOR_PROMPT.split("\n").find((x) => x.includes("such as a lattice"))!;
    expect(rule).toMatch(/comes before [^.]*rule 6 when "fits" is "none".*It ends when "childAnswer" is "right"/);
  });

  it("does not also tell Maya to switch ways when the child was already stuck", async () => {
    const notes = await live(SUB, ["I don't know", "I don't know", "I used the lattice. I got 34.", "I don't know"], "What is 52 minus 28?", "Try the ones first. What is 12 minus 8?");
    expect(notes[1].join(" ")).toMatch(/different way/);
    expect(notes.slice(2).flat().join(" ")).not.toMatch(/still stuck|different way/);
    expect(notes[3]).toEqual([UNEXPLAINED_METHOD]);
  });

  it("is in both standing instructions, so it holds before a note arrives", () => {
    const session = createTextSession({ callId: "standing", package: SUB, model: conversationalFake({ answer: () => reply(ASKS, "guide") }), clock: () => 1, tutor: true }).session;
    for (const text of [liveInstructions(session), TUTOR_PROMPT]) {
      const rule = text.split("\n").find((x) => x.includes("such as a lattice"))!;
      for (const part of [/ask what they did first/, /guess how (?:it|their way) works/, /to another way, or give a step or the answer/, /don't know/, /suggest (?:that )?a teacher or another grown-up/, /comes before/, /Safety/]) expect(rule).toMatch(part);
    }
  });

  it("holds no number, so it gives no answer away", () => {
    for (const note of [UNFAMILIAR_METHOD, UNEXPLAINED_METHOD]) expect(note).not.toMatch(/\d/);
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

  it.each([["I used a ten frame. I got 4.", "I don't know"], ["I did it with the lattice.", "I don't know. Show me."]])("helps as usual after a checked step or a request to be shown: %s %s", async (first, then) => {
    const notes = await live(SUB, [first, then], "What is 12 minus 8?");
    expect(notes[1]).not.toContain(UNEXPLAINED_METHOD);
    expect((await chat(first, ASKS, { child: then, say: ASKS })).briefs[1].notes).not.toContain(UNEXPLAINED_METHOD);
  });

  it.each(["I don't know. I counted up.", "I don't know. I borrowed.", "I'm stuck. I used the number line.", "I don't know. I tried the tens.", "I don't know. Show me.", "I forgot. I counted up.", "I'm not sure. I tried rounding.", "I can't remember. I got 24.", "I can't remember what I did. I counted up.", "I can't remember what I did, but I counted up.", "I'm not sure why. I tried the tens.", "I'm not sure why. Show me.", "I can't remember what I did first, but I counted up.", "I'm not sure why it works. I tried rounding."])("lets go of the unfamiliar way once the child says something else: %s", async (then) => {
    const lines = ["I used the lattice.", then, "I don't know."];
    expect((await live(SUB, lines)).slice(1).flat()).not.toContain(UNEXPLAINED_METHOD);
    expect((await chatAll(lines)).slice(1).flatMap((b) => b.notes)).not.toContain(UNEXPLAINED_METHOD);
  });

  it.each(["I used a trick, 52 minus 2.", "I used a bar model. 12 minus 8 is 4.", "I used a bar model. 52 minus 28 is 24."])("keeps a word problem's checked steps and right answer as they were: %s", async (line) => {
    const notes = [...(await live(STICKERS, [line, "I don't know"])).flat(), ...(await chatAll([line, "I don't know"], STICKERS)).flatMap((b) => b.notes)];
    expect(notes).not.toContain(UNFAMILIAR_METHOD);
    expect(notes).not.toContain(UNEXPLAINED_METHOD);
  });

  it("keeps the note about the steps they have shown", async () => {
    const [notes] = await live(SUB, ["I used a ten frame. I got 4."], "What is 12 minus 8?");
    expect(notes.join(" ")).toMatch(/4 is right for the step "ones".*They have shown: ones\. Still to do: tens\./);
  });

  it("treats a way the question's own checked steps use as covered", () => {
    const operation = { kind: "multiply" as const, operands: [34, 12] as [number, number] };
    const pkg = { ...SUB, id: "multiply-34-12", text: "34 × 12 = ?", operation, steps: workedSteps(operation), answer: { value: { type: "number", value: 408 }, accepted: [], unit: null } } as OperationPackage;
    expect(unfamiliarMethod(pkg, "I did partial products.")).toEqual([]);
    expect(unfamiliarMethod(SUB, "I did partial differences.")).toEqual([UNFAMILIAR_METHOD]);
  });
});
