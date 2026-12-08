// The attempt store in Supabase (migration 20261204171000_assessment_v2_attempts). Pass a client with the secret key:
// both tables are service-role only. Rows are read as unknown and checked here, so the store needs only the narrow
// `from` and `rpc` seam below; answers are paged past PostgREST's cap of 1,000 rows. The answer insert and the expiry are
// the SQL functions of migration 20261204183500_assessment_v2_atomic_ops, each one transaction under the attempt's lock,
// and the resume-email send limit is assessment_v2_claim_resume_email (20261204193500, global window 20261204201200).
// The facts step is the facts column (20261205020002_assessment_v2_facts.sql), read as text so a JSON null stays apart
// from SQL null and the revision is checked as Postgres stores it; it and the result record's facts result go through
// the one read-time bounds check (readStoredFacts, replay from the row's grade and seed). The column is written only
// over the revision it was read at (compared as a jsonb number); the completion is guarded on the same revision.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlacementRules } from "@/lib/assessment-v2";
import type { Database } from "@/lib/database";
import type { PinnedLevel } from "@/lib/workbook-v2-bank/ladder-reader";
import { readStoredFacts } from "./facts-record";
import { ASSESSMENT_V2_STATUSES, type AnswerInsert, type ResumeEmailClaim, type AssessmentV2Store, type AttemptV2AnswerRow, type AttemptV2Flags, type AttemptV2Row, type AttemptV2Status, type FactsGuard } from "./types";

/** The two methods of a Supabase client the stores use: `from` reads rows as unknown, `rpc` calls the typed SQL functions. */
export type AssessmentV2Db = Pick<SupabaseClient, "from"> & Pick<SupabaseClient<Database>, "rpc">;

export const ANSWER_PAGE_ROWS = 1000;
const ATTEMPTS = "assessment_v2_attempts";
const ANSWERS = "assessment_v2_answers";
const ATTEMPT_COLUMNS = "id, access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, started_at, last_answer_at, resume_until, completed_at, result, flags, parent_id, child_id, claimed_at, report_only, retake_of, rushed_seen_at, facts_text:facts::text";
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
  const owner = { grade: int(row, "grade"), seed: int(row, "seed"), resumeUntil: text(row, "resume_until") };
  const { facts, result } = readStoredFacts({ facts: row.facts_text, result: row.result }, owner, "text");
  return {
    id: text(row, "id"), accessTokenHash: text(row, "access_token_hash"), status: row.status, ...owner,
    rulesVersion: text(row, "rules_version"), rules: row.rules as unknown as PlacementRules, ladderVersions: row.ladder_versions as PinnedLevel[],
    startedAt: text(row, "started_at"), lastAnswerAt: textOrNull(row, "last_answer_at"),
    completedAt: textOrNull(row, "completed_at"), result,
    flags: isRec(row.flags) ? (row.flags as unknown as AttemptV2Flags) : null, parentId: textOrNull(row, "parent_id"), childId: textOrNull(row, "child_id"),
    claimedAt: textOrNull(row, "claimed_at"), reportOnly: row.report_only === true, retakeOf: textOrNull(row, "retake_of"),
    rushedSeenAt: textOrNull(row, "rushed_seen_at"), facts,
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

const ANSWER_REFUSALS = ["duplicate", "closed", "expired", "not_found"] as const;
/** The answer of assessment_v2_insert_answer; anything else is a broken contract and throws. */
function answerInsertOf(value: unknown): AnswerInsert {
  if (value === "stored") return { ok: true };
  const reason = ANSWER_REFUSALS.find((r) => r === value);
  if (!reason) throw new Error(`assessment v2 insert answer: unexpected answer ${String(value)}`);
  return { ok: false, reason };
}

const RESUME_EMAIL_CLAIMS = ["allowed", "rate_limited", "expired", "closed", "not_found"] as const;
/** The answer of assessment_v2_claim_resume_email; anything else is a broken contract and throws. */
function resumeEmailClaimOf(value: unknown): ResumeEmailClaim {
  const claim = RESUME_EMAIL_CLAIMS.find((c) => c === value);
  if (!claim) throw new Error(`assessment v2 claim resume email: unexpected answer ${String(value)}`);
  return claim;
}

export function supabaseAssessmentV2Store(db: AssessmentV2Db): AssessmentV2Store {
  /** Updates an attempt still in progress whose facts column matches `facts`; true when a row changed. */
  const updateOpen = async (what: string, id: string, patch: Rec, facts: FactsGuard): Promise<boolean> => {
    const update = db.from(ATTEMPTS).update(patch).eq("id", id).eq("status", "in_progress");
    // `facts->revision` is jsonb, so PostgREST compares it with the jsonb number sent (`eq.1`): numerically, as the
    // decoder reads it (a stored 1.0 is 1). The text form (`->>`) would compare "1.0" with "1" and refuse every write.
    const guarded = facts === "any" ? update : facts === null ? update.is("facts", null) : update.eq("facts->revision", facts);
    const { data, error } = await guarded.select("id");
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
      const { data, error } = await db.rpc("assessment_v2_insert_answer", {
        p_attempt_id: attemptId, p_position: answer.position, p_level_id: answer.levelId, p_topic_id: answer.topicId, p_question_id: answer.questionId,
        p_boxes: answer.boxes, p_right: answer.right, p_time_ms: answer.timeMs, p_away_count: answer.awayCount, p_away_ms: answer.awayMs,
        p_answered_at: answer.answeredAt, p_now: times.now, p_resume_until: times.resumeUntil,
      });
      if (error) fail("insert answer", error);
      return answerInsertOf(data);
    },
    async completeAttempt(id, done, facts) {
      return updateOpen("complete attempt", id, { status: "completed", completed_at: done.completedAt, result: done.result, flags: done.flags }, facts);
    },
    async saveFacts(id, facts, expectedRevision) {
      return updateOpen("save facts", id, { facts }, expectedRevision);
    },
    async expireAttempt(id, now) {
      const { data, error } = await db.rpc("assessment_v2_expire_if_due", { p_attempt_id: id, p_now: now });
      if (error) fail("expire attempt", error);
      return data === true;
    },
    async claimResumeEmail(id, now, limits) {
      const { data, error } = await db.rpc("assessment_v2_claim_resume_email", {
        p_attempt_id: id, p_now: now, p_max_sends: limits.maxSends, p_global_max: limits.globalMax, p_window_minutes: limits.windowMinutes,
      });
      if (error) fail("claim resume email", error);
      return resumeEmailClaimOf(data);
    },
  };
}
