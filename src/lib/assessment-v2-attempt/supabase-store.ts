// The attempt store in Supabase (migration 20261204171000_assessment_v2_attempts). Pass a client with the secret key:
// both tables are service-role only. Rows are read as unknown and checked here, so the store needs only the narrow
// `from` seam below; answers are paged past PostgREST's cap of 1,000 rows. A used position or question is the
// database's unique violation (23505).
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlacementResult, PlacementRules } from "@/lib/assessment-v2";
import type { PinnedLevel } from "@/lib/workbook-v2-bank/ladder-reader";
import { ASSESSMENT_V2_STATUSES, type AssessmentV2Store, type AttemptV2AnswerRow, type AttemptV2Flags, type AttemptV2Row, type AttemptV2Status } from "./types";

/** The one method of a Supabase client the store uses. */
export type AssessmentV2Db = Pick<SupabaseClient, "from">;

export const ANSWER_PAGE_ROWS = 1000;
const ATTEMPTS = "assessment_v2_attempts";
const ANSWERS = "assessment_v2_answers";
const ATTEMPT_COLUMNS = "id, access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, started_at, last_answer_at, resume_until, completed_at, result, flags, parent_id, child_id, claimed_at, report_only";
const ANSWER_COLUMNS = "position, level_id, topic_id, question_id, boxes, right, time_ms, away_count, away_ms, answered_at";

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (row: Rec, key: string): string => {
  const value = row[key];
  if (typeof value !== "string") throw new Error(`assessment v2 row: ${key} is not text`);
  return value;
};
const textOrNull = (row: Rec, key: string): string | null => (row[key] === null || row[key] === undefined ? null : text(row, key));
const int = (row: Rec, key: string): number => {
  const value = row[key];
  if (typeof value !== "number" || !Number.isInteger(value)) throw new Error(`assessment v2 row: ${key} is not a whole number`);
  return value;
};
const isStatus = (value: unknown): value is AttemptV2Status => ASSESSMENT_V2_STATUSES.some((status) => status === value);

function attemptOf(row: unknown): AttemptV2Row {
  if (!isRec(row) || !isStatus(row.status) || !isRec(row.rules) || !Array.isArray(row.ladder_versions)) throw new Error("assessment v2 attempt row is malformed");
  return {
    id: text(row, "id"), accessTokenHash: text(row, "access_token_hash"), status: row.status, grade: int(row, "grade"), seed: int(row, "seed"),
    rulesVersion: text(row, "rules_version"), rules: row.rules as unknown as PlacementRules, ladderVersions: row.ladder_versions as PinnedLevel[],
    startedAt: text(row, "started_at"), lastAnswerAt: textOrNull(row, "last_answer_at"), resumeUntil: text(row, "resume_until"),
    completedAt: textOrNull(row, "completed_at"), result: isRec(row.result) ? (row.result as unknown as PlacementResult) : null,
    flags: isRec(row.flags) ? (row.flags as unknown as AttemptV2Flags) : null, parentId: textOrNull(row, "parent_id"), childId: textOrNull(row, "child_id"),
    claimedAt: textOrNull(row, "claimed_at"), reportOnly: row.report_only === true,
  };
}

function answerOf(row: unknown): AttemptV2AnswerRow {
  if (!isRec(row) || !Array.isArray(row.boxes) || typeof row.right !== "boolean") throw new Error("assessment v2 answer row is malformed");
  return {
    position: int(row, "position"), levelId: text(row, "level_id"), topicId: text(row, "topic_id"), questionId: text(row, "question_id"),
    boxes: row.boxes.map(String), right: row.right, timeMs: int(row, "time_ms"), awayCount: int(row, "away_count"), awayMs: int(row, "away_ms"),
    answeredAt: text(row, "answered_at"),
  };
}

const fail = (what: string, error: { message: string }): never => {
  throw new Error(`assessment v2 ${what}: ${error.message}`);
};

export function supabaseAssessmentV2Store(db: AssessmentV2Db): AssessmentV2Store {
  /** Updates an attempt still in progress; true when a row changed. */
  const updateOpen = async (what: string, id: string, patch: Rec): Promise<boolean> => {
    const { data, error } = await db.from(ATTEMPTS).update(patch).eq("id", id).eq("status", "in_progress").select("id");
    if (error) fail(what, error);
    return Array.isArray(data) && data.length > 0;
  };
  return {
    async insertAttempt(row) {
      const { data, error } = await db.from(ATTEMPTS).insert({
        access_token_hash: row.accessTokenHash, grade: row.grade, seed: row.seed, rules_version: row.rulesVersion, rules: row.rules,
        ladder_versions: row.ladderVersions, started_at: row.startedAt, resume_until: row.resumeUntil,
      }).select("id").single();
      if (error) fail("insert attempt", error);
      if (!isRec(data)) throw new Error("assessment v2 insert attempt: no id came back");
      return text(data, "id");
    },
    async readAttempt(id) {
      const { data, error } = await db.from(ATTEMPTS).select(ATTEMPT_COLUMNS).eq("id", id).maybeSingle();
      if (error) fail("read attempt", error);
      if (!data) return null;
      const answers: AttemptV2AnswerRow[] = [];
      for (let from = 0; ; from += ANSWER_PAGE_ROWS) {
        const page = await db.from(ANSWERS).select(ANSWER_COLUMNS).eq("attempt_id", id).order("position").range(from, from + ANSWER_PAGE_ROWS - 1);
        if (page.error) fail("read answers", page.error);
        const rows: unknown[] = Array.isArray(page.data) ? page.data : [];
        answers.push(...rows.map(answerOf));
        if (rows.length < ANSWER_PAGE_ROWS) break;
      }
      return { attempt: attemptOf(data), answers };
    },
    async insertAnswer(attemptId, answer, times) {
      if (!await updateOpen("move resume window", attemptId, { resume_until: times.resumeUntil, last_answer_at: times.lastAnswerAt })) return { ok: false, reason: "closed" };
      const { error } = await db.from(ANSWERS).insert({
        attempt_id: attemptId, position: answer.position, level_id: answer.levelId, topic_id: answer.topicId, question_id: answer.questionId,
        boxes: answer.boxes, right: answer.right, time_ms: answer.timeMs, away_count: answer.awayCount, away_ms: answer.awayMs, answered_at: answer.answeredAt,
      });
      if (error?.code === "23505") return { ok: false, reason: "duplicate" };
      if (error) fail("insert answer", error);
      return { ok: true };
    },
    async completeAttempt(id, done) {
      return updateOpen("complete attempt", id, { status: "completed", completed_at: done.completedAt, result: done.result, flags: done.flags });
    },
    async expireAttempt(id) {
      await updateOpen("expire attempt", id, { status: "expired" });
    },
  };
}
