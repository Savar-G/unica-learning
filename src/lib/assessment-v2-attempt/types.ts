import type { FactsResultV2, FactsSession, PlacementResult, PlacementRules, PublicFactsResultV2, TestQuestion } from "@/lib/assessment-v2";
import type { PinnedLevel, QuestionAnswer } from "@/lib/workbook-v2-bank/ladder-reader";

export const ASSESSMENT_V2_STATUSES = ["in_progress", "completed", "expired"] as const;
export type AttemptV2Status = (typeof ASSESSMENT_V2_STATUSES)[number];

export const REGION_COUNTRIES = ["CA", "US"] as const;
export type RegionCountry = (typeof REGION_COUNTRIES)[number];

export const V2_MIN_GRADE = 3;
export const V2_MAX_GRADE = 12;
export const isV2Grade = (grade: unknown): grade is number => typeof grade === "number" && Number.isInteger(grade) && grade >= V2_MIN_GRADE && grade <= V2_MAX_GRADE;
export const V2_RESUME_HOURS = 24;
export const V2_UNCLAIMED_RETENTION_DAYS = 7;
export const V2_MAX_RESUME_EMAILS = 3;
export const V2_GLOBAL_RESUME_EMAIL_MAX = 20;
export const V2_GLOBAL_RESUME_WINDOW_MINUTES = 10;
export const TOO_FAST_MS = 3000;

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

export interface FactsStepRecord {
  startedAt: string;
  revision: number;
  session: FactsSession;
  answerKey: string;
}

export interface FactsDamaged { damaged: true }

export type FactsColumn = FactsStepRecord | FactsDamaged | null;

export type FactsGuard = number | null | "any";

export type AttemptV2Result = PlacementResult & { facts?: FactsResultV2 | null };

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
  retakeOf?: string | null;
  rushedSeenAt?: string | null;
}

export interface StoredAttemptV2 {
  attempt: AttemptV2Row;
  answers: AttemptV2AnswerRow[];
}

export type AnswerInsert = { ok: true } | { ok: false; reason: "duplicate" | "closed" | "expired" | "not_found" };

export type ResumeEmailClaim = "allowed" | "rate_limited" | "expired" | "closed" | "not_found";

export interface ResumeEmailLimits {
  maxSends: number;
  globalMax: number;
  windowMinutes: number;
}

export interface AssessmentV2Store {
  insertAttempt(row: NewAttemptV2): Promise<string>;
  readAttempt(id: string): Promise<StoredAttemptV2 | null>;
  insertAnswer(attemptId: string, answer: AttemptV2AnswerRow, times: { resumeUntil: string; now: string }): Promise<AnswerInsert>;
  completeAttempt(id: string, done: { completedAt: string; result: AttemptV2Result; flags: AttemptV2Flags }, facts: FactsGuard): Promise<boolean>;
  saveFacts(id: string, facts: FactsStepRecord, expectedRevision: number | null): Promise<boolean>;
  expireAttempt(id: string, now: string): Promise<boolean>;
  claimResumeEmail(id: string, now: string, limits: ResumeEmailLimits): Promise<ResumeEmailClaim>;
}

export interface PublicQuestionV2 {
  levelId: string;
  topicId: string;
  question: TestQuestion;
  form: QuestionAnswer["form"];
  presentation?: QuestionAnswer["presentation"];
  boxesCount: number;
  lowestTerms: boolean;
}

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

export const claimChildChoiceOf = ({ id, first_name, grade, created_at }: { id: string; first_name: string; grade: number; created_at: string }): ClaimChildChoice =>
  ({ id, firstName: first_name, grade, createdAt: created_at, unavailable: false });

export function isClaimChildChoice(value: unknown): value is ClaimChildChoice {
  return typeof value === "object" && value !== null && "id" in value && typeof value.id === "string"
    && "firstName" in value && typeof value.firstName === "string"
    && "grade" in value && typeof value.grade === "number" && Number.isInteger(value.grade)
    && "createdAt" in value && typeof value.createdAt === "string" && Number.isFinite(Date.parse(value.createdAt))
    && "unavailable" in value && typeof value.unavailable === "boolean";
}
