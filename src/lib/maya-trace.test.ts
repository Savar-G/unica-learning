import { afterEach, describe, expect, it } from "vitest";
import { redactTrace, traceCounts, TRACE_KIND, TRACE_VERSION, type MayaTrace, type TraceTurn } from "@/lib/maya-trace";

const question = "Ana has three pens.";

function lesson(text: string, say: string, length = 1): MayaTrace {
  const turns: TraceTurn[] = [];
  for (let at = 0; at < length; at++) {
    turns.push(
      { kind: "child", at, text },
      {
        kind: "maya", at, state: "ASSESS", stateAfter: "CHECK",
        attempts: [
          {
            source: "model", proposal: { parts: [[{ text }, null, 3, false], text] },
            refusal: { code: "invalid_proposal", reason: text, allowed: ["guide"] },
          },
          {
            source: "repair", proposal: { say: text }, refusal: null,
            talk: [{ proposed: text, shown: text, code: null, review: "pass" }],
            math: [{ sentence: text, verdict: "true", reason: text }],
          },
        ],
        output: { act: "guide", say: [say, say], board: [] },
      },
      { kind: "maya_said", at, text, cancelled: false },
      { kind: "partial", at, text, cancelled: true },
      { kind: "technical", at, detail: text },
      { kind: "content_problem", at, detail: text, cancelled: false },
    );
  }
  return {
    kind: TRACE_KIND, version: TRACE_VERSION, callId: "test", runner: "text", startedAt: null, endedAt: null,
    model: { id: "fake", promptVersion: "test" }, versions: { proposal: 2, lines: 1, session: 1 },
    question: { id: null, ref: null, text: question, hash: "test" }, freeTalk: false,
    turns, counts: traceCounts(turns), board: [], outcome: null,
    obligations: [{ id: 1, at: 0, kind: "child_turn_pending", status: "pending", text, alternatives: [text] }],
  };
}

describe("trace snapshot redaction", () => {
  const env = process.env;
  afterEach(() => { process.env = env; });

  it.each([1, 40])("reads settings once and keeps question phrases only in Maya's output (length %i)", (length) => {
    let reads = 0;
    process.env = {
      NODE_ENV: "test",
      get MAYA_OPENROUTER_API_KEY() { reads++; return "synthetic"; },
      LIVEKIT_API_SECRET: " synthetic.a+b ",
    };
    const text = `${question} ANA, synthetic.a+b synthetic Bearer dummy`;
    const input = lesson(text, text, length);
    const suffix = "{name}, [secret] [secret] Bearer [secret]";
    expect(redactTrace(input, " Ana ")).toStrictEqual(lesson(`{name} has three pens. ${suffix}`, `${question} ${suffix}`, length));
    expect(input).toStrictEqual(lesson(text, text, length));
    expect(reads).toBe(1);
  });

  it("redacts an echo after Maya speaks and refreshes settings, names and question phrases on each call", () => {
    process.env = { NODE_ENV: "test", CRON_SECRET: "dummy-one" };
    const text = `${question} Zoë dummy-one dummy-two`;
    const input = lesson("What does it say?", text);
    input.turns.push({ kind: "child", at: 1, text });
    const first = redactTrace(input, "Ana");
    const kept = `${question} Zoë [secret] dummy-two`;
    expect(first.turns[1]).toMatchObject({ output: { say: [kept, kept] } });
    expect(first.turns.at(-1)).toMatchObject({ text: "{name} has three pens. Zoë [secret] dummy-two" });

    process.env.CRON_SECRET = "dummy-two";
    const masked = "{name} has three pens. Zoë dummy-one [secret]";
    expect(redactTrace(input, "Ana").turns.at(-1)).toMatchObject({ text: masked });
    input.question.text = null;
    expect(redactTrace(input, "Ana").turns[1]).toMatchObject({ output: { say: [masked, masked] } });
    expect(redactTrace(input, "Zoë").turns.at(-1)).toMatchObject({ text: `${question} {name} dummy-one [secret]` });
  });

  it("propagates a configuration failure even after redacting the same input successfully", () => {
    process.env = { NODE_ENV: "test" };
    const input = lesson(question, question);
    redactTrace(input, null);
    Object.defineProperty(process.env, "CRON_SECRET", { get() { throw new Error("unavailable"); } });
    expect(() => redactTrace(input, null)).toThrow("unavailable");
  });
});
