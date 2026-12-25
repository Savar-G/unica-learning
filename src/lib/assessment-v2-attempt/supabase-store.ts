import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isPlainObject as isRec } from "@/lib/input-validation";
import type { Database } from "@/lib/database";
import { InvalidAttemptData, storedPlacement } from "./stored-placement";
import { readStoredFacts } from "./facts-record";
import { ASSESSMENT_V2_STATUSES, type AnswerInsert, type ResumeEmailClaim, type AssessmentV2Store, type AttemptV2AnswerRow, type AttemptV2Row, type AttemptV2Status, type FactsGuard } from "./types";

export type AssessmentV2Db = Pick<SupabaseClient, "from"> & Pick<SupabaseClient<Database>, "rpc">;

export const ANSWER_PAGE_ROWS = 1000;
const ATTEMPTS = "assessment_v2_attempts";
const ANSWERS = "assessment_v2_answers";
const ATTEMPT_COLUMNS = "id, access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, started_at, last_answer_at, resume_until, completed_at, result, flags, parent_id, child_id, claimed_at, report_only, retake_of, rushed_seen_at, facts_text:facts::text";
const ANSWER_COLUMNS = "position, level_id, topic_id, question_id, boxes, right, time_ms, away_count, away_ms, answered_at";

type Rec = Record<string, unknown>;
const text = (row: Rec, key: string): string => {
  const value = row[key];
  if (typeof value !== "string" || !value.trim()) throw new InvalidAttemptData(key);
  return value;
};
const textOrNull = (row: Rec, key: string): string | null => (row[key] === null || row[key] === undefined ? null : text(row, key));
const int = (row: Rec, key: string, min = 0): number => {
  const value = row[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > 2_147_483_647) throw new InvalidAttemptData(key);
  return value;
};
const isStatus = (value: unknown): value is AttemptV2Status => ASSESSMENT_V2_STATUSES.some((status) => status === value);

function attemptOf(row: unknown): AttemptV2Row {
  if (!isRec(row) || !isStatus(row.status)) throw new InvalidAttemptData("attempt");
  const placement = storedPlacement(row);
  const owner = { grade: int(row, "grade"), seed: int(row, "seed", -2_147_483_648), resumeUntil: text(row, "resume_until") };
  const { facts, result } = readStoredFacts({ facts: row.facts_text, result: row.result }, owner, "text");
  return {
    id: text(row, "id"), accessTokenHash: text(row, "access_token_hash"), status: row.status, ...owner,
    ...placement,
    startedAt: text(row, "started_at"), lastAnswerAt: textOrNull(row, "last_answer_at"),
    completedAt: textOrNull(row, "completed_at"), result,
    parentId: textOrNull(row, "parent_id"), childId: textOrNull(row, "child_id"),
    claimedAt: textOrNull(row, "claimed_at"), reportOnly: row.report_only === true, retakeOf: textOrNull(row, "retake_of"),
    rushedSeenAt: textOrNull(row, "rushed_seen_at"), facts,
  };
}

function answerOf(row: unknown, position: number): AttemptV2AnswerRow {
  if (!isRec(row) || int(row, "position") !== position || typeof row.right !== "boolean"
    || !Array.isArray(row.boxes) || !row.boxes.length || !row.boxes.every(box => typeof box === "string")) {
    throw new InvalidAttemptData("answer");
  }
  return {
    position, levelId: text(row, "level_id"), topicId: text(row, "topic_id"), questionId: text(row, "question_id"),
    boxes: row.boxes, right: row.right, timeMs: int(row, "time_ms"), awayCount: int(row, "away_count"), awayMs: int(row, "away_ms"),
    answeredAt: text(row, "answered_at"),
  };
}

function answerRowsOf(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new InvalidAttemptData("answer page");
  return value;
}

const fail = (what: string, error: { message: string }): never => {
  throw new Error(`assessment v2 ${what}: ${error.message}`);
};

const ANSWER_REFUSALS = ["duplicate", "closed", "expired", "not_found"] as const;
function answerInsertOf(value: unknown): AnswerInsert {
  if (value === "stored") return { ok: true };
  const reason = ANSWER_REFUSALS.find((r) => r === value);
  if (!reason) throw new Error(`assessment v2 insert answer: unexpected answer ${String(value)}`);
  return { ok: false, reason };
}

const RESUME_EMAIL_CLAIMS = ["allowed", "rate_limited", "expired", "closed", "not_found"] as const;
function resumeEmailClaimOf(value: unknown): ResumeEmailClaim {
  const claim = RESUME_EMAIL_CLAIMS.find((c) => c === value);
  if (!claim) throw new Error(`assessment v2 claim resume email: unexpected answer ${String(value)}`);
  return claim;
}

export function supabaseAssessmentV2Store(db: AssessmentV2Db): AssessmentV2Store {
  const updateOpen = async (what: string, id: string, patch: Rec, facts: FactsGuard): Promise<boolean> => {
    const update = db.from(ATTEMPTS).update(patch).eq("id", id).eq("status", "in_progress");
    // External (PostgREST / PostgreSQL jsonb): facts->revision performs numeric jsonb equality (matching 1.0 with 1), whereas ->> compares text and refuses writes.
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
      // External (PostgREST): one select is one database snapshot, so a completed attempt always comes with its last answer.
      const { data, error } = await db.from(ATTEMPTS).select(`${ATTEMPT_COLUMNS}, ${ANSWERS}(${ANSWER_COLUMNS})`).eq("id", id)
        .order("position", { referencedTable: ANSWERS, ascending: false }).limit(ANSWER_PAGE_ROWS, { referencedTable: ANSWERS }).maybeSingle();
      if (error) fail("read attempt", error);
      if (data === null) return null;
      const attempt = attemptOf(data);
      const answers: AttemptV2AnswerRow[] = [];
      let page = answerRowsOf(isRec(data) ? data[ANSWERS] : null);
      // External (PostgREST): max-rows silently caps embedded rows too. Newest first, the first position tells how many there are.
      const total = isRec(page[0]) ? int(page[0], "position") + 1 : 0;
      for (;;) {
        for (const row of page) answers.push(answerOf(row, total - 1 - answers.length));
        if (answers.length >= total) return { attempt, answers: answers.reverse() };
        const older = await db.from(ANSWERS).select(ANSWER_COLUMNS).eq("attempt_id", id).lt("position", total - answers.length)
          .order("position", { ascending: false }).limit(ANSWER_PAGE_ROWS);
        if (older.error) fail("read answers", older.error);
        page = answerRowsOf(older.data);
        if (!page.length) throw new InvalidAttemptData("answer page");
      }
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
