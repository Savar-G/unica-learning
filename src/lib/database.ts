import type { Database as Generated, Json } from "@/lib/database.types";
import type { AdStep } from "@/lib/ad-visit-steps";
import type { MathHelp } from "@/lib/learning-style";
import type { AnswerChange } from "@/lib/answer-events";
import type { EventResult, EventSource, EvidenceKind } from "@/lib/learning-events";
import type { QuestionRef } from "@/lib/question-package";
import type { AnonymousTestCopy, AttemptStatus, FactsTest, HelpAnswer, Placement, Province, ReportModel, Route, SkillEvidence, SkillState, SkillStateReason, Stage3Route, StoredTest } from "@/lib/assessment";
import type { KnownPlan } from "@/lib/parent-plan";
import type { LogKind, LogStatus } from "@/lib/reminders";
import type { SendKind, SendOutcome } from "@/lib/email-send-kinds";
import type { PlanId } from "@/lib/site";
import type { SheetHelpEmailState } from "@/lib/sheet-help-state";
import type { ScanCalibrationResult } from "@/lib/scan-crops";
import type { ScanBlockedReason, ScanCalibrationState, ScanJobState, ScanPhotoState, ScanRejectReason } from "@/lib/scan-states";
import type { TestDevice } from "@/lib/test-context";
import type { StoredReview } from "@/lib/work-review";
import type { WorkbookStatus } from "@/lib/workbook-content";
import type { DraftRendering, RenderProblem, StoredPage, StoredWorkbook, StoredCall } from "@/lib/stored-workbook";
import type { RunError, RunFrame, RunRunner, RunSolve, RunStatus, RunStep } from "@/lib/workbook-run-record";
import type { AiCallRecord, AiProvider } from "@/lib/ai-fallback";
import type { AiCallKind } from "@/lib/workbook-ai";
import type { PagePrintContract, PrintedRegion, ScanManifest, TeachingContext } from "@/lib/workbook-print-contract";
import type { BoardHistory } from "@/lib/board-history";
import type { Outcome, WordingHistory } from "@/lib/maya";
import type { AlertStatus, CallKind, CallRecord, CallStatus, FlagLevel } from "@/lib/maya-call";
import type { CallNote, NoteFacts, NoteTranscriptLine } from "@/lib/maya-call-note";
import type { MayaTrace } from "@/lib/maya-trace";
import type { WorkbookDelivery, WorkbookEmailKind, WorkbookEmailStatus } from "@/lib/workbook-email";
import type { ConnectionKind } from "@/lib/maya-voice";
import type { CommentRoute } from "@/lib/workbook-comment-route";
import type { LayoutEditPlan } from "@/lib/workbook-layout-edit";
import type { QuestionGate } from "@/lib/workbook-gates";
import type { PageGate } from "@/lib/workbook-page-gates";
import type { GateOutcome } from "@/lib/workbook-run-gates";
import type { AnswerKind, AnswerPart, Step } from "@/lib/workbook-v2/contract";
import type { AllocationRecord, TimeLogReadingState, WorkbookGenerator } from "@/lib/workbook-v2-publish/types";
import type { BankItemStatus, BankLevelStatus, BankSheetKind, JsonObject, SheetBasis } from "@/lib/workbook-v2-bank/types";
import type { CurriculumFounder, CurriculumSheetStatus, CurriculumSignoffScope } from "@/lib/admin-curriculum";

export type { Json };

// The schema types every Supabase client uses: the generated types (src/lib/database.types.ts, `npm run db:types`)
// with two corrections, both checked against the generated types, so a name that is not there fails the build.

