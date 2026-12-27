import { describe, expect, it } from "vitest";
import { createSession, step } from "@/lib/maya";
import { teachingLog, teachingNotes, type Observation } from "@/lib/maya-observation";
import type { TraceBoardBatch, TraceTurn } from "@/lib/maya-trace";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";

const pkg = SAMPLE_PACKAGES["subtract-52-28"];
const signal: Observation = { turn: 1, step: "ones", intent: "help", borrow: false, check: "unknown", help: "independent", request: null, move: null, result: "unknown" };
function start() {
  const s = createSession({ callId: "capture", package: pkg, tutor: true, conversational: true,
    teaching: { revision: 1, cue: "Offer a drawing.", turns: [] } });
  return step(s, { type: "start", at: 1 }).session;
}
function lesson() {
  const s = step(start(), { type: "hang_up", at: 4 }).session;
  s.teaching!.turns = [signal, { ...signal, turn: 2, intent: null, check: "right", help: "hint" }];
  s.tutor!.childFirst = ["ones"];
  const turns: TraceTurn[] = [
    { kind: "child", at: 1, text: "Help" },
    { kind: "maya", at: 2, state: "ASSESS", stateAfter: "GUIDE_TARGET", attempts: [], output: { act: "guide", board: ["visual"], say: ["What is twelve minus eight?"] } },
    { kind: "child", at: 3, text: "Four" },
  ];
  const board: TraceBoardBatch[] = [{ at: 2, turn: 1, transactionId: "visual", commands: [{ op: "regroup" }], fate: "shown" }];
  return { s, trace: { turns, board } };
}

describe("committed teaching evidence", () => {
  it("keeps a child's checked next step separate from an answer given away or an acknowledgement", () => {
    const { s, trace } = lesson();
    expect(teachingLog(s, trace, true)?.turns[0]).toMatchObject({ move: "picture", result: "progress" });
    s.tutor!.childFirst = [];
    expect(teachingLog(s, trace, true)?.turns[0].result).toBe("unknown");
    s.teaching!.turns[1].check = "unknown";
    expect(teachingLog(s, trace, true)?.turns[0].result).toBe("unknown");
    s.outcome!.assistance = "answer_given";
    expect(teachingLog(s, trace, true)?.turns[0].result).toBe("revealed");
  });

  it.each(["cancelled", "skipped", undefined] as const)("does not learn from an unseen drawing (%s)", fate => {
    const { s, trace } = lesson();
    trace.board[0].fate = fate;
    expect(teachingLog(s, trace, false)?.turns[0].move).toBeNull();
  });

  it("does not count moving on to the tens as a failed explanation of the ones", () => {
    const { s, trace } = lesson();
    s.teaching!.turns[1] = { ...signal, turn: 2, step: "tens" };
    expect(teachingLog(s, trace, false)?.turns[0].result).toBe("unknown");
  });

  it("requires actual voice delivery and ignores interrupted speech", () => {
    const { s, trace } = lesson();
    const reply = trace.turns[1];
    if (reply.kind !== "maya" || !reply.output) throw Error();
    reply.output.board = [];
    expect(teachingLog(s, trace, true)?.turns[0].move).toBeNull();
    trace.turns.splice(2, 0, { kind: "maya_said", text: reply.output.say[0], cancelled: false, at: 2 });
    expect(teachingLog(s, trace, true)?.turns[0].move).toBe("small");
    trace.turns.splice(2, 0, { kind: "partial", text: "wait", cancelled: true, at: 2 });
    expect(teachingLog(s, trace, true)?.turns[0].move).toBeNull();
  });

  it("ignores partial and uncertain turns, corrected speech, technical issues and safety", () => {
    for (const patch of [{ final: false }, { uncertain: true }]) {
      const s = step(start(), { type: "child_turn", at: 2, text: "please go slower", ...patch }).session;
      expect(s.teaching?.turns).toEqual([]);
      expect(teachingNotes(s)).toEqual([]);
    }
    const { s, trace } = lesson();
    s.safety.flagged = true;
    expect(teachingLog(s, trace, false)).toBeNull();
    s.safety.flagged = false;
    s.mishearing.corrections = 1;
    expect(teachingLog(s, trace, true)).toBeNull();
    s.mishearing.corrections = 0;
    s.outcome!.reason = "technical_issue";
    expect(teachingLog(s, trace, false)).toBeNull();
  });
});
