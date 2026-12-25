import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_FACT_ANSWERS } from "@/lib/assessment-v2/facts";
import type { FactsStepV2View, RunningFactsV2View } from "@/lib/assessment-v2-attempt/facts-step";
import {
  FACTS_AHEAD_LIMIT, failureLine, nextToSend, OPEN_CLOCK, recoverFacts, shownFact, stoppedLine, unsavedAnswers,
  type FactsBusy, type FactsClock, type PendingFacts,
} from "./placement-v2-facts-recovery";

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
const clocks = fc.oneof(
  fc.constant(OPEN_CLOCK),
  fc.constant<FactsClock>({ closed: true, stopFrom: null }),
  fc.record({ closed: fc.boolean(), stopFrom: position }),
);
const reads = fc.record({ count: fc.integer({ min: 1, max: 3 }), limit: fc.constant(2), busy: fc.boolean() });

describe("recoverFacts", () => {
  it("only reads again for a running view with no fact to show, whatever else the reply holds", () => {
    const status = fc.oneof(fc.constant("running"), fc.string().filter((s) => s !== "not_started" && s !== "ended"));
    const noFacts = fc.oneof(fc.constant(undefined), fc.constant([]), fc.anything().filter((value) => !Array.isArray(value)));
    fc.assert(fc.property(fc.dictionary(fc.string(), fc.anything()), status, noFacts, clocks, (fields, status, facts, clock) => {
      const view = { ...fields, status, facts } as unknown as FactsStepV2View;
      expect(recoverFacts(view, null, clock).kind).toBe("retry-read");
    }));
  });

  it("only unlocks the server's current fact and opens it when the pending identity differs", () => {
    fc.assert(fc.property(pairs, ([view, pending]) => {
      const recovery = recoverFacts(view, pending, OPEN_CLOCK);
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
      const recovery = recoverFacts(view, pending, OPEN_CLOCK);
      const missing = view?.status === "ended" && view.endedBy === "early" && pending?.kind === "answer" && view.position !== null && view.position <= pending.position;
      expect(recovery.kind === "stopped" && recovery.notice === "answer-not-saved").toBe(missing);
      if (view?.status === "ended" && pending?.kind === "answer" && view.position !== null && view.position > pending.position) {
        expect(recovery).toEqual({ kind: "stopped", view, notice: null });
      }
    }), { numRuns: 500 });
  });

  it("retries the exact submitted answer only while the position, fact and token are current", () => {
    fc.assert(fc.property(pairs, ([view, pending]) => {
      const recovery = recoverFacts(view, pending, OPEN_CLOCK);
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
      expect(recoverFacts(before, pending, OPEN_CLOCK)).toEqual({ kind: "stopped", view: before, notice: "answer-unconfirmed" });
      expect(recoverFacts(after, pending, OPEN_CLOCK)).toEqual({ kind: "stopped", view: after, notice: null });
    }), { numRuns: 500 });
  });

  it("honors an advanced running view with one millisecond left even at the stop poll limit", () => {
    const pending = answerAt(0, 119_999);
    const cutoff = { closed: true, stopFrom: 0 };
    const poll = { count: 2, limit: 2, busy: false };
    const same = runningAt(0, 119_999, 0);
    const advanced = runningAt(1, 119_999, 1);
    expect(recoverFacts(same, pending, OPEN_CLOCK)).toEqual({ kind: "retry-answer", view: same, fact: same.facts[0], pending });
    expect(recoverFacts(same, pending, cutoff, { ...poll, count: 1 })).toEqual({ kind: "poll" });
    expect(recoverFacts(same, pending, cutoff, poll)).toEqual({ kind: "retry-read", pending, closed: true });
    expect(recoverFacts(advanced, pending, cutoff, poll)).toEqual({ kind: "current", view: advanced, fact: advanced.facts[0], pending: null, notice: null });
  });

  it("never offers to send an answer again once the pad has closed, and hands it to the stop check", () => {
    fc.assert(fc.property(pairs, clocks, reads, ([view, pending], clock, read) => {
      const recovery = recoverFacts(view, pending, clock, read);
      const closed = clock.closed || clock.stopFrom !== null;
      if (closed) expect(recovery.kind).not.toBe("retry-answer");
      if (closed && view?.status === "running" && pending?.kind === "answer" && recovery.kind === "current") {
        const sameSlot = view.position === pending.position && view.facts[0].id === pending.answer.factId && view.answerToken === pending.answer.answerToken;
        expect(recovery.pending).toBe(sameSlot ? pending : null);
      }
      if (recovery.kind === "current" && recovery.pending) expect(closed).toBe(true);
    }), { numRuns: 1000 });
  });

  it("gives a way to Question 1 whenever the warm-up's time is up and the stop cannot be read", () => {
    fc.assert(fc.property(pairs, clocks, ([view, pending], clock) => {
      const recovery = recoverFacts(view, pending, clock, { count: 2, limit: 2, busy: view === null });
      const closed = clock.closed || clock.stopFrom !== null;
      if (recovery.kind === "retry-read") expect(recovery.closed).toBe(closed);
      if (clock.stopFrom !== null) {
        expect(["stopped", "current", "retry-read"]).toContain(recovery.kind);
        if (recovery.kind === "current") expect(recovery.view.position).toBeGreaterThan(clock.stopFrom);
      }
    }), { numRuns: 1000 });
  });

  it("reads again only below the limit, for a busy reply or a stop that has not caught up", () => {
    fc.assert(fc.property(pairs, clocks, reads, ([view, pending], clock, read) => {
      const recovery = recoverFacts(view, pending, clock, read);
      const behind = clock.stopFrom !== null && view?.status === "running" && view.position <= clock.stopFrom;
      expect(recovery.kind === "poll").toBe(read.count < read.limit && (read.busy || behind));
    }), { numRuns: 1000 });
  });

  it("never says an End failed: a running view only says the End could not be checked, and only while the pad is open", () => {
    fc.assert(fc.property(pairs, clocks, ([view], clock) => {
      const recovery = recoverFacts(view, { kind: "end" }, clock);
      const closed = clock.closed || clock.stopFrom !== null;
      if (recovery.kind === "current") expect(recovery.notice).toBe(closed ? null : "end-unchecked");
      if (view?.status === "running" && clock.stopFrom !== null && view.position <= clock.stopFrom) {
        expect(recovery).toEqual({ kind: "retry-read", pending: { kind: "end" }, closed: true });
      }
    }), { numRuns: 500 });
  });

  it("offers Question 1 beside Try again on every failure, and asks for no press while one is in flight", () => {
    const busy = fc.constantFrom<FactsBusy>(null, "save", "check", "continue");
    fc.assert(fc.property(pairs, clocks, reads, busy, ([view, pending], clock, read, inFlight) => {
      const recovery = recoverFacts(view, pending, clock, read);
      const line = failureLine(recovery.kind === "poll" ? null : recovery, inFlight);
      const failed = recovery.kind === "retry-start" || recovery.kind === "retry-answer" || recovery.kind === "retry-read";
      expect(line !== null).toBe(failed);
      if (!line) return;
      expect(line.alert).toBe(inFlight === null);
      if (inFlight === null) expect(line.text).toMatch(/ Try again, or go to Question 1\.$/);
      else expect(line.text).not.toMatch(/try again|go to question/i);
    }), { numRuns: 1000 });
    expect(failureLine("continue", null)).toEqual({ text: "Something went wrong opening the placement questions. Try again.", alert: true });
    expect(failureLine("continue", "continue")).toEqual({ text: "Opening Question 1…", alert: false });
  });
});

