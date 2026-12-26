import { assessmentConsentHeaders, assessmentSourceHeader } from "@/lib/assessment-acquisition";
import type { PlacementStatus } from "@/lib/assessment-v2";
import type { ChildGoals } from "@/lib/child-goals";
import type { V2PreviewInput } from "@/lib/assessment-v2-report/view";
import { isPlainObject } from "@/lib/input-validation";
import { isAttemptView, isCount, isPreview, isText, isTimestamp } from "./reply";
import type { ClaimV2ErrorCode } from "./claim";
import type { FactsStepV2View } from "./facts-step";
import type { Region } from "./regions";
import { type AttemptV2ErrorCode, type AttemptV2View } from "./types";

export const REQUEST_LIMIT_MS = 45_000;

export interface AttemptRef { attemptId: string; token: string | null }

export type V2Reply<T> = { ok: true; body: T } | { ok: false; status: number; error: V2ReplyError; message: string | null; savedChildName?: string };
export type V2ReplyError = AttemptV2ErrorCode | ClaimV2ErrorCode | "network" | "store_failed" | "rate_limited" | "bad_reply" | "signup_paused" | "invalid_phone";

export type InProgressView = Extract<AttemptV2View, { status: "in_progress" }>;

export type StartReply = InProgressView & { token: string };

export type ResumeOpening =
  | { kind: "test"; attemptId: string; token: string | null; view: InProgressView; childName?: string }
  | { kind: "end"; attemptId: string; token: string | null; finished: FinishedTest; childName?: string }
  | { kind: "tab"; attemptId: string };

export interface FinishedTest { status: PlacementStatus; answeredCount: number }

export const finishedTestOf = (view: Extract<AttemptV2View, { status: "completed" }>): FinishedTest => ({ status: view.result.status, answeredCount: view.answeredCount });

interface RequestOptions<T> { sourceHeaders?: Record<string, string>; method: "GET" | "POST"; body?: unknown; token?: string | null; signal?: AbortSignal; cancel?: AbortSignal; successStatus?: 201; isBody: (body: unknown) => body is T }

