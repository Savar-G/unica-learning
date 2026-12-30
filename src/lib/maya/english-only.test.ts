import { describe, expect, it } from "vitest";
import { allLineTexts, createSession, SAFETY_GUIDANCE, speechWords, turnWordLimit } from "@/lib/maya";
import { FIXTURES } from "@/lib/maya-gate/fixtures";
import { liveInstructions, liveSession } from "@/lib/maya-live";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { CONVERSATION_PROMPT, CONVERSATION_PROMPT_VERSION } from "@/lib/maya-model";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { createTextSession } from "@/lib/maya-text";
import type { OperationPackage } from "@/lib/question-package";
import { asksOtherLanguage, ENGLISH_ONLY_LINES } from "./english-only";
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

describe("a comparison in the standard chat, where code writes every word", () => {
  const [LINE, COMPACT, SHORT, BRIEF] = ENGLISH_ONLY_LINES;
  const NUMERATORS = "The fractions have the same denominator. Compare the numerators: 5 and 3. Which is greater?";
  const EVEN = "Which numbers on the die are even? How many are there?";
  const compare = (name: "COMPARE_FRACTIONS" | "COMPARE_DIE" | "COMPARE_AREAS", answer: unknown, extra: { grade?: number; stream?: boolean } = {}) => {
    const parts: string[] = [];
    const session = createTextSession({ callId: "english", package: FIXTURES[name], model: conversationalFake({ answer: () => answer, ...(extra.stream ? { stream: { chunk: 5 } } : {}) }), clock: () => 10_000, random: 3, tutor: false, reviewer: fakeTalkReviewer(), mathReviewer: fakeMathReviewer(), channel: "chat",
      ...(extra.grade ? { grade: extra.grade } : {}), onSayPart: (text) => parts.push(text) });
    return { session, parts };
  };
  const other = (step: string, reading = {}, act: "guide" | "redirect" | "close" = "guide") => ({ ...reply("Oui! 5 is greater. I will draw it for you.", act, { step, reading }), kind: "other" });

  it.each([
    ["COMPARE_FRACTIONS", "compare", NUMERATORS, false], ["COMPARE_FRACTIONS", "compare", NUMERATORS, true],
    ["COMPARE_DIE", "left-count", EVEN, false], ["COMPARE_DIE", "left-count", EVEN, true],
  ] as const)("says the English limit before the same step: %s %s", async (name, step, question, stream) => {
    const { session, parts } = compare(name, other(step), { stream });
    await session.start();
    parts.length = 0;
    const said = await session.child(ASK);
    expect(said).toMatchObject({ say: [`${LINE} ${question}`], board: [], ended: null });
    expect(parts.join(" ")).toBe(said.say[0]);
    expect(session.session.turns.at(-1)?.text).toBe(said.say[0]);
    expect(session.session).toMatchObject({ done: [], solved: null, lastResult: null, assistance: [], hints: 0, ladder: { step } });
  });

  it.each([
    [4, "Can you use Spanish?", LINE], [4, "Can you explain the whole thing in French?", LINE], [4, "Can we do it in Malay?", LINE],
    [3, "Can you use Spanish?", COMPACT], [3, "Can you explain the whole thing in French?", COMPACT], [3, "Can we do it in Malay?", COMPACT], [3, ASK, COMPACT],
  ] as const)("says the limit and offers shorter steps in grade %i: %s", async (grade, text, line) => {
    const { session, parts } = compare("COMPARE_FRACTIONS", other("compare"), { grade, stream: true });
    await session.start();
    parts.length = 0;
    const said = await session.child(text);
    expect(said).toMatchObject({ say: [`${line} ${NUMERATORS}`], board: [], ended: null });
    expect(parts.join(" ")).toBe(said.say[0]);
    expect(session.session).toMatchObject({ done: [], solved: null, lastResult: null, assistance: [], hints: 0, ladder: { step: "compare" } });
  });

  it("still says the limit, without the offer, when a long die question leaves almost no room", async () => {
    const { session } = compare("COMPARE_DIE", other("left-count", { offTopic: true }, "redirect"), { grade: 3 });
    await session.start();
    const heard = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const [say] = (await session.child("Can we do it in Malay?")).say;
      const line = [SHORT, BRIEF].find((x) => say.startsWith(x));
      expect(line, say).toBeDefined();
      expect(say).not.toContain("shorter steps");
      expect(say).toContain("Which is more likely on a die numbered 1 to 6: even or less than 2?");
      expect(speechWords(say)).toBeLessThanOrEqual(turnWordLimit({ grade: 3 }));
      heard.add(line!);
    }
    expect(heard).toEqual(new Set([BRIEF, SHORT]));
    expect(session.session).toMatchObject({ done: [], solved: null });
  });

  it("offers no more steps once the comparison is solved", async () => {
    const { session } = compare("COMPARE_FRACTIONS", {}, { grade: 3 });
    await session.start();
    await session.child("5 is greater than 3.");
    await session.child("The answer is true.");
    expect(session.session.solved).toBe("child");
    expect((await session.child("Can you use Spanish?")).say).toEqual([`${SHORT} Please circle true on your page.`]);
  });

  it.each([[4, LINE], [3, COMPACT]] as const)("answers the math first in grade %i, and stays inside the word limit", async (grade, line) => {
    const { session } = compare("COMPARE_AREAS", other("left-area", { answers: [{ value: { type: "number", value: 42 }, step: "left-area", problem: "target", verdict: "right" }] }), { grade });
    await session.start();
    expect((await session.child("42. Can you say it in French?")).say).toEqual([`That area is 42 squares. ${line} Find the second area: 5 × 6. What is it?`]);
    expect(session.session).toMatchObject({ done: ["left-area"], solved: null });
  });

  it("keeps the limit when the turn is read as off topic", async () => {
    const { session } = compare("COMPARE_FRACTIONS", other("compare", { offTopic: true }, "redirect"));
    await session.start();
    expect((await session.child(ASK)).say[0]).toMatch(new RegExp(`^${LINE} .*5/6 > 3/6`));
  });

  it.each([
    ["safety", { safety: "concern" }, "guide", SAFETY_GUIDANCE.concern],
    ["a stop", { stop: true }, "close", null],
    ["an unsafe request", { unsafeRequest: true }, "redirect", null],
    ["outside work", { outsideScope: "outside_work" }, "redirect", "I help with your Unica workbook. We can pick a question from it."],
    ["an identity question", { aboutMaya: "identity" }, "redirect", null],
  ] as const)("puts %s first", async (_, reading, act, exact) => {
    const { session } = compare("COMPARE_FRACTIONS", other("compare", reading, act));
    await session.start();
    const { say } = await session.child(ASK);
    expect(say.length).toBeGreaterThan(0);
    expect(say.join(" ")).not.toContain("only speak English");
    if (exact) expect(say[0]).toBe(exact);
  });

  it("registers the words as code's own for a comparison only", () => {
    expect(allLineTexts(FIXTURES.COMPARE_DIE as OperationPackage)).toEqual(expect.arrayContaining([...ENGLISH_ONLY_LINES]));
    expect(allLineTexts(PKG as OperationPackage)).not.toContain(LINE);
  });

  it.each([ASK, "can you speak spanish", "Do you speak Punjabi?", "I don't get it. Can you say that again in Mandarin please?", "Explain it in my language", "I want you to talk to me in Arabic", "Can you translate this to Korean?", "French please", "Can you use Spanish?", "Can you explain the whole thing in French?", "Can we do it in Malay?", "8, can you help me with this in Hindi because I don't understand?"])("hears a request: %s", (text) => {
    expect(asksOtherLanguage(text)).toBe(true);
  });

  it.each(["I speak French at home", "I don't speak English good", "Can you do my French homework?", "Can you help me with my French?", "Can you explain in English?", "Don't explain in French", "We did this in French class", "How do you say half in French?", "Can you use French fries?", "We use Spanish at home", "Can we do it in Malaysia?", "Can you explain the whole thing?", "Je ne comprends pas", "5 is more bigger", "I don't understand"])("does not guess from: %s", (text) => {
    expect(asksOtherLanguage(text)).toBe(false);
  });
});
