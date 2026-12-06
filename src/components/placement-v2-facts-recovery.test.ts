import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_FACT_ANSWERS } from "@/lib/assessment-v2/facts";
import type { FactsStepV2View, RunningFactsV2View } from "@/lib/assessment-v2-attempt/facts-step";
import { recoverFacts, type PendingFacts } from "./placement-v2-facts-recovery";

const position = fc.nat(MAX_FACT_ANSWERS);
const answerPosition = fc.nat(MAX_FACT_ANSWERS - 1);
const factAt = (position: number) => ({ id: `f${position}-2p6`, a: 2, op: "+" as const, b: 6 });
const tokenAt = (position: number) => `token-${position}`;
const runningAt = (position: number, elapsedMs: number, answered: number): RunningFactsV2View => ({
  status: "running", seconds: 120, position, elapsedMs, answered, remainingMs: 120_000 - elapsedMs,
  facts: Array.from({ length: Math.min(2, MAX_FACT_ANSWERS - position) }, (_, i) => factAt(position + i)), answerToken: tokenAt(position),
});
const answerAt = (position: number, browserMs: number): PendingFacts => ({
  kind: "answer", position, answer: { factId: factAt(position).id, answerToken: tokenAt(position), response: "8", browserMs },
});

const pairs = fc.record({ position, answered: position, elapsedMs: fc.nat(119_999) }).chain((sample) => {
  const { position, elapsedMs } = sample;
  const progress = { seconds: 120, position, answered: Math.min(position, sample.answered), elapsedMs };
  const view = fc.oneof(
    fc.constant(null),
    fc.constant<FactsStepV2View>({ status: "not_started", seconds: 120 }),
    ...(position < MAX_FACT_ANSWERS ? [fc.constant(runningAt(position, elapsedMs, progress.answered))] : []),
    fc.constant<FactsStepV2View>({ ...progress, status: "ended", endedBy: "early" }),
    fc.constant<FactsStepV2View>({ ...progress, status: "ended", endedBy: "time", elapsedMs: 120_000 }),
    fc.constant<FactsStepV2View>({ status: "ended", endedBy: "early", elapsedMs: 0, seconds: 120, answered: 0, position: null }),
  );
  const pending = fc.oneof(
    fc.constant(null),
    fc.constant<PendingFacts>({ kind: "end" }),
    fc.record({
      position: position < MAX_FACT_ANSWERS ? fc.oneof(fc.constant(position), answerPosition) : answerPosition,
      sameFact: fc.boolean(), sameToken: fc.boolean(), response: fc.nat(999), browserMs: fc.nat(120_000),
    }).map(({ position, sameFact, sameToken, response, browserMs }): PendingFacts => ({
      kind: "answer", position,
      answer: {
        factId: sameFact ? factAt(position).id : "different-fact",
        answerToken: sameToken ? tokenAt(position) : "different-token",
        response: String(response), browserMs,
      },
    })),
  );
  return fc.tuple(view, pending);
});

describe("recoverFacts", () => {
  it("only unlocks the server's current fact and opens it when the pending identity differs", () => {
    fc.assert(fc.property(pairs, ([view, pending]) => {
      const recovery = recoverFacts(view, pending);
      if (recovery.kind === "current") {
        expect(view?.status).toBe("running");
        if (view?.status === "running") {
          expect(recovery.view).toBe(view);
          expect(recovery.fact).toBe(view.facts[0]);
        }
      }
      if (view?.status === "running" && pending?.kind === "answer" &&
          (view.position !== pending.position || view.answerToken !== pending.answer.answerToken || view.facts[0].id !== pending.answer.factId)) {
        expect(recovery.kind).toBe("current");
      }
    }), { numRuns: 500 });
  });

  it("only reports a missing answer when an early stop proves its position was never consumed", () => {
    fc.assert(fc.property(pairs, ([view, pending]) => {
      const recovery = recoverFacts(view, pending);
      const missing = view?.status === "ended" && view.endedBy === "early" && pending?.kind === "answer" && view.position !== null && view.position <= pending.position;
      expect(recovery.kind === "stopped" && recovery.notice === "answer-not-saved").toBe(missing);
      if (view?.status === "ended" && pending?.kind === "answer" && view.position !== null && view.position > pending.position) {
        expect(recovery).toEqual({ kind: "stopped", view, notice: null });
      }
    }), { numRuns: 500 });
  });

  it("retries the exact submitted answer only while the position, fact and token are current", () => {
    fc.assert(fc.property(pairs, ([view, pending]) => {
      const recovery = recoverFacts(view, pending);
      const sameFact = view?.status === "running" && pending?.kind === "answer" && view.position === pending.position &&
        view.facts[0].id === pending.answer.factId && view.answerToken === pending.answer.answerToken;
      expect(recovery.kind === "retry-answer").toBe(sameFact);
      if (recovery.kind === "retry-answer") expect(recovery.pending).toBe(pending);
    }), { numRuns: 500 });
  });

  it.each(["late answer", "competing skip"])("clears uncertainty when a second timed snapshot includes a %s", (commit) => {
    fc.assert(fc.property(fc.oneof(answerPosition, fc.constant(MAX_FACT_ANSWERS - 1)), position, (slot, count) => {
      const answered = Math.min(slot, count);
      const pending = answerAt(slot, 119_999);
      const before = { status: "ended", endedBy: "time", seconds: 120, elapsedMs: 120_000, position: slot, answered } satisfies FactsStepV2View;
      const after = { ...before, position: slot + 1, answered: answered + Number(commit === "late answer") };
      expect(recoverFacts(before, pending)).toEqual({ kind: "stopped", view: before, notice: "answer-unconfirmed" });
      expect(recoverFacts(after, pending)).toEqual({ kind: "stopped", view: after, notice: null });
    }), { numRuns: 500 });
  });

  it("honors an advanced running view with one millisecond left even at the stop poll limit", () => {
    const pending = answerAt(0, 119_999);
    const poll = { stopFrom: 0, count: 2, limit: 2, busy: false };
    const same = runningAt(0, 119_999, 0);
    const advanced = runningAt(1, 119_999, 1);
    expect(recoverFacts(same, pending)).toEqual({ kind: "retry-answer", view: same, fact: same.facts[0], pending });
    expect(recoverFacts(same, pending, { ...poll, count: 1 })).toEqual({ kind: "poll" });
    expect(recoverFacts(same, pending, poll)).toEqual({ kind: "retry-read", pending });
    expect(recoverFacts(advanced, pending, poll)).toEqual({ kind: "current", view: advanced, fact: advanced.facts[0], notice: null });
  });
});
