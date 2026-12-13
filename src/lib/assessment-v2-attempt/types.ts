// Types of the Assessment v2 attempt tracer (UNI-316). An attempt pins the placement rules and the ladder versions it
// started on, stores each answer in order, and keeps team-only flags beside the result. Before a parent claims it, an
// attempt holds no name and no email (D-348): only the grade, the answers with their timing, and a random id.
import type { FactsResultV2, FactsSession, PlacementResult, PlacementRules, PublicFactsResultV2, TestQuestion } from "@/lib/assessment-v2";
import type { PinnedLevel, QuestionAnswer } from "@/lib/workbook-v2-bank/ladder-reader";

/** assessment_v2_attempts.status (migration 20261204171000_assessment_v2_attempts). */
export const ASSESSMENT_V2_STATUSES = ["in_progress", "completed", "expired"] as const;
export type AttemptV2Status = (typeof ASSESSMENT_V2_STATUSES)[number];

/** children.country (same migration). */
export const REGION_COUNTRIES = ["CA", "US"] as const;
export type RegionCountry = (typeof REGION_COUNTRIES)[number];

export const V2_MIN_GRADE = 3;
export const V2_MAX_GRADE = 12;
export const isV2Grade = (grade: unknown): grade is number => typeof grade === "number" && Number.isInteger(grade) && grade >= V2_MIN_GRADE && grade <= V2_MAX_GRADE;
/** An unfinished attempt can be resumed this long after it started or after its last answer. */
export const V2_RESUME_HOURS = 24;
/** An attempt no parent claimed is deleted this long after it started (D-348; the deletion job is A13). */
export const V2_UNCLAIMED_RETENTION_DAYS = 7;
/** An attempt sends at most this many "email me a link to finish later" emails (assessment_v2_claim_resume_email). */
export const V2_MAX_RESUME_EMAILS = 3;
/** All attempts together send at most this many resume-link emails in any V2_GLOBAL_RESUME_WINDOW_MINUTES (D-348: only send times are kept). */
export const V2_GLOBAL_RESUME_EMAIL_MAX = 20;
export const V2_GLOBAL_RESUME_WINDOW_MINUTES = 10;
/** An answer given faster than this is counted as too fast in the team-only flags. */
export const TOO_FAST_MS = 3000;

/** One stored answer, in the order it was given. */
export interface AttemptV2AnswerRow {
  position: number;
  levelId: string;
  topicId: string;
  questionId: string;
  boxes: string[];
  right: boolean;
  timeMs: number;
  awayCount: number;
  awayMs: number;
  answeredAt: string;
}

/** Team-only speed and tab-away facts. They never change the result and never reach a parent, child or visitor. */
export interface AttemptV2Flags {
  answerCount: number;
  totalTimeMs: number;
  tooFastCount: number;
  tooFastRightCount: number;
  tooFastShare: number;
  tooFastQuestionIds: string[];
  totalAwayCount: number;
  totalAwayMs: number;
  awayQuestionIds: string[];
}

/** A new attempt, before the store gives it an id. Times are ISO strings. */
export interface NewAttemptV2 {
  accessTokenHash: string;
  grade: number;
  seed: number;
  rulesVersion: string;
  rules: PlacementRules;
  ladderVersions: PinnedLevel[];
  startedAt: string;
  resumeUntil: string;
}

/**
 * The facts step of an attempt (UNI-322), in assessment_v2_attempts.facts (migration 20261205020002_assessment_v2_facts.sql).
 * `revision` counts the writes, so a write made from an older read is refused instead of dropping an answer, and the
 * completion is refused when the step changed after it was read.
 */
export interface FactsStepRecord {
  startedAt: string;
  revision: number;
  session: FactsSession;
  /** 32 random bytes (base64url), set at the start and never sent: the key of the step's answer tokens (factsAnswerToken). */
  answerKey: string;
}

/** A facts column that is not SQL null and not a valid step (decodeFactsColumn): never read as "not started". */
export interface FactsDamaged { damaged: true }

/** The facts column as the stores read it: no step, a valid step, or a damaged value. */
export type FactsColumn = FactsStepRecord | FactsDamaged | null;

/** The facts condition of a completion: no step stored, the step at this revision, or any value (a damaged one). */
export type FactsGuard = number | null | "any";

/**
 * The result record of a finished attempt: the placement, and the facts result beside it (null when the facts step never
 * started; absent on attempts finished before the facts step). The placement never reads the facts.
 */
export type AttemptV2Result = PlacementResult & { facts?: FactsResultV2 | null };

/** The result record as a public reply carries it: the facts lines without the answers or the rules. */
export type PublicAttemptV2Result = PlacementResult & { facts?: PublicFactsResultV2 | null };

export interface AttemptV2Row extends NewAttemptV2 {
  id: string;
  status: AttemptV2Status;
  lastAnswerAt: string | null;
  completedAt: string | null;
  result: AttemptV2Result | null;
  flags: AttemptV2Flags | null;
  facts: FactsColumn;
  parentId: string | null;
  childId: string | null;
  claimedAt: string | null;
  reportOnly: boolean;
  /** The original report, for a retake. Optional for older in-memory records. */
  retakeOf?: string | null;
  rushedSeenAt?: string | null;
}

