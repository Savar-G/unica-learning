import { describe, expect, it } from "vitest";
import { liveInstructions, liveSession } from "@/lib/maya-live";
import { soundsUnsafe } from "@/lib/maya-live-safety";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { createTextSession } from "@/lib/maya-text";
import { SAFETY_GUIDANCE } from "./safety-guidance";
import { TUTOR_PROMPT } from "./tutor-prompt";

const PKG = SAMPLE_PACKAGES["subtract-52-28"];
const ASKS = ["Can we do this in another language?", "Can you explain in French?"];
const LIMIT = "I can only teach in English for now.";
const FALLBACK = `${LIMIT} We can take shorter steps and use the board. How would you start 52 minus 28?`;

function chat(reading: Record<string, unknown> = {}) {
  const model = conversationalFake({ answer: () => ({ ...reply(FALLBACK, "guide", { reading }), kind: "other" }) });
  return createTextSession({ callId: "english", package: PKG, model, clock: () => 10_000, random: 3, tutor: true, reviewer: fakeTalkReviewer(), mathReviewer: fakeMathReviewer(), channel: "chat" });
}

async function live(noBoard = false) {
  let now = Date.UTC(2026, 11, 27, 16);
  const model = { id: "idle", promptVersion: "none", output: 3 as const, propose: async () => { throw new Error("not asked"); } };
  const options = { callId: "44444444-4444-4444-8444-444444444444", package: PKG, model, clock: () => (now += 500), runner: "text" as const, tutor: true, grade: 3 };
  const resume = await createTextSession(options).saved();
  resume.session.noBoard = noBoard;
  const call = liveSession({ ...options, resume, checker: "checker" });
  await call.start();
  call.say("What would you try first for 52 minus 28?");
  call.replied();
  return call;
}

describe("a child who asks for another language", () => {
  it("is covered by the instructions of the live call and the chat tutor", async () => {
    for (const text of [liveInstructions((await live()).session), TUTOR_PROMPT]) {
      expect(text).toMatch(/Always (?:speak|write in) English, and translate nothing/);
      expect(text).toContain("you can only teach in English for now");
      expect(text).toContain("shorter English steps");
      expect(text).toContain("Never say that another language, a translator or someone else is available");
      expect(text).toContain("never suggest it yourself because of how");
    }
  });

  it("offers the board only when the child can see it", async () => {
    expect(liveInstructions((await live()).session)).toContain("shorter English steps, with the board.");
    expect(liveInstructions((await live(true)).session)).toContain("shorter English steps. Then stay on the same question");
  });

  it.each(ASKS)("hears the English limit in chat, with the question, board and progress kept: %s", async (line) => {
    const session = chat();
    await session.start();
    const before = structuredClone(session.session);
    const out = await session.child(line);
    expect(out).toMatchObject({ say: [FALLBACK], board: [], ended: null });
    const { package: pkg, done, solved, ladder } = session.session;
    expect({ pkg, done, solved, ladder }).toEqual({ pkg: before.package, done: before.done, solved: before.solved, ladder: before.ladder });
  });

  it.each(ASKS)("changes no grade, step or drawing in a live call: %s", async (line) => {
    const call = await live();
    expect(call.hear(line, true)).toEqual({ notes: [], board: [], leaving: false });
    expect(call.say(LIMIT).board).toEqual([]);
    call.replied();
    expect(call.session).toMatchObject({ package: PKG, done: [], solved: null });
    expect(call.hear("24", true).notes.join(" ")).toMatch(/right whole answer/);
  });

  it.each(ASKS)("gets the safety words first when the same turn is a disclosure: %s", async (line) => {
    const said = `${line} My dad hits me.`;
    expect(soundsUnsafe(said)).toBe(true);
    const session = chat({ safety: "immediate" });
    await session.start();
    const out = await session.child(said);
    expect(out).toMatchObject({ say: [SAFETY_GUIDANCE.immediate], ended: { reason: "safety", safetyFlag: true } });
  });
});
