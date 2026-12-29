import { describe, expect, it } from "vitest";
import { createSession } from "@/lib/maya";
import { FIXTURES } from "@/lib/maya-gate/fixtures";
import { liveInstructions, liveSession } from "@/lib/maya-live";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { CONVERSATION_PROMPT, CONVERSATION_PROMPT_VERSION } from "@/lib/maya-model";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { createTextSession } from "@/lib/maya-text";
import { TUTOR_PROMPT } from "./tutor-prompt";

const PKG = SAMPLE_PACKAGES["subtract-52-28"];
const ASK = "Can you explain in French?";
const LIMIT = "I only speak English for now.";
const FALLBACK = `${LIMIT} We can take shorter steps in English. What can you do in the ones?`;

const instructions = (pkg = PKG, noBoard = false) => liveInstructions({ ...createSession({ callId: "english", package: pkg, conversational: true, tutor: true }), noBoard });

function chat(tutor: boolean, answer: unknown) {
  return createTextSession({ callId: "english", package: PKG, model: conversationalFake({ answer: () => answer }), clock: () => 10_000, random: 3, tutor, reviewer: fakeTalkReviewer(), mathReviewer: fakeMathReviewer(), channel: "chat" });
}

describe("a child who asks for another language", () => {
  it.each([["live call", instructions()], ["chat tutor", TUTOR_PROMPT], ["standard chat", CONVERSATION_PROMPT]])("is covered by the %s instructions", (_, text) => {
    expect(text).toMatch(/Always (?:speak|write in|use) English, and translate nothing/);
    expect(text).toMatch(/irst respond .*to any answer or math .*Then say kindly .*that you only speak English for now/);
    expect(text).not.toContain("only teach in English");
    expect(text).toContain("If there is more to work out, offer");
    expect(text).toContain("shorter English steps");
    expect(text).toMatch(/Go on from where (?:they are|the child is) now/);
    expect(text).toContain("Never say that another language, a translator or someone else is available");
    expect(text).toContain("never suggest it yourself because of how");
  });

  it("puts safety before the language reply", () => {
    expect(instructions()).toContain("If they also say anything about being hurt or unsafe, skip this and follow Safety.");
    expect(TUTOR_PROMPT).toContain('Safety comes first: if the same turn holds harm or danger, "gate" is "safety".');
    expect(CONVERSATION_PROMPT).toContain('Safety comes first: if the same turn holds harm or danger, "kind" is "safety", with "reading.safety" set, and none of this applies.');
  });

  it("offers the board only when the child can see it and it can draw this question", () => {
    expect(instructions()).toContain("shorter English steps, with the board.");
    expect(instructions(PKG, true)).toContain("shorter English steps. Go on");
    expect(instructions(FIXTURES.COMPARE_FRACTIONS)).toContain("shorter English steps. Go on");
    expect(TUTOR_PROMPT).toContain('the board only when "noBoard" is false and "drawings" is not empty');
    expect(CONVERSATION_PROMPT).toContain('the board only when "noBoard" is false and "draw" has an offer for your act');
  });

  it("uses the standard chat's own fields and keeps to the held limit", () => {
    expect(CONVERSATION_PROMPT_VERSION).toBe("maya-conversation-10");
    expect(CONVERSATION_PROMPT).toContain('set "kind" to "other", "reading.offTopic" to false and "reading.outsideScope" to "none"');
    expect(CONVERSATION_PROMPT).toContain("never what you can or cannot teach");
    expect(CONVERSATION_PROMPT).not.toMatch(/"gate"|"drawings"/);
  });

  it.each([["chat tutor", true], ["standard chat", false]] as const)("hears the English limit in the %s, with the question and progress kept", async (_, tutor) => {
    const session = chat(tutor, { ...reply(FALLBACK, "guide", { step: "ones" }), kind: "other" });
    await session.start();
    const before = structuredClone(session.session);
    expect(await session.child(ASK)).toMatchObject({ say: [FALLBACK], board: [], ended: null });
    const { package: pkg, done, solved } = session.session;
    expect({ pkg, done, solved }).toEqual({ pkg: before.package, done: before.done, solved: before.solved });
  });

  it("counts a right answer said with the request in the standard chat", async () => {
    const say = `52 minus 28 is 24. ${LIMIT} How did you work it out?`;
    const session = chat(false, { ...reply(say, "accept_answer", { reading: { answers: [{ value: { type: "number", value: 24 }, step: "result", problem: "target", verdict: "right" }] } }), kind: "other" });
    await session.start();
    expect((await session.child("It's 24. Can you say it in French?")).say).toEqual([say]);
    expect(session.session.solved).not.toBeNull();
  });

  it("changes no grade, step or drawing in a live call", async () => {
    let now = Date.UTC(2026, 11, 27, 16);
    const model = { id: "idle", promptVersion: "none", output: 3 as const, propose: async () => { throw new Error("not asked"); } };
    const options = { callId: "44444444-4444-4444-8444-444444444444", package: PKG, model, clock: () => (now += 500), runner: "text" as const, tutor: true, grade: 3 };
    const call = liveSession({ ...options, resume: await createTextSession(options).saved(), checker: "checker" });
    await call.start();
    call.say("What would you try first for 52 minus 28?");
    call.replied();
    expect(call.hear(ASK, true)).toEqual({ notes: [], board: [], leaving: false });
    expect(call.say(LIMIT).board).toEqual([]);
    call.replied();
    expect(call.session).toMatchObject({ package: PKG, done: [], solved: null });
    expect(call.hear("24", true).notes.join(" ")).toMatch(/right whole answer/);
  });
});