export interface StoredAttemptV2 {
  attempt: AttemptV2Row;
  /** In position order. */
  answers: AttemptV2AnswerRow[];
}

/** What an answer insert did: stored, or why not (a used position or question, a finished attempt, one past its window, or none). */
export type AnswerInsert = { ok: true } | { ok: false; reason: "duplicate" | "closed" | "expired" | "not_found" };

/** What a claim of one resume-link send did: allowed (and counted), or why not. */
export type ResumeEmailClaim = "allowed" | "rate_limited" | "expired" | "closed" | "not_found";

/** The send limits of assessment_v2_claim_resume_email: per attempt, and across all attempts in a sliding window. */
export interface ResumeEmailLimits {
  maxSends: number;
  globalMax: number;
  windowMinutes: number;
}

/** Storage of attempts. Every write that changes the status is guarded on `in_progress`. Failures throw. */
export interface AssessmentV2Store {
  insertAttempt(row: NewAttemptV2): Promise<string>;
  readAttempt(id: string): Promise<StoredAttemptV2 | null>;
  /**
   * One atomic step (assessment_v2_insert_answer): refuses a missing or finished attempt, expires one whose window passed
   * before `now`, refuses a used position or question without moving the window, else stores the answer, moves the
   * window to `resumeUntil` and sets the last answer time to the answer's time.
   */
  insertAnswer(attemptId: string, answer: AttemptV2AnswerRow, times: { resumeUntil: string; now: string }): Promise<AnswerInsert>;
  /**
   * Stores the result and flags of an attempt in progress whose facts column still matches `facts` (the revision read,
   * null for no step, "any" for a damaged one); false otherwise.
   */
  completeAttempt(id: string, done: { completedAt: string; result: AttemptV2Result; flags: AttemptV2Flags }, facts: FactsGuard): Promise<boolean>;
  /**
   * Stores the facts step of an attempt in progress when its stored revision is `expectedRevision` (null: no facts step
   * stored yet); false otherwise.
   */
  saveFacts(id: string, facts: FactsStepRecord, expectedRevision: number | null): Promise<boolean>;
  /** Expires an attempt in progress whose window is still past at `now` (assessment_v2_expire_if_due); true when it did. */
  expireAttempt(id: string, now: string): Promise<boolean>;
  /**
   * One atomic step (assessment_v2_claim_resume_email) before each resume-link email: refuses a missing, expired or
   * finished attempt, expires one whose window passed before `now`, refuses one that already sent `maxSends` emails or
   * when all attempts sent `globalMax` in the last `windowMinutes`, else counts one more send. Only the send time is
   * stored, never an address.
   */
  claimResumeEmail(id: string, now: string, limits: ResumeEmailLimits): Promise<ResumeEmailClaim>;
}

/** What a child sees of a question: never its answer. */
export interface PublicQuestionV2 {
  levelId: string;
  topicId: string;
  question: TestQuestion;
  form: QuestionAnswer["form"];
  presentation?: QuestionAnswer["presentation"];
  boxesCount: number;
  lowestTerms: boolean;
}

/** What a caller learns of an attempt. Never the expected answers, never the flags. */
export type AttemptV2View =
  | { status: "in_progress"; attemptId: string; grade: number; answeredCount: number; twoBoxAnswered: number; resumeUntil: string; question: PublicQuestionV2 }
  | { status: "completed"; attemptId: string; grade: number; answeredCount: number; completedAt: string; result: PublicAttemptV2Result }
  | { status: "expired"; attemptId: string; grade: number; answeredCount: number };

export type AttemptV2ErrorCode =
  | "bad_request"
  | "grade_not_open"
  | "not_found"
  | "forbidden"
  | "expired"
  | "not_in_progress"
  | "already_answered"
  | "wrong_question"
  | "bank_unavailable"
  | "email_failed"
  | "rate_limited"
  | "busy"
  | "bad_answer"
  | "step_ended"
  | "step_full"
  | "not_current_fact"
  | "attempt_finished"
  | "attempt_expired"
  | "facts_damaged";

export interface AttemptV2Error { ok: false; code: AttemptV2ErrorCode; status: number; message: string }
export type AttemptV2Outcome<T> = ({ ok: true } & T) | AttemptV2Error;
export interface ClaimChildChoice {
  id: string;
  firstName: string;
  grade: number;
  createdAt: string;
  unavailable: boolean;
}

/** A child row as the save screen's chooser lists it (deletion state is the database's to add). */
export const claimChildChoiceOf = ({ id, first_name, grade, created_at }: { id: string; first_name: string; grade: number; created_at: string }): ClaimChildChoice =>
  ({ id, firstName: first_name, grade, createdAt: created_at, unavailable: false });

export function isClaimChildChoice(value: unknown): value is ClaimChildChoice {
  return typeof value === "object" && value !== null && "id" in value && typeof value.id === "string"
    && "firstName" in value && typeof value.firstName === "string"
    && "grade" in value && typeof value.grade === "number" && Number.isInteger(value.grade)
    && "createdAt" in value && typeof value.createdAt === "string" && Number.isFinite(Date.parse(value.createdAt))
    && "unavailable" in value && typeof value.unavailable === "boolean";
}