// 1. What a column holds where the schema says less: a check constraint limits a text column to a few values, and a
// jsonb column holds the type the site writes to it. Each entry keeps the column's null; a column that is not jsonb
// can only narrow. Reads, inserts and updates of these columns take these types.
// The Supabase CLI (2.118+) types a NOT NULL json or jsonb column as NonNullable<Json>; reads and writes keep it Json.
type JsonColumns<T> = { [C in keyof T]: NonNullable<Json> extends T[C] ? T[C] | null : T[C] };
type GenTbls = Generated["public"]["Tables"];
type Tbls = { [N in keyof GenTbls]: { [P in keyof GenTbls[N]]: P extends "Row" | "Insert" | "Update" ? JsonColumns<GenTbls[N][P]> : GenTbls[N][P] } };
type ColumnTypes = KnownColumns<{
  ad_visit_steps: { step: AdStep };
  anonymous_tests: { copy: AnonymousTestCopy };
  answers: { answer_changes: AnswerChange[] | null };
  assessment_facts: { test: FactsTest };
  assessments: { status: AttemptStatus; province: Province; route: Route | null; stage3_route: Stage3Route | null; help: HelpAnswer | null; test: StoredTest; placement: Placement | null; device: TestDevice | null };
  bank_levels: { status: BankLevelStatus; config: JsonObject; basis: JsonObject | null };
  bank_topics: { status: BankItemStatus; basis: JsonObject | null };
  bank_sheets: { status: BankItemStatus; kind: BankSheetKind; content: JsonObject; basis: SheetBasis };
  bank_questions: { status: BankItemStatus; slots: JsonObject; phrasings: Json[]; basis: JsonObject | null };
  bank_scenarios: { status: BankItemStatus; content: JsonObject; basis: JsonObject | null };
  bank_curriculum_signoffs: { scope: CurriculumSignoffScope; founder: CurriculumFounder };
  bank_curriculum_missing_sheets: { status: CurriculumSheetStatus };
  bank_region_packs: { status: BankItemStatus; units: JsonObject; coins: JsonObject; spelling: JsonObject; grade_names: JsonObject | null; basis: JsonObject | null };
  card_setups: { plan: PlanId };
  child_plan_states: { kind: KnownPlan["kind"] };
  children: { province: Province; math_help: MathHelp | null };
  email_log: { kind: LogKind; status: LogStatus | null };
  email_sends: { kind: SendKind; outcome: SendOutcome };
  learning_events: { source: EventSource; question_source: QuestionRef["source"]; result: EventResult; evidence_kind: EvidenceKind | null };
  maya_calls: {
    kind: CallKind; mode: CallRecord["mode"]; question_source: QuestionRef["source"]; status: CallStatus; versions: CallRecord["versions"];
    outcome_reason: Outcome["reason"] | null; assistance: Outcome["assistance"] | null; paper_status: Outcome["paperStatus"] | null;
    understanding: Outcome["understanding"] | null; safety_severity: Outcome["safetySeverity"]; live: NonNullable<CallRecord["live"]> | null;
    trace: MayaTrace | null; board_history: BoardHistory | null; child_ink: BoardHistory | null; flag: FlagLevel | null; note_pending: CallRecord["notePending"];
  };
  maya_call_notes: { facts: NoteFacts; sentences: string[]; writer: CallNote["writer"]; transcript: NoteTranscriptLine[] };
  maya_call_connections: { kind: ConnectionKind };
  maya_call_alerts: { level: FlagLevel; status: AlertStatus };
  maya_demo_children: { made_by: "maya-demo-child" };
  maya_wording_history: { heard: WordingHistory };
  parents: { source: Record<string, string> };
  reports: { model: ReportModel };
  skill_state_history: { state: SkillState; reason: SkillStateReason; evidence_source: SkillEvidence };
  work_reviews: { kind: StoredReview["kind"]; confidence: StoredReview["confidence"] };
  scan_calibrations: { state: ScanCalibrationState; result: ScanCalibrationResult | null };
  sheet_help_notices: { email_state: SheetHelpEmailState };
  scan_photos: { state: ScanPhotoState; reject_reason: ScanRejectReason | null };
  scan_marking_jobs: { state: ScanJobState; blocked_reason: ScanBlockedReason | null };
  workbooks: { status: WorkbookStatus; print_manifest: ScanManifest | null; generator: WorkbookGenerator; font_hashes: Record<string, string> | null };
  workbook_item_answers: { answer_kind: AnswerKind; accepted_forms: string[]; parts: AnswerPart[]; worked_steps: Step[] };
  workbook_time_logs: { reading_state: TimeLogReadingState };
  workbook_v2_allocations: { allocation: AllocationRecord };
  workbook_pages: { print_contract: PagePrintContract | null };
  workbook_questions: { regions: PrintedRegion[] | null; teaching: TeachingContext | null };
  workbook_drafts: { draft: StoredWorkbook };
  workbook_comments: { route: CommentRoute };
  workbook_edits: { edit_kind: "question" | "layout"; layout_plan: LayoutEditPlan | null };
  workbook_emails: { kind: WorkbookEmailKind; status: WorkbookEmailStatus; delivery: WorkbookDelivery | Record<string, never> };
  workbook_runs: { status: RunStatus; step: RunStep | null; errors: RunError[]; runner: RunRunner };
  workbook_draft_revisions: { kind: "generated" | "edit" | "redo-page"; content: StoredWorkbook | null; rendering: DraftRendering | null; render_problems: RenderProblem[] };
  workbook_audit: { detail: Record<string, Json | undefined> };
  workbook_run_pages: { page: StoredPage };
  workbook_run_calls: { call: StoredCall };
  workbook_run_solves: { verdict: RunSolve["verdict"]; log: RunSolve["log"] };
  workbook_run_gates: { outcome: GateOutcome; flags: (QuestionGate | PageGate)[]; probabilities: Partial<Record<QuestionGate | PageGate, number>> };
  workbook_run_frames: { frame: RunFrame };
  workbook_run_ai_calls: { kind: AiCallKind; provider: AiProvider; outcome: AiCallRecord["outcome"] };
  workbook_workers: { primary_ai: AiProvider };
}>;
type Fits<T, Column> = Json extends Column ? T
  : (null extends T ? 1 : 0) extends (null extends Column ? 1 : 0) ? (NonNullable<T> extends NonNullable<Column> ? T : never) : never;
