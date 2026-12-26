import "server-only";
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toJson, type Database } from "@/lib/database";
import { isGrade, MISCONCEPTIONS, REPORTED_STRAND, type AdaptiveBlock, type Grade, type Question, type StartState } from "@/lib/assessment";
import { isUuid, toAttempt, type AttemptRow } from "@/lib/assessment-store";
import { isPlainObject } from "@/lib/input-validation";
import { retakeState, startStates, StoreError, type AttemptStore, type RetakeState } from "@/lib/test-attempt";
import { adminClient } from "@/lib/supabase-auth";
import type { FactsStore } from "@/lib/test-attempt";
import type { AnswerTimeline, ShownStore } from "@/lib/test-attempt";
import type { ContextStore } from "@/lib/test-attempt";
import type { AnswerEvents } from "@/lib/answer-events";
import { strokesPath, workPath } from "@/lib/work-payload";
import { WORK_BUCKET } from "@/lib/work-store";

const iso = (ms: number) => new Date(ms).toISOString();

const ATTEMPT_COLUMNS = "id, status, started_at, last_answer_at, resume_until, completed_at";
const TEST_COLUMNS = `${ATTEMPT_COLUMNS}, route, stage3_route, break_started_at, break_ended_at, help`;
const LEGACY_OR_VERSIONED_ADAPTIVE = "test->adaptive.is.null,test->adaptive->>version.not.is.null";
type TestRow = AttemptRow & Pick<Database["public"]["Tables"]["assessments"]["Row"], "route" | "stage3_route" | "break_started_at" | "break_ended_at" | "help">;

function isStoredQuestion(q: unknown): q is Question {
  const text = (value: unknown) => typeof value === "string";
  return isPlainObject(q) && text(q.id) && text(q.templateId) && isGrade(q.level)
    && text(q.strand) && Object.hasOwn(REPORTED_STRAND, q.strand)
    && (q.format === "choice" || q.format === "number") && typeof q.whiteboard === "boolean"
    && (q.showWork === undefined || typeof q.showWork === "boolean")
    && text(q.prompt) && text(q.readAloud) && text(q.answer)
    && isPlainObject(q.values) && Object.values(q.values).every(Number.isFinite)
    && Array.isArray(q.wrong) && q.wrong.every(w => isPlainObject(w) && text(w.value)
      && text(w.misconception) && Object.hasOwn(MISCONCEPTIONS, w.misconception))
    && (q.choices === undefined || (Array.isArray(q.choices) && q.choices.every(text)))
    && (q.say === undefined || (isPlainObject(q.say) && Object.values(q.say).every(text)))
    && (q.figure === undefined || (isPlainObject(q.figure) && q.figure.kind === "bars" && Array.isArray(q.figure.bars)
      && q.figure.bars.every(bar => isPlainObject(bar) && text(bar.label) && Number.isFinite(bar.value))));
}

function isStoredBlockList(blocks: unknown): blocks is AdaptiveBlock[] {
  return Array.isArray(blocks) && blocks.every(block => isPlainObject(block) && isGrade(block.level)
    && (block.purpose === "search" || block.purpose === "confirm" || block.purpose === "coverage" || block.purpose === "workbook-placement")
    && Array.isArray(block.questions) && block.questions.every(isStoredQuestion));
}

