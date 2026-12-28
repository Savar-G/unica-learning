import { describe, expect, it } from "vitest";
import { couldBe, failureOf, heardWords, levelReport, lineResults, loadReport, loadText, overlap, settledChecks, timing, wordsOf, type LoadBatch, type LoadCall } from "./load-report";
import { newCall } from "./load-rehearsal";
import type { Piece } from "./load-watch";

const SCRIPT = ["I got fifty six for this one.", "I forgot to carry the ten.", "Now I need to go and wash my hands."];
const START = 1_000_000;
const LINE_MS = 10_000;

const pieces = (text: string, at: number): Piece[] => (text.match(/\s?\S+/g) ?? []).map((word, i) => ({ at, text: word, apart: i === 0 }));

interface Fake { late?: number; checkMs?: number; heard?: (string | null)[]; unread?: number[]; script?: readonly string[] }
function call(name: string, { late = 2000, checkMs = 700, heard = [], unread = [], script = SCRIPT }: Fake = {}, more: Partial<LoadCall> = {}): LoadCall {
  const said = script.map((text, i) => ({ text, from: START + i * LINE_MS, to: START + i * LINE_MS + 3000, replyMs: i === script.length - 1 ? null : 900, noReply: false }));
  const arrived = said.flatMap(({ text, to }, i) => { const words = heard[i] === undefined ? text : heard[i]; return words === null ? [] : [{ words, at: to + late, i }]; });
  return {
    ...newCall(name, script.length), said, unchecked: [], reason: "child_stopped",
    open: [{ from: START - 2000, to: START + script.length * LINE_MS + 20_000 }],
    pieces: arrived.flatMap((x) => pieces(x.words, x.at)),
    checks: arrived.map((x) => ({ child: x.words, at: x.at + 100, done: unread.includes(x.i) ? null : x.at + 100 + checkMs, ok: !unread.includes(x.i) })),
    ...more,
  };
}
const batch = (calls: LoadCall[], more: Partial<LoadBatch> = {}): LoadBatch => ({ level: calls.length, round: 1, calls, lagMs: 30, ...more });
const about = { room: false, on: "livekit" as const, startedAt: "2026-12-27T00:00:00Z", rounds: 1 };

describe("words", () => {
  it("reads numbers and signs the way they are spoken", () => {
    expect(wordsOf("7 + 9 = 16")).toEqual(wordsOf("Seven plus nine is sixteen."));
    expect(wordsOf("It’s 66, or 120!")).toEqual(["its", "sixty", "six", "or", "one", "hundred", "twenty"]);
  });

  it("times a word split over two messages by the later one, and keeps separate lines apart", () => {
    expect(heardWords([{ at: 1, text: "fif", apart: true }, { at: 5, text: "ty six", apart: false }, { at: 9, text: "Seven", apart: true }]).map(({ word, at }) => [word, at])).toEqual([["fifty", 5], ["six", 5], ["seven", 9]]);
  });
});

describe("one line", () => {
  it("keeps the reply, the arrival of the words and the finished check apart", () => {
    expect(lineResults(batch([call("a")]))[0]).toMatchObject({ arrivedMs: 2000, checkedMs: 2800, replyMs: 900, missing: 0, checked: true, loaded: true });
  });

  it("matches words that come after the child went on to the next line to the line they belong to", () => {
    expect(lineResults(batch([call("a", { late: 12_000 })])).map((x) => x.arrivedMs)).toEqual([12_000, 12_000, 12_000]);
  });

  it("gives no time to a line that never came, and does not borrow words said later", () => {
    const [first, second, third] = lineResults(batch([call("a", { heard: [undefined!, null, undefined!] })]));
    expect(second).toMatchObject({ never: true, arrivedMs: null, checkedMs: null, checked: false });
    expect([first.arrivedMs, third.arrivedMs]).toEqual([2000, 2000]);
  });

  it("gives no time when the last word is missing, though the rest was checked", () => {
    expect(lineResults(batch([call("a", { heard: ["I got fifty six for this"] })]))[0]).toMatchObject({ never: false, missing: 1, arrivedMs: null, checkedMs: null, checked: true });
  });

  it("does not call a line checked when its check failed, and counts a good second try from the first", () => {
    expect(lineResults(batch([call("a", { unread: [1] })]))[1]).toMatchObject({ arrivedMs: 2000, checkedMs: null, checked: false });
    const failed = { child: "I got 56", at: 10, done: null, ok: false };
    expect(settledChecks([failed, { ...failed, child: "other", at: 20 }, { ...failed, at: 4000, done: 4500, ok: true }])).toEqual([{ child: "I got 56", at: 10, done: 4500, ok: true }, { child: "other", at: 20, done: null, ok: false }]);
  });
});

describe("overlap", () => {
  it("counts only the time the lines were really open together", () => {
    expect(overlap([{ open: [{ from: 0, to: 100 }] }, { open: [{ from: 50, to: 80 }, { from: 90, to: 120 }] }])).toEqual({ peak: 2, fullMs: 40 });
    expect(overlap([{ open: [{ from: 0, to: 50 }] }, { open: [{ from: 50, to: 90 }] }])).toEqual({ peak: 1, fullMs: 0 });
    expect(overlap([{ open: [] }])).toEqual({ peak: 0, fullMs: 0 });
  });

  it("leaves lines said with fewer calls open out of the times, but not out of the problems", () => {
    const short = call("b", {}, { open: [{ from: START - 2000, to: START + LINE_MS }] });
    const report = levelReport(2, [batch([call("a", { late: 9000 }), short])]);
    expect(report).toMatchObject({ lines: 6, late: 3, belowLoad: { lines: 4, slowestArrivedMs: 9000 }, timed: { of: 2 } });
  });
});