type KnownColumns<T extends { [N in keyof T]: N extends keyof Tbls ? { [C in keyof T[N]]: C extends keyof Tbls[N]["Row"] ? Fits<T[N][C], Tbls[N]["Row"][C]> : never } : never }> = T;
type ApplyColumnTypes<T, C> = { [K in keyof T]: K extends keyof C ? C[K] : T[K] };
// TODO(admin-assessment): migration 20261208181151_admin_assessment_v2_overview.sql adds waitlist_joins.v2_attempt_id and
// is not applied yet. Once it is, run `npm run db:types` and drop PendingColumns (the generated types then have it).
type PendingColumns = {
  waitlist_joins: { Row: { v2_attempt_id: string | null }; Insert: { v2_attempt_id?: string | null }; Update: { v2_attempt_id?: string | null } };
};
type WithPending<N, T> = N extends keyof PendingColumns
  ? { [P in keyof T]: P extends keyof PendingColumns[N] ? Omit<T[P], keyof PendingColumns[N][P]> & PendingColumns[N][P] : T[P] }
  : T;
type DbTables = {
  [N in keyof Tbls]: WithPending<N, N extends keyof ColumnTypes
    ? { [P in keyof Tbls[N]]: P extends "Row" | "Insert" | "Update" ? ApplyColumnTypes<Tbls[N][P], ColumnTypes[N]> : Tbls[N][P] }
    : Tbls[N]>;
};

