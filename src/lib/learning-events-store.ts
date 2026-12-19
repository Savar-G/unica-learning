import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { LearningEvent, LearningEventStore, NewLearningEvent } from "@/lib/learning-events";

type Row = Pick<Database["public"]["Tables"]["learning_events"]["Row"],
  | "id" | "idempotency_key" | "parent_id" | "child_id" | "source" | "question_source" | "workbook_id" | "workbook_page" | "workbook_question" | "assessment_id"
  | "assessment_question_id" | "skill_standard" | "skills" | "result" | "stuck_step" | "mistake" | "hints" | "time_ms" | "occurred_at" | "evidence_kind" | "evidence_id">;

const COLUMNS = "id, idempotency_key, parent_id, child_id, source, question_source, workbook_id, workbook_page, workbook_question, assessment_id, assessment_question_id, skill_standard, skills, result, stuck_step, mistake, hints, time_ms, occurred_at, evidence_kind, evidence_id";

// External (PostgREST): silently caps every response at max-rows (default 1,000) without error, requiring pagination.
const PAGE_SIZE = 1000;

function toRow(e: NewLearningEvent): Database["public"]["Tables"]["learning_events"]["Insert"] {
  const q = e.question;
  return {
    idempotency_key: e.key,
    parent_id: e.parentId,
    child_id: e.childId,
    source: e.source,
    question_source: q.source,
    workbook_id: q.source === "workbook" ? q.workbookId : null,
    workbook_page: q.source === "workbook" ? q.page : null,
    workbook_question: q.source === "workbook" ? q.question : null,
    assessment_id: q.source === "assessment" ? q.assessmentId : null,
    assessment_question_id: q.source === "assessment" ? q.questionId : null,
    skill_standard: e.skill.standard,
    skills: e.skill.skills,
    result: e.result,
    stuck_step: e.stuckStep,
    mistake: e.mistake,
    hints: e.hints,
    time_ms: e.timeMs,
    occurred_at: e.occurredAt,
    evidence_kind: e.evidence?.kind ?? null,
    evidence_id: e.evidence?.id ?? null,
  };
}

function fromRow(r: Row): LearningEvent {
  const question: NewLearningEvent["question"] = r.question_source === "workbook"
    ? { source: "workbook", workbookId: r.workbook_id!, page: r.workbook_page!, question: r.workbook_question! }
    : { source: "assessment", assessmentId: r.assessment_id!, questionId: r.assessment_question_id! };
  return {
    id: r.id,
    key: r.idempotency_key,
    parentId: r.parent_id,
    childId: r.child_id,
    source: r.source,
    question,
    skill: { standard: r.skill_standard, skills: r.skills },
    result: r.result,
    stuckStep: r.stuck_step,
    mistake: r.mistake,
    hints: r.hints,
    timeMs: r.time_ms,
    // External (PostgreSQL / PostgREST): formats UTC timestamptz with +00:00 instead of Z, requiring ISO UTC normalization.
    occurredAt: new Date(r.occurred_at).toISOString(),
    evidence: r.evidence_kind && r.evidence_id ? { kind: r.evidence_kind, id: r.evidence_id } : null,
  };
}

export function learningEventStore(admin: SupabaseClient<Database>, { pageSize = PAGE_SIZE } = {}): LearningEventStore {
  return {
    async insert(event) {
      const { data, error } = await admin.from("learning_events").insert(toRow(event)).select(COLUMNS).single();
      if (!error) return { created: true, event: fromRow(data) };
      if (error.code === "23503" || error.code === "55000") return { refused: error.message };
      // External (PostgreSQL): SQLSTATE 23505 (unique_violation) signals a duplicate idempotency key.
      if (error.code !== "23505") throw new Error(`learning event append: ${error.message}`);
      const stored = await admin.from("learning_events").select(COLUMNS).eq("idempotency_key", event.key).single();
      if (stored.error) throw new Error(`learning event load: ${stored.error.message}`);
      return { created: false, event: fromRow(stored.data) };
    },
    async range(childId, { from, to }) {
      const events = new Map<string, LearningEvent>();
      for (let offset = 0; ; ) {
        const { data, error } = await admin.from("learning_events").select(COLUMNS)
          .eq("child_id", childId).gte("occurred_at", from).lt("occurred_at", to)
          .order("occurred_at", { ascending: true }).order("id", { ascending: true })
          .range(offset, offset + pageSize - 1);
        if (error) throw new Error(`learning events load: ${error.message}`);
        if (data.length === 0) return [...events.values()].sort((x, y) => x.occurredAt.localeCompare(y.occurredAt) || x.id.localeCompare(y.id));
        for (const row of data) events.set(row.id, fromRow(row));
        offset += data.length;
      }
    },
  };
}
