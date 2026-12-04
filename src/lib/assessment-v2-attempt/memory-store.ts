// An in-memory AssessmentV2Store with the database's rules: one answer per position and per question of an attempt,
// and every status change guarded on `in_progress`.
import { randomUUID } from "node:crypto";
import type { AssessmentV2Store, AttemptV2AnswerRow, AttemptV2Row } from "./types";

export interface MemoryAssessmentV2Store extends AssessmentV2Store {
  attempts: Map<string, AttemptV2Row>;
  answers: Map<string, AttemptV2AnswerRow[]>;
}

export function memoryAssessmentV2Store({ uuid = randomUUID }: { uuid?: () => string } = {}): MemoryAssessmentV2Store {
  const attempts = new Map<string, AttemptV2Row>();
  const answers = new Map<string, AttemptV2AnswerRow[]>();
  const copy = <T>(value: T): T => structuredClone(value);
  return {
    attempts,
    answers,
    async insertAttempt(row) {
      const id = uuid();
      attempts.set(id, {
        ...copy(row), id, status: "in_progress", lastAnswerAt: null, completedAt: null, result: null, flags: null,
        parentId: null, childId: null, claimedAt: null, reportOnly: false,
      });
      answers.set(id, []);
      return id;
    },
    async readAttempt(id) {
      const attempt = attempts.get(id);
      if (!attempt) return null;
      return { attempt: copy(attempt), answers: copy(answers.get(id) ?? []).sort((a, b) => a.position - b.position) };
    },
    async insertAnswer(attemptId, answer, times) {
      const attempt = attempts.get(attemptId);
      const list = answers.get(attemptId);
      if (!attempt || !list) throw new Error(`no attempt ${attemptId}`);
      if (list.some((a) => a.position === answer.position || a.questionId === answer.questionId)) return { ok: false, reason: "duplicate" };
      if (attempt.status !== "in_progress") return { ok: false, reason: "closed" };
      list.push(copy(answer));
      attempts.set(attemptId, { ...attempt, resumeUntil: times.resumeUntil, lastAnswerAt: times.lastAnswerAt });
      return { ok: true };
    },
    async completeAttempt(id, done) {
      const attempt = attempts.get(id);
      if (!attempt || attempt.status !== "in_progress") return false;
      attempts.set(id, { ...attempt, status: "completed", completedAt: done.completedAt, result: copy(done.result), flags: copy(done.flags) });
      return true;
    },
    async expireAttempt(id) {
      const attempt = attempts.get(id);
      if (attempt?.status === "in_progress") attempts.set(id, { ...attempt, status: "expired" });
    },
  };
}
