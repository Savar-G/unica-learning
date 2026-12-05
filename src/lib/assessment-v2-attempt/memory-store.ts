// An in-memory AssessmentV2Store with the database's rules: one answer per position and per question of an attempt,
// every status change guarded on `in_progress`, and the answer insert and the expiry as the SQL functions of migration
// 20261204183500_assessment_v2_atomic_ops and the resume-email claim of 20261204193500 and 20261204201200 (each call runs to its end without an await, as one transaction).
// The facts column and the result record go through the same read-time bounds check as in the Supabase store
// (readStoredFacts), and the completion and facts writes are guarded on the column the same way.
import { randomUUID } from "node:crypto";
import { decodeFactsColumn, factsMatch, readStoredFacts } from "./facts-record";
import type { AssessmentV2Store, AttemptV2AnswerRow, AttemptV2Row } from "./types";

export interface MemoryAssessmentV2Store extends AssessmentV2Store {
  attempts: Map<string, AttemptV2Row>;
  answers: Map<string, AttemptV2AnswerRow[]>;
  /** resume_email_count of each attempt (0 when absent). */
  resumeEmails: Map<string, number>;
  /** assessment_v2_resume_sends: the time of each send in the global window, and nothing else. */
  resumeSends: string[];
}

export function memoryAssessmentV2Store({ uuid = randomUUID }: { uuid?: () => string } = {}): MemoryAssessmentV2Store {
  const attempts = new Map<string, AttemptV2Row>();
  const answers = new Map<string, AttemptV2AnswerRow[]>();
  const resumeEmails = new Map<string, number>();
  const resumeSends: string[] = [];
  const copy = <T>(value: T): T => structuredClone(value);
  return {
    attempts,
    answers,
    resumeEmails,
    resumeSends,
    async insertAttempt(row) {
      const id = uuid();
      attempts.set(id, {
        ...copy(row), id, status: "in_progress", lastAnswerAt: null, completedAt: null, result: null, flags: null, facts: null,
        parentId: null, childId: null, claimedAt: null, reportOnly: false,
      });
      answers.set(id, []);
      return id;
    },
    async readAttempt(id) {
      const attempt = attempts.get(id);
      if (!attempt) return null;
      const read = copy(attempt);
      return { attempt: { ...read, ...readStoredFacts(read, read, "json") }, answers: copy(answers.get(id) ?? []).sort((a, b) => a.position - b.position) };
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
      list.push(copy(answer));
      attempts.set(attemptId, { ...attempt, resumeUntil: times.resumeUntil, lastAnswerAt: answer.answeredAt });
      return { ok: true };
    },
    async completeAttempt(id, done, facts) {
      const attempt = attempts.get(id);
      if (!attempt || attempt.status !== "in_progress" || !factsMatch(decodeFactsColumn(attempt.facts, attempt), facts)) return false;
      attempts.set(id, { ...attempt, status: "completed", completedAt: done.completedAt, result: copy(done.result), flags: copy(done.flags) });
      return true;
    },
    async saveFacts(id, facts, expectedRevision) {
      const attempt = attempts.get(id);
      if (attempt?.status !== "in_progress" || !factsMatch(decodeFactsColumn(attempt.facts, attempt), expectedRevision)) return false;
      attempts.set(id, { ...attempt, facts: copy(facts) });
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