async function request<T>(url: string, init: RequestOptions<T>): Promise<V2Reply<T>> {
  const limit = init.signal ? null : new AbortController();
  const signal = init.signal ?? limit?.signal;
  const timer = limit ? setTimeout(() => limit.abort(), REQUEST_LIMIT_MS) : undefined;
  const cancel = () => limit?.abort();
  if (init.cancel?.aborted) cancel();
  init.cancel?.addEventListener("abort", cancel);
  const headers: Record<string, string> = { "Content-Type": "application/json", ...init.sourceHeaders };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  try {
    signal?.throwIfAborted();
    const res = await fetch(url, { method: init.method, headers, cache: "no-store", signal, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
    const body: unknown = await res.json().catch(() => null);
    if (res.ok) {
      return res.status === (init.successStatus ?? 200) && init.isBody(body)
        ? { ok: true, body }
        : { ok: false, status: res.status, error: "bad_reply", message: null };
    }
    const error = isPlainObject(body) ? body : {};
    return {
      ok: false,
      status: res.status,
      error: typeof error.error === "string" ? (error.error as V2ReplyError) : "store_failed",
      message: typeof error.message === "string" ? error.message : null,
      ...(typeof error.savedChildName === "string" && { savedChildName: error.savedChildName }),
    };
  } catch {
    return { ok: false, status: 0, error: "network", message: null };
  } finally {
    clearTimeout(timer);
    init.cancel?.removeEventListener("abort", cancel);
  }
}

const forAttempt = ({ attemptId }: AttemptRef) => (v: unknown): v is AttemptV2View =>
  isAttemptView(v) && v.attemptId === attemptId;

const attemptUrl = (attemptId: string) => `/api/assessment-v2/attempts/${encodeURIComponent(attemptId)}`;

export const startAttempt = (grade: number) => request<StartReply>("/api/assessment-v2/attempts", {
  method: "POST", body: { grade }, sourceHeaders: assessmentSourceHeader(), successStatus: 201,
  isBody: (v): v is StartReply => isAttemptView(v) && v.status === "in_progress" && v.grade === grade
    && v.answeredCount === 0 && v.twoBoxAnswered === 0 && "token" in v && isText(v.token) && /^[A-Za-z0-9_-]{43}$/.test(v.token),
});

export const readAttemptView = (ref: AttemptRef, cancel?: AbortSignal) => request<AttemptV2View>(attemptUrl(ref.attemptId), { method: "GET", token: ref.token, cancel, isBody: forAttempt(ref) });

export interface AnswerBody { questionId: string; boxes: string[]; timeMs: number; awayCount: number; awayMs: number }

export const submitAnswer = (ref: AttemptRef, body: AnswerBody) => request<AttemptV2View>(`${attemptUrl(ref.attemptId)}/answers`, { method: "POST", sourceHeaders: assessmentConsentHeaders(), body, token: ref.token, isBody: forAttempt(ref) });

const isTime = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isFact = (fact: unknown) => {
  const { id, a, op, b } = (fact && typeof fact === "object" ? fact : {}) as Record<string, unknown>;
  return typeof id === "string" && id.length > 0 && Number.isInteger(a) && Number.isInteger(b) && (op === "+" || op === "-" || op === "×" || op === "÷");
};

export function isFactsStepView(view: unknown): view is FactsStepV2View {
  if (!isPlainObject(view)) return false;
  if (!isCount(view.seconds) || view.seconds === 0) return false;
  if (view.status === "not_started") return true;
  const progress = isTime(view.elapsedMs) && isCount(view.answered);
  if (view.status === "ended") return progress && (view.endedBy === "time" || view.endedBy === "early") && (view.position === null || isCount(view.position));
  return view.status === "running" && progress && isTime(view.remainingMs) && isCount(view.position) &&
    typeof view.answerToken === "string" && view.answerToken.length > 0 && Array.isArray(view.facts) && view.facts.every(isFact);
}

const factsUrl = (ref: AttemptRef) => `${attemptUrl(ref.attemptId)}/facts`;
const factsRequest = (url: string, ref: AttemptRef, signal: AbortSignal, method: "GET" | "POST", body?: FactAnswerBody) =>
  request<FactsStepV2View>(url, { method, body, token: ref.token, signal, isBody: isFactsStepView });
export const readFacts = (ref: AttemptRef, signal: AbortSignal) => factsRequest(factsUrl(ref), ref, signal, "GET");
export const startFacts = (ref: AttemptRef, signal: AbortSignal) => factsRequest(factsUrl(ref), ref, signal, "POST");
export const endFacts = (ref: AttemptRef, signal: AbortSignal) => factsRequest(`${factsUrl(ref)}/end`, ref, signal, "POST");

export interface FactAnswerBody { factId: string; response: string; browserMs: number; answerToken: string }

export const submitFact = (ref: AttemptRef, body: FactAnswerBody, signal: AbortSignal) => factsRequest(`${factsUrl(ref)}/answers`, ref, signal, "POST", body);

type ResumeReply = { ok: true; resumeUntil: string };
export const sendResumeLink = (ref: AttemptRef, email: string) => request<ResumeReply>(`${attemptUrl(ref.attemptId)}/resume-link`, {
  method: "POST", body: { email }, token: ref.token,
  isBody: (v): v is ResumeReply => isPlainObject(v) && v.ok === true && isTimestamp(v.resumeUntil),
});

export const reportPathOf = (attemptId: string): string => `/account/report/${attemptId}`;
export const reportReadyPath = (attemptId: string): string => `${reportPathOf(attemptId)}?ready=1`;

export interface ClaimFields { firstName: string; region: Region; goals: ChildGoals; phone?: string }
export interface ClaimReply { attemptId: string; childId: string; alreadyClaimed: boolean; reportOnly: boolean; reportPath: string }

export const claimBodyOf = ({ firstName, region, goals }: ClaimFields) => ({ firstName: firstName.trim(), region, goals });

export interface ReportAccount { parentId: string; email: string }

type PreviewReply = { status: "found"; input: V2PreviewInput };
export const previewReport = (ref: AttemptRef, region: Region) =>
  request<PreviewReply>(`${attemptUrl(ref.attemptId)}/report`, {
    method: "POST", body: { region }, token: ref.token,
    isBody: (v): v is PreviewReply => isPlainObject(v) && v.status === "found" && isPreview(v.input) && v.input.attemptId === ref.attemptId,
  });

export function saveReport(ref: AttemptRef, fields: ClaimFields, account: ReportAccount, options: { parentName?: string } = {}) {
  const { firstName, ...profile } = claimBodyOf(fields);
  const child = { firstName, createNewChild: true };
  return request<ClaimReply>(`${attemptUrl(ref.attemptId)}/claim`, {
    method: "POST", sourceHeaders: assessmentConsentHeaders(), token: ref.token,
    isBody: (v): v is ClaimReply => isPlainObject(v) && v.attemptId === ref.attemptId && v.reportPath === reportPathOf(ref.attemptId)
      && isText(v.childId) && typeof v.alreadyClaimed === "boolean" && typeof v.reportOnly === "boolean",
    body: { ...profile, ...child, accountId: account.parentId, accountEmail: account.email, parentName: options.parentName, phone: fields.phone },
  });
}

export const resumeLinkPath = (ref: { attemptId: string; token: string }): string =>
  `/start/resume?attempt=${encodeURIComponent(ref.attemptId)}&token=${encodeURIComponent(ref.token)}`;

export const attemptPath = (attemptId: string): string => `/start/resume?attempt=${encodeURIComponent(attemptId)}`;
