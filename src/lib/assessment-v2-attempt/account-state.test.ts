import { describe, expect, it } from "vitest";
import type { StartState } from "@/lib/assessment";
import { foldV2States, hasOpenV2, newestV2Report, withV2Attempts, type V2ChildAttempt } from "./account-state";

const NOW = Date.parse("2026-12-07T12:00:00Z");
const DAY = 24 * 60 * 60_000;
const C1 = "c1";
const C2 = "c2";
const START: StartState = { kind: "start", retake: false };

const open = (id: string, over: Partial<V2ChildAttempt> = {}): V2ChildAttempt => ({ id, childId: C1, status: "in_progress", resumeUntil: NOW + DAY, completedAt: null, ...over });
const done = (id: string, daysAgo: number, over: Partial<V2ChildAttempt> = {}): V2ChildAttempt => ({ id, childId: C1, status: "completed", resumeUntil: NOW - daysAgo * DAY, completedAt: NOW - daysAgo * DAY, ...over });

describe("a child's v2 attempts on the account pages", () => {
  it("keeps the v1 state for a child with no v2 attempt", () => {
    expect(withV2Attempts(START, [], C1, NOW, { resumable: true })).toBeNull();
    expect(withV2Attempts(START, [done("other", 2, { childId: C2 })], C1, NOW, { resumable: true })).toBeNull();
  });

  it("offers Continue test for an open v2 attempt, at /start/resume", () => {
    expect(withV2Attempts(START, [open("a2"), done("a1", 40)], C1, NOW, { resumable: true })).toEqual({
      state: { kind: "resume", attemptId: "a2", resumeUntil: NOW + DAY },
      route: { kind: "resume", attemptId: "a2", path: "/start/resume?attempt=a2" },
    });
  });

  it("leaves out an open v2 attempt the v2 gate would not open, and one past its window", () => {
    expect(withV2Attempts(START, [open("a2")], C1, NOW, { resumable: false })).toBeNull();
    expect(withV2Attempts(START, [open("a2", { resumeUntil: NOW - 1 })], C1, NOW, { resumable: true })).toBeNull();
  });

  it.each([
    ["resume", { kind: "resume", attemptId: "v1", resumeUntil: NOW + DAY }],
    ["finish", { kind: "finish", attemptId: "v1" }],
  ] satisfies [string, StartState][])("lets an open v1 test (%s) come first", (_name, v1) => {
    expect(withV2Attempts(v1, [open("a2"), done("a1", 1)], C1, NOW, { resumable: true })).toBeNull();
  });

  it("starts the 30-day wait after the newest completed v2 test, with its report", () => {
    expect(withV2Attempts(START, [done("old", 20), done("new", 2)], C1, NOW, { resumable: true })).toEqual({
      state: { kind: "wait", completedAt: NOW - 2 * DAY, opensAt: NOW + 28 * DAY },
      route: { kind: "report", attemptId: "new", completedAt: NOW - 2 * DAY, path: "/account/report/new" },
    });
  });

  it("replaces Start again after an expired v1 test with the wait, when a v2 test was completed since", () => {
    expect(withV2Attempts({ kind: "expired", attemptId: "v1" }, [done("a1", 2)], C1, NOW, { resumable: true })?.state.kind).toBe("wait");
  });

  it("keeps a newer v1 wait, and takes a newer v2 one", () => {
    const v1Wait: StartState = { kind: "wait", completedAt: NOW - DAY, opensAt: NOW + 29 * DAY };
    expect(withV2Attempts(v1Wait, [done("a1", 2)], C1, NOW, { resumable: true })).toBeNull();
    const olderV1: StartState = { kind: "wait", completedAt: NOW - 5 * DAY, opensAt: NOW + 25 * DAY };
    expect(withV2Attempts(olderV1, [done("a1", 2)], C1, NOW, { resumable: true })?.route).toMatchObject({ kind: "report", attemptId: "a1" });
  });

  it("offers a retake once 30 days have passed since the last v2 test", () => {
    expect(withV2Attempts(START, [done("a1", 31)], C1, NOW, { resumable: true })).toEqual({ state: { kind: "start", retake: true }, route: null });
    expect(withV2Attempts({ kind: "start", retake: true }, [done("a1", 31)], C1, NOW, { resumable: true })).toBeNull();
  });

  it("finds the newest completed v2 report, and open attempts inside their window", () => {
    expect(newestV2Report([done("a", 9), done("b", 3), open("c")], C1)).toEqual({ attemptId: "b", completedAt: NOW - 3 * DAY, path: "/account/report/b" });
    expect(newestV2Report([open("c"), done("x", 1, { status: "expired" })], C1)).toBeNull();
    expect(hasOpenV2([open("c")], NOW)).toBe(true);
    expect(hasOpenV2([open("c", { resumeUntil: NOW - 1 }), done("a", 1)], NOW)).toBe(false);
  });

  it("folds each child's v2 attempts into the family's v1 states", () => {
    const v1 = new Map<string, StartState>([[C2, { kind: "resume", attemptId: "v1", resumeUntil: NOW + DAY }]]);
    const folded = foldV2States([C1, C2], v1, [done("a1", 2), open("a2", { childId: C2 }), done("a3", 9, { childId: C2 })], NOW, { resumable: true });
    expect(folded.states.get(C1)).toEqual({ kind: "wait", completedAt: NOW - 2 * DAY, opensAt: NOW + 28 * DAY });
    expect(folded.states.get(C2)).toEqual(v1.get(C2));
    expect(folded.v2Reports).toEqual(new Map([[C1, { path: "/account/report/a1", completedAt: NOW - 2 * DAY }], [C2, { path: "/account/report/a3", completedAt: NOW - 9 * DAY }]]));
    expect(v1.has(C1)).toBe(false);
  });
});
