import { randomUUID } from "node:crypto";
import { decodeFactsColumn, factsMatch, readStoredFacts } from "./facts-record";
import type { AssessmentV2Store, AttemptV2AnswerRow, AttemptV2Row } from "./types";

export interface MemoryAssessmentV2Store extends AssessmentV2Store {
  attempts: Map<string, AttemptV2Row>;
  answers: Map<string, AttemptV2AnswerRow[]>;
  resumeEmails: Map<string, number>;
  resumeSends: string[];
}

export function memoryAssessmentV2Store({ uuid = randomUUID }: { uuid?: () => string } = {}): MemoryAssessmentV2Store {
  const attempts = new Map<string, AttemptV2Row>();
  const answers = new Map<string, AttemptV2AnswerRow[]>();
  const resumeEmails = new Map<string, number>();
  const resumeSends: string[] = [];
  return {
    attempts,
    answers,
    resumeEmails,
    resumeSends,
    async insertAttempt(row) {
      const id = uuid();
      attempts.set(id, {
        ...structuredClone(row), id, status: "in_progress", lastAnswerAt: null, completedAt: null, result: null, flags: null, facts: null,
        parentId: null, childId: null, claimedAt: null, reportOnly: false,
      });
      answers.set(id, []);
      return id;
    },
    async readAttempt(id) {
      const attempt = attempts.get(id);
      if (!attempt) return null;
      const read = structuredClone(attempt);
      return { attempt: { ...read, ...readStoredFacts(read, read, "json") }, answers: structuredClone(answers.get(id) ?? []).sort((a, b) => a.position - b.position) };
    },
    async insertAnswer(attemptId, answer, times) {
      const attempt = attempts.get(attemptId);
      const list = answers.get(attemptId);
      if (!attempt || !list) return { ok: false, reason: "not_found" };
      if (attempt.status === "expired") return { ok: false, reason: "expired" };
      if (attempt.status !== "in_progress") return { ok: false, reason: "closed" };
      if (Date.parse(attempt.resumeUntil) < Date.parse(times.now)) {
        attempts.set(attemptId, { ...attempt, status: "expired" });
        return { ok: false, reason: "expired" };
      }
      if (list.some((a) => a.position === answer.position || a.questionId === answer.questionId)) return { ok: false, reason: "duplicate" };
      list.push(structuredClone(answer));
      attempts.set(attemptId, { ...attempt, resumeUntil: times.resumeUntil, lastAnswerAt: answer.answeredAt });
      return { ok: true };
    },
    async completeAttempt(id, done, facts) {
      const attempt = attempts.get(id);
      if (!attempt || attempt.status !== "in_progress" || !factsMatch(decodeFactsColumn(attempt.facts, attempt), facts)) return false;
      attempts.set(id, { ...attempt, status: "completed", completedAt: done.completedAt, result: structuredClone(done.result), flags: structuredClone(done.flags) });
      return true;
    },
    async saveFacts(id, facts, expectedRevision) {
      const attempt = attempts.get(id);
      if (attempt?.status !== "in_progress" || !factsMatch(decodeFactsColumn(attempt.facts, attempt), expectedRevision)) return false;
      attempts.set(id, { ...attempt, facts: structuredClone(facts) });
      return true;
    },
    async expireAttempt(id, now) {
      const attempt = attempts.get(id);
      if (attempt?.status !== "in_progress" || Date.parse(attempt.resumeUntil) >= Date.parse(now)) return false;
      attempts.set(id, { ...attempt, status: "expired" });
      return true;
    },
    async claimResumeEmail(id, now, { maxSends, globalMax, windowMinutes }) {
      const attempt = attempts.get(id);
      if (!attempt) return "not_found";
      if (attempt.status === "expired") return "expired";
      if (attempt.status !== "in_progress") return "closed";
      if (Date.parse(attempt.resumeUntil) < Date.parse(now)) {
        attempts.set(id, { ...attempt, status: "expired" });
        return "expired";
      }
      const sent = resumeEmails.get(id) ?? 0;
      if (sent >= maxSends) return "rate_limited";
      const since = Date.parse(now) - Math.max(windowMinutes, 1) * 60_000;
      const kept = resumeSends.filter((at) => Date.parse(at) >= since);
      resumeSends.splice(0, resumeSends.length, ...kept);
      if (kept.length >= globalMax) return "rate_limited";
      resumeSends.push(now);
      resumeEmails.set(id, sent + 1);
      return "allowed";
    },
  };
}