export function attemptStore(admin: SupabaseClient<Database>): AttemptStore {
  async function withAnswers(row: TestRow) {
    const { data, error } = await admin.from("answers")
      .select("question_id, response, time_ms").eq("assessment_id", row.id).order("position");
    if (error) throw new StoreError("answers load failed", error.message);
    return {
      attempt: toAttempt(row),
      answers: (data ?? []).map((a) => ({ questionId: a.question_id, response: a.response, timeMs: a.time_ms })),
      ...(row.break_started_at && { break: { startedAt: Date.parse(row.break_started_at), ended: row.break_ended_at != null } }),
      help: row.help,
      route: row.route,
      stage3Route: row.stage3_route,
    };
  }

  const load: AttemptStore["load"] = async (parent, id) => {
    const { data: row, error } = await admin.from("assessments").select(`${TEST_COLUMNS}, test`)
      .eq("id", id).eq("parent_id", parent).maybeSingle();
    if (error) throw new StoreError("load failed", error.message);
    return row && { ...await withAnswers(row), test: row.test };
  };

  return {
    ...factsStore(admin),
    ...shownStore(admin),
    ...contextStore(admin),
    async child(parent, childId) {
      const { data, error } = await admin.from("children").select("id, grade, province")
        .eq("id", childId).eq("parent_id", parent).maybeSingle();
      if (error) throw new StoreError("child load failed", error.message);
      if (!data) return null;
      const testFamily = await admin.from("test_accounts").select("parent_id").eq("parent_id", parent).maybeSingle();
      if (testFamily.error) throw new StoreError("test account load failed", testFamily.error.message);
      return { id: data.id, grade: data.grade as Grade, province: data.province, ...(testFamily.data && { workbookPlacement: true }) };
    },

    async attempts(parent, childId) {
      let query = admin.from("assessments").select(`child_id, seed, ${ATTEMPT_COLUMNS}, unreliable:placement->pace->unreliable`).eq("parent_id", parent);
      if (childId !== undefined) query = query.eq("child_id", childId);
      const { data, error } = await query;
      if (error) throw new StoreError("attempts load failed", error.message);
      return (data ?? []).map((row) => ({
        ...toAttempt(row),
        childId: row.child_id,
        seed: row.seed,
        ...(row.status === "completed" && row.unreliable === true ? { unreliable: true } : {}),
      }));
    },

    load,
    async loadQuestions(parent, id) {
      const { data: row, error } = await admin.from("assessments").select(`${TEST_COLUMNS},
        profile:test->profile, seed:test->seed, stage1:test->stage1, stage2:test->stage2, stage3:test->stage3,
        blocks:test->adaptive->blocks, locked:test->adaptive->locked, version:test->adaptive->version,
        complete:test->adaptive->complete, sufficientEvidence:test->adaptive->sufficientEvidence`)
        .eq("id", id).eq("parent_id", parent)
        .or(LEGACY_OR_VERSIONED_ADAPTIVE).maybeSingle();
      if (error) throw new StoreError("load failed", error.message);
      if (!row) return load(parent, id);
      const { profile, seed, stage1, stage2, stage3, blocks, locked, version, complete, sufficientEvidence } = row;
      if (!profile || !Number.isInteger(seed) || !Array.isArray(stage1) || !stage2) return load(parent, id);
      const test = { profile, seed, stage1, stage2, ...(stage3 && { stage3 }) };
      if (version === null) return { ...await withAnswers(row), test };
      if (!isStoredBlockList(blocks) || typeof locked !== "number" || !Number.isInteger(locked) || (version !== 1 && version !== 2)
        || typeof complete !== "boolean" || typeof sufficientEvidence !== "boolean") return load(parent, id);
      return {
        ...await withAnswers(row),
        test: { ...test, adaptive: { blocks, locked, version, complete, sufficientEvidence } },
      };
    },

    async expire(id, now) {
      const { error } = await admin.from("assessments").update({ status: "expired" })
        .eq("id", id).eq("status", "in_progress")
        .or(`resume_until.lt.${iso(now)},and(test->adaptive->>complete.eq.true,test->adaptive->>sufficientEvidence.eq.false)`);
      if (error) throw new StoreError("expire failed", error.message);
    },

    async openAnswerWindow(id, now, until) {
      const { data, error } = await admin.from("assessments").update({ resume_until: iso(until) })
        .eq("id", id).eq("status", "in_progress").gte("resume_until", iso(now)).select("id");
      if (error) throw new StoreError("deadline update failed", error.message);
      return (data ?? []).length === 1;
    },

    async recordAnswerTime(id, at) {
      const time = iso(at);
      const { error } = await admin.from("assessments").update({ last_answer_at: time })
        .eq("id", id).or(`last_answer_at.is.null,last_answer_at.lt."${time}"`);
      if (error) throw new StoreError("answer time save failed", error.message);
    },

    async undoAnswerWindow(id, until, previous) {
      const { error } = await admin.from("assessments").update({ resume_until: iso(previous) })
        .eq("id", id).eq("resume_until", iso(until));
      if (error) throw new StoreError("deadline undo failed", error.message);
    },

    async storeDrawing(parent, id, questionId, png) {
      const path = workPath(parent, id, questionId, randomBytes(6).toString("hex"));
      const { error } = await admin.storage.from(WORK_BUCKET).upload(path, png, { contentType: "image/png", upsert: false, cacheControl: "3600" });
      if (error) throw new StoreError("upload failed", error.message);
      return path;
    },

    async removeDrawing(path) {
      const { error } = await admin.storage.from(WORK_BUCKET).remove([path]);
      if (error) throw new StoreError("remove failed", error.message);
    },

    async storeStrokes(parent, id, questionId, json) {
      const path = strokesPath(parent, id, questionId, randomBytes(6).toString("hex"));
      const { error } = await admin.storage.from(WORK_BUCKET).upload(path, json, { contentType: "application/json", upsert: false, cacheControl: "3600" });
      if (error) throw new StoreError("upload failed", error.message);
      return path;
    },

    async removeStrokes(path) {
      const { error } = await admin.storage.from(WORK_BUCKET).remove([path]);
      if (error) throw new StoreError("remove failed", error.message);
    },

    async insertAnswer(id, answer) {
      const { error } = await admin.from("answers").insert({
        assessment_id: id,
        position: answer.position,
        question_id: answer.questionId,
        template_id: answer.templateId,
        values: answer.values,
        response: answer.response,
        correct: answer.correct,
        misconception: answer.misconception,
        time_ms: answer.timeMs,
        work_required: answer.workRequired,
        work_path: answer.workPath,
        work_text: answer.workText,
        strokes_path: answer.strokesPath ?? null,
        ...timelineColumns(answer.timeline),
      });
      if (error?.code === "23505") return "taken";
      if (error) throw new StoreError("answer save failed", error.message);
      return "stored";
    },

    async answerEvents(id, position) {
      const { data, error } = await admin.from("answers").select("answer_changes, read_aloud_count, read_aloud_at_ms, away_count, away_ms")
        .eq("assessment_id", id).eq("position", position).maybeSingle();
      if (error) throw new StoreError("answer events load failed", error.message);
      return data ? eventsOf(data) : null;
    },

    async answerWork(id, positions) {
      if (!positions.length) return [];
      const { data, error } = await admin.from("answers").select("position, work_path, work_text, strokes_path")
        .eq("assessment_id", id).in("position", [...positions]);
      if (error) throw new StoreError("answer work load failed", error.message);
      return Promise.all((data ?? []).map(async (row) => {
        let strokes: string | null = null;
        if (row.strokes_path) {
          const { data: file, error: fileError } = await admin.storage.from(WORK_BUCKET).download(row.strokes_path);
          if (fileError || !file) console.error("[strokes] download failed", fileError?.message ?? "no file");
          else strokes = await file.text();
        }
        return { position: row.position, workPath: row.work_path, workText: row.work_text, strokesPath: row.strokes_path, strokes };
      }));
    },

    async changeAnswer(id, { position, questionId, response, correct, misconception, timeMs, answeredAt, events, work }, unansweredFrom) {
      const { answered_at, answer_changes, read_aloud_count, read_aloud_at_ms, away_count, away_ms } = timelineColumns({ shownAt: null, answeredAt, events });
      const answer = {
        p_assessment: id,
        p_position: position,
        p_question_id: questionId,
        p_unanswered_from: unansweredFrom,
        p_response: response,
        p_correct: correct,
        p_misconception: misconception,
        p_time_ms: timeMs,
        p_answered_at: answered_at,
        p_answer_changes: toJson(answer_changes),
        p_read_aloud_count: read_aloud_count,
        p_read_aloud_at_ms: read_aloud_at_ms,
        p_away_count: away_count,
        p_away_ms: away_ms,
      };
      type Replaced = { work_path: string | null; strokes_path: string | null } | null;
      let replaced: Replaced;
      if (work?.keepDrawing) {
        const { data, error } = await admin.rpc("change_answer_keep_drawing", { ...answer, p_work_text: work.workText });
        if (error) throw new StoreError("answer change failed", error.message);
        replaced = data as Replaced;
      } else {
        const { data, error } = await admin.rpc("change_answer", {
          ...answer,
          p_work_changed: work !== undefined,
          p_work_path: work?.workPath ?? null,
          p_work_text: work?.workText ?? null,
          p_strokes_path: work?.strokesPath ?? null,
        });
        if (error) throw new StoreError("answer change failed", error.message);
        replaced = data as Replaced;
      }
      return replaced ? { workPath: replaced.work_path, strokesPath: replaced.strokes_path } : "closed";
    },

    async lockStage1(id, { route, answers }) {
      const { data, error } = await admin.rpc("lock_stage1", {
        p_assessment: id,
        p_route: route,
        p_answers: answers.map((a) => [a.questionId, a.response]),
      });
      if (error) throw new StoreError("route save failed", error.message);
      const answer: string = data;
      if (answer === "changed" || answer === "closed" || answer === "up" || answer === "stay" || answer === "down") return answer;
      throw new StoreError("route save failed", `unexpected answer ${JSON.stringify(answer)}`);
    },

    async lockStage2(id, { stage3Route, answers, resumeUntil }) {
      const { data, error } = await admin.rpc("lock_stage2", {
        p_assessment: id,
        p_stage3_route: stage3Route,
        p_answers: answers.map((a) => [a.questionId, a.response]),
        p_resume_until: iso(resumeUntil),
      });
      if (error) throw new StoreError("stage 2 lock failed", error.message);
      const answer = data as string | null;
      if (answer === "up" || answer === "down" || answer === "none" || answer === "changed" || answer === "closed") return answer;
      throw new StoreError("stage 2 lock failed", `unexpected answer ${JSON.stringify(answer)}`);
    },

    async lockBlock(id, { expected, adaptive, answers, resumeUntil }) {
      const { data, error } = await admin.rpc("lock_assessment_block", {
        p_assessment: id, p_expected: expected, p_adaptive: toJson(adaptive),
        p_answers: answers.map(a => [a.questionId, a.response, a.timeMs]), p_resume_until: iso(resumeUntil),
      });
      if (error) throw new StoreError("block lock failed", error.message);
      if (data !== "stored" && data !== "changed" && data !== "closed") throw new StoreError("block lock failed", "invalid result");
      return data;
    },
    async complete(id, { at, placement, help, answers }) {
      const { data, error } = await admin.rpc("complete_test_v2", {
        p_assessment: id,
        p_completed_at: iso(at),
        p_placement: toJson(placement),
        p_help: help,
        p_answers: answers.map((a) => [a.questionId, a.response, a.timeMs]),
      });
      if (error) throw new StoreError("finish failed", error.message);
      const answer: string = data;
      return answer === "changed" ? "changed" : "done";
    },

    async create(parent, child, { attempt, seed, test }) {
      const { data, error } = await admin.from("assessments")
        .insert({
          parent_id: parent,
          child_id: child.id,
          seed,
          grade: child.grade,
          province: child.province,
          test,
          ...(test.adaptive && { route: "stay" as const }),
          started_at: iso(attempt.startedAt),
          resume_until: iso(attempt.resumeUntil),
        })
        .select("id").single();
      if (error?.code === "23505") return "taken";
      if (error) throw new StoreError("start failed", error.message);
      return { id: data.id };
    },
  };
}

