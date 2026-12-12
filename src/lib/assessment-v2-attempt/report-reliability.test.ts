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

  it("matches the integer threshold for every count through the 60-question placement bound and one beyond", () => {
    for (let total = 0; total <= 61; total++) {
      for (let wrong = 0; wrong <= total; wrong++) {
        const sample = stored(total, wrong);
        // At 3999 ms only the wrong answers qualify. Correct answers at the same speed stay in the denominator.
        const expected = total >= 15 && 2 * wrong >= total;
        expect(isClearlyRushed(sample), total + " answers, " + wrong + " fast errors").toBe(expected);
        if (wrong > 0) {
          sample.answers[wrong - 1].timeMs = 4000;
          expect(isClearlyRushed(sample)).toBe(total >= 15 && 2 * (wrong - 1) >= total);
        }
        sample.attempt.result = null;
        expect(isClearlyRushed(sample)).toBe(false);
      }
    }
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