describe("one level", () => {
  it("has no 19-in-20 number below 20 lines", () => {
    expect(timing([1, 2, 3, null])).toEqual({ n: 3, median: 2, p95: null, slowest: 3 });
    expect(timing([]).slowest).toBeNull();
    expect(timing(Array.from({ length: 20 }, (_, i) => i + 1))).toEqual({ n: 20, median: 11, p95: 19, slowest: 20 });
  });

  it("finds late, lost and unchecked speech, last words first of all", () => {
    const calls = [call("a", { late: 7000 }), call("b", { heard: [undefined!, undefined!, null] }), call("c", { unread: [2] }), call("d", {}, { unchecked: ["wash my hands"] })];
    const report = levelReport(4, [batch(calls)]);
    expect(report).toMatchObject({ verdict: "problems", peak: 4, atLoad: 1, late: 3, neverArrived: 1, notChecked: 1, uncheckedAtEnd: 1, lastWords: { expected: 4, arrived: 3, checked: 2 } });
    expect(report.why).toHaveLength(4);
  });

  it("is never clean when Maya did not answer or a word inside a line is missing", () => {
    const silent = call("a");
    for (const line of silent.said.slice(0, 2)) Object.assign(line, { replyMs: null, noReply: true });
    const lost = call("a", { heard: ["I got six for this one."] });
    for (const [bad, why] of [[silent, "2 lines got no sound from Maya in time"], [lost, "1 line arrived with an earlier word missing or misheard"]] as const) {
      const report = loadReport([batch([bad])], [], about);
      expect(report.levels[0]).toMatchObject({ verdict: "problems", why: [why] });
      expect(loadText(report)).not.toContain("had no problem");
    }
  });

  it("says why a call failed", () => {
    expect(failureOf(call("a", {}, { error: "no room" }))).toBe("no room");
    expect(failureOf(call("a", {}, { open: [] }))).toContain("never opened");
    expect(failureOf(call("a", {}, { planned: 5 }))).toContain("after 3 of 5 lines");
    expect(failureOf(call("a", {}, { unchecked: null }))).toContain("no report");
    expect(failureOf(call("a", {}, { reason: "technical_issue" }))).toContain("technical problem");
    expect(failureOf(call("a"))).toBeNull();
    expect(levelReport(1, [batch([call("a", {}, { open: [{ from: START - 9, to: START }, { from: START + 5, to: START + 90_000 }], errors: [{ at: 1, retried: true }] })])])).toMatchObject({ restarts: 1, voiceErrors: 1, verdict: "problems" });
  });

  it("is not tested when the calls never overlapped or a round was left out", () => {
    const later = call("b", {}, { open: [{ from: START + 900_000, to: START + 990_000 }] });
    expect(levelReport(2, [batch([call("a"), later])])).toMatchObject({ verdict: "not tested", atLoad: 0, peak: 1, timed: { of: 0, arrived: { n: 0, slowest: null } } });
    expect(levelReport(1, [batch([call("a")])], 1)).toMatchObject({ verdict: "not tested", why: ["1 round not run"] });
    const stopped = ["a", "b"].map((x) => call(x, {}, { said: [], cancelled: true }));
    expect(levelReport(2, [batch([call("a"), call("b")]), batch(stopped, { round: 2 })])).toMatchObject({ verdict: "not tested", atLoad: 2, why: ["1 round did not start together"] });
  });

  it("does not blame the calls that were stopped because another one failed", () => {
    const stopped = { ...newCall("b", 3), cancelled: true, open: [{ from: 1, to: 2 }] };
    expect(levelReport(2, [batch([call("a", {}, { error: "refused", said: [] }), stopped])])).toMatchObject({ failures: ["a: refused"], lastWords: { expected: 1 } });
  });
});

describe("the report", () => {
  it("never turns a clean run into a limit", () => {
    const text = loadText(loadReport([batch([call("a")]), batch([call("a"), call("b")])], [], about));
    expect(text).toContain("At 2 at once, 6 lines had no problem. Even so, up to 40 in 100 such lines could still go wrong.");
    expect(text).toContain("This is not a safe number of families.");
    expect(text).toContain("too few");
    expect(couldBe(300)).toBe(1);
  });

  it("names the first level with problems and trusts no clean level above it", () => {
    const report = loadReport([batch([call("a")]), batch([call("a", { late: 8000 }), call("b")]), batch(["a", "b", "c", "d"].map((x) => call(x)))], [], about);
    const text = loadText(report);
    expect(report.levels.map((x) => x.verdict)).toEqual(["no problems seen", "problems", "no problems seen"]);
    expect(text).toContain("Problems showed at 2 at once.");
    expect(text).toContain("At 1 at once, 3 lines had no problem.");
    expect(text).not.toContain("At 4 at once");
  });

  it("does not blame the load when one call alone had problems, and says when this computer stalled", () => {
    const text = loadText(loadReport([batch([call("a", { late: 8000 })], { lagMs: 900 })], [], { ...about, on: "openai" }));
    expect(text).toContain("cannot say what more calls add");
    expect(text).toContain("stalled for up to 0.9 s");
    expect(text).toContain("says nothing about LiveKit's limits");
  });

  it("writes not measured for a level that was left out", () => {
    const text = loadText(loadReport([], [{ level: 4, round: 1 }], about));
    expect(text).toContain("| 4 | 0 (0 s) | not measured | not measured | not measured | 0 / 0 of 0 | not tested |");
  });
});