// 2. The generator types every function argument as not null, because Postgres cannot mark one NOT NULL. NullArgs
// lists the arguments a call sends as null; each function's SQL reads null there as "none".
type Fns = Generated["public"]["Functions"];
type KnownArgs<T extends { [F in keyof T]: F extends keyof Fns ? keyof Fns[F]["Args"] : never }> = T;
type AnswerNulls = "p_misconception" | "p_read_aloud_count" | "p_read_aloud_at_ms" | "p_away_count" | "p_away_ms" | "p_work_text";
type NullArgs = KnownArgs<{
  // A null user id resolves the Auth recipient of an open report link without claiming it.
  assessment_v2_claim_by_link: "p_user_id";
  // Existing-family saves omit parent setup fields; one of existing child id or first name is sent.
  assessment_v2_save_report: "p_email" | "p_parent_name" | "p_finish_claim" | "p_existing_child_id" | "p_first_name";
  // Optional child creation id, region columns, and interests.
  add_family_child: "p_child_id" | "p_country" | "p_subdivision" | "p_interests";
  record_customer_activity: "p_child" | "p_book" | "p_page" | "p_note";
  admin_customer_history: "p_parent" | "p_child" | "p_book" | "p_type" | "p_actor" | "p_after_at" | "p_after_key";
  admin_customer_children: "p_parent" | "p_child" | "p_after" | "p_book" | "p_books_before";
  admin_customer_book: "p_parent" | "p_child";
  // Saved-preview reads send no new payload or hash.
  workbook_preview_command: "p_payload" | "p_hash";
  // A Book 1 baseline read sends no payload or hash.
  workbook_book1_baseline_command: "p_payload" | "p_hash";
  // A first recovery page has no cursor; delivery-only inactivity has no receipt.
  list_workbook_scan_recovery_books: "p_after";
  propose_workbook_scan_inactivity: "p_activity";
  finish_workbook_scan_reminder: "p_email_id";
  submit_feedback: "p_child";
  // The recovery run asks for every family's due sends.
  due_scan_sends: "p_parent";
  // A Day 7 or backstop claim has no admin, and the admin action has no claim; automatic admission has no actor.
  claim_next_book_snapshot: "p_trigger" | "p_book" | "p_actor" | "p_email";
  admit_next_book_run: "p_by" | "p_email";
  retake_next_book_snapshot: "p_email";
  scan_marking_command: "p_parent" | "p_photo" | "p_token";
  parent_explanation_command: "p_parent" | "p_photo" | "p_token";
  save_marked_child_profile: "p_assessment" | "p_expected";
  queue_workbook_edit: "p_question" | "p_item";
  // A plan start on a child with no card update has no session.
  finish_card_lock: "p_session";
  settle_card_update: "p_session";
  // A refused start has no plan, and a plan with no trial has no first charge.
  finish_plan_start: "p_subscription" | "p_first_charge";
  note_plan_start_alert: "p_email_id" | "p_error";
  note_plan_start_email_send: "p_email_id" | "p_error";
  finish_workbook_edit: "p_content" | "p_rendering" | "p_error";
  finish_workbook_layout_edit: "p_rendering" | "p_results" | "p_error";
  admin_template_stats_v2: "school_grade" | "curriculum";
  // All time on the Traffic tab sends no day count. Omitting it would use the function's 7-day default.
  admin_site_traffic: "p_days";
  // An idle worker has no run; a worker outside git has no build.
  beat_workbook_worker: "p_build" | "p_run" | "p_note";
  save_child_profile_and_skill_changes: "p_assessment" | "p_expected";
  save_child_profile_and_skill_changes_from_tests: "p_assessment" | "p_expected";
  change_answer: AnswerNulls | "p_work_path" | "p_strokes_path";
  change_answer_keep_drawing: AnswerNulls;
  claim_maya_weekly: "p_retry";
  claim_family_retention: "subscription_ended_at";
  complete_test: "p_help";
  create_family: "p_postal";
  // Paging: null asks for the first page.
  family_retention_candidates: "after_id";
  // A parent's demo minutes have no child (#330).
  grant_maya_minutes: "p_child";
  reserve_maya_spend: "p_parent" | "p_child" | "p_call" | "p_week" | "p_week_cap";
  maya_spend_used: "p_child" | "p_week";
  settle_maya_spend: "p_cost";
  settle_maya_spend_month: "p_cost";
  maya_minutes_used: "p_child";
  // A draft none of whose pages rendered has no rendering.
  finish_workbook_run: "p_rendering";
  save_workbook_run_draft: "p_profile_build";
  pending_family_payment_operations: "after_id";
  record_reminder_click: "p_assessment";
  // A plan with no charge or end date; a row filled from Stripe has no event.
  save_child_plan_state: "p_next_charge_at" | "p_ends_at" | "p_monthly_cents" | "p_event_at" | "p_event_id";
  save_family_payment_progress: "head_id" | "after_id";
  // UNI-284: a founder's first sign-off of a row (or of a level's topics) expects no stored time.
  save_curriculum_signoffs: "p_expected_updated_at";
  // A v2 claim names one of the parent's children or a new child's first name, never both.
  assessment_v2_claim_attempt: "p_existing_child_id" | "p_first_name";
  assessment_v2_commit_start: "p_start_sheet" | "p_snapshot_hash";
  // UNI-360: a card record names its plan, price, SetupIntent, refusal detail, v2 attempt and region only when it has them.
  record_report_card_v1: "p_plan" | "p_price" | "p_setup_intent" | "p_detail" | "p_attempt" | "p_report_only" | "p_country" | "p_province";
}>;
type WithNullArgs<Fn, K> = Fn extends unknown
  ? { [P in keyof Fn]: P extends "Args" ? { [A in keyof Fn[P]]: A extends K ? Fn[P][A] | null : Fn[P][A] } : Fn[P] }
  : never;
// Postgres does not expose nullable result columns for table-returning functions.
type NullableResultColumns = {
  scan_review_offers: "page_number";
  scan_manual_review_queue: "page_number" | "book_number";
  scan_review_admin_items: "page_number" | "book_number" | "reason";
  place_review_on_page: "old_photo_id";
};
type NullableScalarResult = "dismiss_scan_manual_review" | "queue_report_workbook_preview"
  | "claim_report_workbook_preview" | "read_report_workbook_preview_page" | "report_event_key_for" | "start_report_retake" | "claim_report_v2_results_email";