describe("the answers still waiting to be saved", () => {
  const listed = (from: number, count = 10) => ({ ...runningAt(from, 1000, from), facts: Array.from({ length: count }, (_, i) => factAt(from + i)) });
  const waiting = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({
    position: from + i, waitingSince: 0, answer: { factId: factAt(from + i).id, response: String(i), browserMs: 0 },
  }));
  const from = fc.nat(500);
  const size = fc.nat(FACTS_AHEAD_LIMIT);

  it("drops exactly the answers the server has moved past, and all of them when it skips ahead or lists other facts", () => {
    fc.assert(fc.property(from, size, fc.nat(10), (start, count, moved) => {
      const queue = waiting(start, count);
      const view = listed(start + moved);
      expect(unsavedAnswers(view, queue)).toEqual(queue.slice(moved));
      expect(unsavedAnswers({ ...view, facts: [{ ...view.facts[0], id: "other" }, ...view.facts.slice(1)] }, queue)).toEqual([]);
      if (start > 0) expect(unsavedAnswers(listed(start - 1), queue)).toEqual([]);
    }));
  });

  it("counts every answer an ended warm-up did not reach", () => {
    const ended = (position: number | null) => ({ status: "ended", endedBy: "time", seconds: 120, elapsedMs: 120_000, answered: 0, position }) as const;
    const queue = waiting(4, 3);
    expect([null, 4, 5, 6, 7].map((position) => unsavedAnswers(ended(position), queue).length)).toEqual([3, 3, 2, 1, 0]);
    expect(stoppedLine("answer-not-saved", 1)).toBe("Your last answer wasn't saved.");
    expect(stoppedLine("answer-not-saved", 3)).toBe("Your last 3 answers weren't saved.");
    expect(stoppedLine("answer-unconfirmed", 1)).toBe("We couldn't check if your last answer was saved.");
    expect(stoppedLine("answer-unconfirmed", 3)).toBe("We couldn't check if your last 3 answers were saved.");
  });

  it("sends the first waiting answer with the server's token and shows the fact after the last one", () => {
    fc.assert(fc.property(from, size, fc.integer({ min: 1, max: 10 }), (start, count, facts) => {
      const ahead = { view: listed(start, facts), queue: waiting(start, Math.min(count, facts)) };
      const send = nextToSend(ahead);
      expect(send).toEqual(ahead.queue.length === 0 ? null : {
        kind: "answer", position: start, answer: { factId: factAt(start).id, response: "0", browserMs: 0, answerToken: tokenAt(start) },
      });
      const room = ahead.queue.length < FACTS_AHEAD_LIMIT && ahead.queue.length < facts;
      const at = room ? ahead.queue.length : ahead.queue.length - 1;
      expect(shownFact(ahead)).toEqual({ fact: factAt(start + at), position: start + at, waiting: room ? null : String(at) });
    }));
  });

  it("speaks of answers when more than one is waiting", () => {
    const failed = { kind: "retry-read", pending: answerAt(0, 1), closed: false } as const;
    expect(failureLine(failed, null, 1)?.text).toBe("We couldn't check if your answer was saved. Try again, or go to Question 1.");
    expect(failureLine(failed, null, 2)?.text).toBe("We couldn't check if your answers were saved. Try again, or go to Question 1.");
  });
});
