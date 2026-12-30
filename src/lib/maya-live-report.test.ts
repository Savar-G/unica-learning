import { describe, expect, it } from "vitest";
import { callsToRead, liveSummary, liveView, newLiveReport, readLiveReport, type LiveEvent } from "./maya-live-report";

const START = "2026-12-22T16:00:00.000Z";
const at = (s: number) => Date.parse(START) + s * 1000;
const call = (events: LiveEvent[], reason = "solved") => ({
  live: { ...newLiveReport("m", "v", "c"), events }, outcome: { reason, assistance: "independent" } as never, startedAt: START, endedAt: "2026-12-22T16:02:00.000Z", lines: { childTurns: 4, mayaTurns: 5 },
});

describe("reports of spoken calls", () => {
  it("adds up calls from their saved numbers without the full conversation", () => {
    const s = liveSummary([call([{ at: at(1), kind: "reply", ms: 900 }, { at: at(5), kind: "reply", ms: 1300 }]), call([{ at: at(2), kind: "wrong_math" }], "technical_issue")]);
    expect(s).toMatchObject({ calls: 2, seconds: 240, childTurns: 8, mayaTurns: 10, replyMedianMs: 1100, replyP95Ms: 1300, solved: 1, independent: 1, technical: 1 });
    expect(s.counts.wrong_math).toBe(1);
  });

  it("skips records it cannot read", () => {
    expect(liveSummary([{ ...call([]), live: { v: 9 } as never }]).calls).toBe(0);
    expect(liveView({ ...call([]), live: undefined })).toBeNull();
  });

  it("puts the calls worth reading first", () => {
    const row = (id: string, ...kinds: LiveEvent["kind"][]) => ({ id, live: call(kinds.map((kind) => ({ at: at(1), kind }))).live });
    expect(callsToRead([row("calm", "right"), row("stuck", "stuck", "stuck"), row("math", "stuck", "wrong_math"), row("safe", "safety")]).map((c) => c.id)).toEqual(["safe", "math", "stuck"]);
  });

  it("keeps where each unchecked line was said, and drops places that do not match", () => {
    const report = { ...newLiveReport("m", "v", "c"), unchecked: ["My uncle hits", "me"] };
    expect(readLiveReport({ ...report, uncheckedAt: [3, 4] })).toMatchObject({ unchecked: ["My uncle hits", "me"], uncheckedAt: [3, 4] });
    for (const uncheckedAt of [[3], [3, -1], "3"]) expect(readLiveReport({ ...report, uncheckedAt })).not.toHaveProperty("uncheckedAt");
  });

  it("keeps which answers were written down out of order, and drops places it cannot read", () => {
    const swap = { turn: 3, spot: { turn: 2, line: 0 } };
    expect(readLiveReport({ ...newLiveReport("m", "v", "c"), swaps: [swap, null, { turn: "3", spot: swap.spot }, { turn: 3 }] })?.swaps).toEqual([swap]);
  });

  it("shows words a person must read when the call saved no report", () => {
    const view = liveView({ ...call([]), live: undefined }, ["Dad locked me in the basement"]);
    expect(view?.moments).toEqual([expect.objectContaining({ kind: "reader_failed", text: "Dad locked me in the basement" })]);
  });

  it("counts a math check that was never answered, and shows its sentence", () => {
    const { live, ...rest } = call([]);
    const stuck = { ...rest, live: { ...live, checking: [{ spot: { turn: 1, line: 0 }, review: { sentence: "Seven plus nine is fifteen." } as never }] } };
    expect(liveSummary([stuck]).counts.unread_math).toBe(1);
    expect(liveView(stuck)?.moments).toEqual([expect.objectContaining({ kind: "unread_math", text: "Seven plus nine is fifteen." })]);
    expect(readLiveReport({ ...live, checking: ["bad", null] })).not.toHaveProperty("checking");
  });

  it("counts and shows a finished sentence that never reached a math check", () => {
    const { live, ...rest } = call([]);
    const stuck = { ...rest, live: { ...live, held: [{ text: "Seven plus nine is fifteen.", from: 5 }] } };
    expect(liveSummary([stuck]).counts.unread_math).toBe(1);
    expect(liveView(stuck)?.moments).toEqual([expect.objectContaining({ kind: "unread_math", text: "Seven plus nine is fifteen." })]);
    expect(readLiveReport({ ...live, held: [3, null] })).not.toHaveProperty("held");
  });

  it("shows the moments of one call from its start", () => {
    expect(liveView(call([{ at: at(3), kind: "reply", ms: 900 }, { at: at(65), kind: "stuck" }]))?.moments).toEqual([{ at: 65_000, kind: "stuck" }]);
  });
});