export async function parentStartStates(parent: string, childId?: string): Promise<Map<string, StartState>> {
  if (childId !== undefined && !isUuid(childId)) return new Map();
  const admin = adminClient();
  if (!admin) return new Map();
  return (await startStates(attemptStore(admin), parent, Date.now(), childId)) ?? new Map();
}

export async function parentStartStatesOrNull(parent: string, childId: string): Promise<Map<string, StartState> | null> {
  if (!isUuid(childId)) return new Map();
  const admin = adminClient();
  if (!admin) return null;
  return startStates(attemptStore(admin), parent, Date.now(), childId);
}

function factsStore(admin: SupabaseClient<Database>): FactsStore {
  return {
    async factsOwner(parent, id) {
      const { data: row, error } = await admin.from("assessments").select(`${ATTEMPT_COLUMNS}, profile:test->profile, seed:test->seed`)
        .eq("id", id).eq("parent_id", parent)
        .maybeSingle();
      if (error) throw new StoreError("load failed", error.message);
      return row ? { attempt: toAttempt(row), profile: row.profile, seed: row.seed } : null;
    },

    async loadFacts(id) {
      const { data: row, error } = await admin.from("assessment_facts").select("started_at, test").eq("assessment_id", id)
        .maybeSingle();
      if (error) throw new StoreError("load failed", error.message);
      if (!row) return null;
      const { data: answers, error: answersError } = await admin.from("fact_answers").select("fact_id, response, at_ms, browser_ms")
        .eq("assessment_id", id).order("position");
      if (answersError) throw new StoreError("answers load failed", answersError.message);
      return {
        startedAt: Date.parse(row.started_at),
        test: row.test,
        answers: (answers ?? []).map((a) => ({ factId: a.fact_id, response: a.response, atMs: a.at_ms, browserMs: a.browser_ms })),
      };
    },

    async insertFacts(id, { startedAt, test }) {
      const { error } = await admin.from("assessment_facts").insert({ assessment_id: id, started_at: iso(startedAt), test });
      if (error?.code === "23505") return "taken";
      if (error) throw new StoreError("start failed", error.message);
      return "stored";
    },

    async insertFactAnswer(id, { position, factId, response, correct, atMs, serverMs, browserMs }) {
      const { error } = await admin.from("fact_answers").insert({
        assessment_id: id, position, fact_id: factId, response, correct, at_ms: Math.round(atMs), server_ms: Math.round(serverMs), browser_ms: browserMs,
      });
      if (error?.code === "23505") return "taken";
      if (error) throw new StoreError("answer save failed", error.message);
      return "stored";
    },
  };
}