type RpcReturns<F extends keyof Fns> = F extends NullableScalarResult
  ? Fns[F]["Returns"] | null
  : F extends keyof NullableResultColumns
    ? Fns[F]["Returns"] extends (infer Row)[]
      ? { [K in keyof Row]: K extends NullableResultColumns[F] ? Row[K] | null : Row[K] }[]
      : never
    : Fns[F]["Returns"];
type Functions = {
  [F in keyof Fns]: F extends keyof NullArgs ? WithNullArgs<Fns[F], NullArgs[F]>
    : F extends keyof NullableResultColumns | NullableScalarResult
      ? Omit<Fns[F], "Returns"> & { Returns: RpcReturns<F> }
      : Fns[F]
} & {
  assessment_v2_report_email: { Args: { p_attempt_id: string; p_parent_id: string }; Returns: string | null };
  assessment_v2_hold_report_email: { Args: { p_attempt_id: string; p_parent_id: string; p_child_id: string }; Returns: string | null };
  assessment_v2_save_report: {
    Args: {
      p_attempt_id: string; p_parent_id: string; p_now: string; p_max_children: number;
      p_existing_child_id: string | null; p_first_name: string | null;
      p_province: string; p_country: string; p_subdivision: string; p_goal: string; p_feeling: string; p_help: string;
      p_email: string | null; p_parent_name: string | null; p_create_new_child: boolean; p_finish_claim: string | null;
    };
    Returns: Json;
  };
  // TODO(admin-assessment): migration 20261208181151_admin_assessment_v2_overview.sql is not applied yet. Once it is,
  // run `npm run db:types`, drop these two and list "p_from" | "p_to" for both in NullArgs (a null bound is open).
  admin_assessment_v2_attempts: {
    Args: { p_from: string | null; p_to: string | null; p_with_tests: boolean; p_limit: number };
    Returns: {
      id: string; grade: number; status: string; started_at: string; completed_at: string | null; resume_until: string;
      parent_id: string | null; child_id: string | null; parent_name: string | null; child_name: string | null;
      is_test: boolean; report_only: boolean; result_status: string | null; start_level_id: string | null;
      start_topic_id: string | null; live_lower: number | null; question_count: number; active_ms: number | null;
      wall_ms: number | null; rushed: boolean; waitlist_at: string | null; waitlist_inferred: boolean;
    }[];
  };
  admin_assessment_v2_waitlist: {
    Args: { p_from: string | null; p_to: string | null; p_with_tests: boolean; p_limit: number };
    Returns: {
      id: string; created_at: string; parent_id: string; child_id: string; parent_name: string | null; child_name: string | null;
      province: string; is_test: boolean; attempt_id: string; inferred: boolean; grade: number; result_status: string | null;
      start_level_id: string | null; start_topic_id: string | null; live_lower: number | null;
    }[];
  };
  stage_scan_retake: { Args: { p_parent: string; p_id: string; p_old: string }; Returns: boolean };
  commit_scan_retake: {
    Args: Fns["replace_unfinished_scan_photo"]["Args"] & { p_old: string; p_page: string; p_kind: "ready" | "refused" | "unfinished" };
    Returns: string;
  };
};

export type Database = {
  [S in keyof Generated]: S extends "public"
    ? { [K in keyof Generated[S]]: K extends "Tables" ? DbTables : K extends "Functions" ? Functions : Generated[S][K] }
    : Generated[S];
};

export type TableName = keyof DbTables;
export type Tables<T extends TableName> = DbTables[T]["Row"];
export type TablesInsert<T extends TableName> = DbTables[T]["Insert"];
export type TablesUpdate<T extends TableName> = DbTables[T]["Update"];

// Interfaces have no index signature, so TypeScript does not accept one as Json. This checks the shape instead:
// only strings, numbers, booleans, null, arrays and plain objects of them.
type JsonShape<T> = T extends string | number | boolean | null ? T
  : T extends (...args: never[]) => unknown ? never
  : T extends object ? { [K in keyof T]: JsonShape<T[K]> }
  : never;

/** A value for a json or jsonb argument, or a jsonb column that ColumnTypes does not type. */
export function toJson<T>(value: T & JsonShape<T>): Json {
  return value as Json;
}
