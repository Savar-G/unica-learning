// A child's learning events as the admin profile page lists them, split out of src/lib/admin-store.ts: the row and the
// columns read for it.
import type { Database } from "@/lib/database";

/** One learning event as the admin page lists it (public.learning_events: admins read it). */
export interface LearningEventRow {
  id: string;
  occurred_at: string;
  source: Database["public"]["Tables"]["learning_events"]["Row"]["source"];
  question_source: Database["public"]["Tables"]["learning_events"]["Row"]["question_source"];
  workbook_id: string | null;
  workbook_page: number | null;
  workbook_question: number | null;
  assessment_id: string | null;
  assessment_question_id: string | null;
  skill_standard: string;
  result: Database["public"]["Tables"]["learning_events"]["Row"]["result"];
  stuck_step: string | null;
  mistake: string | null;
  hints: number;
  time_ms: number | null;
  evidence_kind: Database["public"]["Tables"]["learning_events"]["Row"]["evidence_kind"];
  evidence_id: string | null;
  /** A related question after a call (#1144): the call question's event, its text and the help. */
  related_event_id: string | null;
  generated_question: string | null;
  assistance: Database["public"]["Tables"]["learning_events"]["Row"]["assistance"];
}

export const EVENT_COLUMNS = "id, occurred_at, source, question_source, workbook_id, workbook_page, workbook_question, assessment_id, assessment_question_id, skill_standard, result, stuck_step, mistake, hints, time_ms, evidence_kind, evidence_id, related_event_id, generated_question, assistance";