function shownStore(admin: SupabaseClient<Database>): ShownStore {
  return {
    async recordShown(id, { position, questionId, at }) {
      const { error } = await admin.from("question_shows")
        .upsert({ assessment_id: id, position, question_id: questionId, shown_at: iso(at) }, { onConflict: "assessment_id,position", ignoreDuplicates: true });
      if (error) throw new StoreError("shown time save failed", error.message);
    },

    async shownAt(id, position) {
      const { data, error } = await admin.from("question_shows").select("question_id, shown_at")
        .eq("assessment_id", id).eq("position", position).maybeSingle();
      if (error) throw new StoreError("shown time load failed", error.message);
      return data ? { position, questionId: data.question_id, at: Date.parse(data.shown_at) } : null;
    },
  };
}

function timelineColumns({ shownAt, answeredAt, events }: AnswerTimeline) {
  return {
    shown_at: shownAt === null ? null : iso(shownAt),
    answered_at: iso(answeredAt),
    answer_changes: events?.changes ?? null,
    read_aloud_count: events?.readAloud.count ?? null,
    read_aloud_at_ms: events?.readAloud.atMs ?? null,
    away_count: events?.away.count ?? null,
    away_ms: events?.away.ms ?? null,
  };
}

interface EventColumns {
  answer_changes: AnswerEvents["changes"] | null;
  read_aloud_count: number | null;
  read_aloud_at_ms: number[] | null;
  away_count: number | null;
  away_ms: number | null;
}

