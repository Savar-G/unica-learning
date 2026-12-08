import { describe, expect, it } from "vitest";
import { DEFAULT_PLACEMENT_RULES } from "@/lib/assessment-v2";
import { isClearlyRushed } from "./report-reliability";
import type { StoredAttemptV2 } from "./types";

function stored(total: number, quickWrong: number, timeMs = 3999): StoredAttemptV2 {
  const time = "2026-12-05T19:00:00Z";
  return {
    attempt: {
      id: "test", accessTokenHash: "unused", grade: 6, seed: 1, rulesVersion: "test", rules: DEFAULT_PLACEMENT_RULES,
      ladderVersions: [], startedAt: time, resumeUntil: time, lastAnswerAt: time, completedAt: time,
      parentId: "parent", childId: "child", claimedAt: time, reportOnly: false, status: "completed", flags: null, facts: null,
      result: {
        status: "placed", rulesVersion: "test", start: { levelId: "six", topicId: "6-4" }, workingLevel: "six",
        cutStep: null, rootCauseStatus: "skipped", gapTopics: [], levelEvidence: [], topicStates: [], levels: [], answers: [],
      },
    },
    answers: Array.from({ length: total }, (_, position) => ({
      position, levelId: "six", topicId: "6-4", questionId: `question-${position}`, boxes: ["1"],
      timeMs, right: position >= quickWrong, awayCount: 0, awayMs: 0, answeredAt: time,
    })),
  };
}

describe("reports for clearly rushed tests", () => {
  it("requires at least 15 topic answers, at least half both wrong and faster than four seconds", () => {
    expect(isClearlyRushed(stored(14, 14))).toBe(false);
    expect(isClearlyRushed(stored(15, 7))).toBe(false);
    expect(isClearlyRushed(stored(15, 8))).toBe(true);
    expect(isClearlyRushed(stored(16, 8))).toBe(true);
    expect(isClearlyRushed(stored(16, 8, 4000))).toBe(false);
    const slowWrong = stored(16, 15);
    for (const answer of slowWrong.answers.slice(1, 15)) answer.timeMs = 7000;
    expect(isClearlyRushed(slowWrong)).toBe(false);
  });

  it("exempts a Clear result even with mostly very quick misses", () => {
    const clear = stored(20, 18);
    const result = clear.attempt.result;
    if (!result) throw new Error("Expected a result");
    result.status = "clear";
    result.start = null;
    expect(isClearlyRushed(clear)).toBe(false);
  });
});