function eventsOf(row: EventColumns): AnswerEvents | null {
  const { answer_changes, read_aloud_count, read_aloud_at_ms, away_count, away_ms } = row;
  if (answer_changes === null || read_aloud_count === null || read_aloud_at_ms === null || away_count === null || away_ms === null) return null;
  return { changes: answer_changes, readAloud: { count: read_aloud_count, atMs: read_aloud_at_ms }, away: { count: away_count, ms: away_ms } };
}

function contextStore(admin: SupabaseClient<Database>): ContextStore {
  return {
    async recordDevice(id, device) {
      const { error } = await admin.from("assessments").update({ device })
        .eq("id", id).eq("status", "in_progress").is("device", null);
      if (error) throw new StoreError("device save failed", error.message);
    },

    async startBreak(id, at) {
      const { error } = await admin.from("assessments").update({ break_started_at: iso(at) })
        .eq("id", id).eq("status", "in_progress").gte("resume_until", iso(at)).is("break_started_at", null);
      if (error) throw new StoreError("break save failed", error.message);
    },

    async endBreak(id, { at, skipped, lengthMs }) {
      const ended = { break_ended_at: iso(at), break_skipped: skipped, break_ms: lengthMs };
      for (let round = 0; round < 2; round++) {
        const after = await admin.from("assessments").update(ended)
          .eq("id", id).in("status", ["in_progress", "completed"]).gte("resume_until", iso(at)).not("break_started_at", "is", null).is("break_ended_at", null).select("id");
        if (after.error) throw new StoreError("break save failed", after.error.message);
        if ((after.data ?? []).length > 0) return;
        const first = await admin.from("assessments").update({ ...ended, break_started_at: iso(at - lengthMs) })
          .eq("id", id).in("status", ["in_progress", "completed"]).gte("resume_until", iso(at)).is("break_started_at", null).is("break_ended_at", null).select("id");
        if (first.error) throw new StoreError("break save failed", first.error.message);
        if ((first.data ?? []).length > 0) return;
      }
    },
  };
}

export async function parentRetakeState(parent: string, childId: string): Promise<RetakeState | null> {
  if (!isUuid(childId)) return null;
  const admin = adminClient();
  if (!admin) return null;
  return retakeState(attemptStore(admin), parent, childId, Date.now());
}
