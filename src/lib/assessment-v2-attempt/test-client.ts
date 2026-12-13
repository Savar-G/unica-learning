// The browser side of the v2 attempt routes (UNI-321): start, read, answer, the facts warm-up, "email me a link to finish
// later" and the parent's report preview and account save (UNI-345). Every request has a time limit. Saves are never
// retried automatically: a failure goes back to the screen. No server imports: safe for the browser and for tests.
import type { PlacementStatus } from "@/lib/assessment-v2";
import type { ChildGoals } from "@/lib/child-goals";
import type { V2PreviewInput } from "@/lib/assessment-v2-report/view";
import { isPlainObject } from "@/lib/input-validation";
import { isAttemptView, isCount, isPreview, isText, isTimestamp } from "./reply";
import type { ClaimV2ErrorCode } from "./claim";
import type { FactsStepV2View } from "./facts-step";
import type { Region } from "./regions";
import { isClaimChildChoice, type ClaimChildChoice, type AttemptV2ErrorCode, type AttemptV2View } from "./types";

/** The longest the screen waits for one request, so a server that hangs never holds Submit with no way forward. */
export const REQUEST_LIMIT_MS = 45_000;

/** An attempt and the key that opens it: the attempt token, or none for a signed-in parent's own attempt. */
export interface AttemptRef { attemptId: string; token: string | null }

/** What a request gave: the body, or the server's error code and message ("network" when no answer came in time). */
/** "bad_reply": a success whose body has the wrong shape, so the screen treats it as a failed request. */
export type V2Reply<T> = { ok: true; body: T } | { ok: false; status: number; error: V2ReplyError; message: string | null; children?: ClaimChildChoice[]; savedChildName?: string };
/** The attempt routes' error codes, the claim's own (signed_out, unconfirmed, already_claimed, ...), "network" or "bad_reply". */
export type V2ReplyError = AttemptV2ErrorCode | ClaimV2ErrorCode | "network" | "store_failed" | "rate_limited" | "bad_reply" | "signup_paused" | "invalid_phone";

/** An attempt that is open, as its question screen shows it. */
export type InProgressView = Extract<AttemptV2View, { status: "in_progress" }>;

export type StartReply = InProgressView & { token: string };

/**
 * How /start/resume opens the test in the browser (resumePageState): the attempt read on the server ("test", with the
 * address's token or none for the signed-in owner), its End screen, or "tab": no token in the address, so the browser
 * reads the attempt with the token this tab keeps. Never a notice: those render on the server with no attempt field.
 * `childName`: the saved child's first name, only on the signed-in owner's own attempt (UNI-411), so the page never asks.
 */
export type ResumeOpening =
  | { kind: "test"; attemptId: string; token: string | null; view: InProgressView; childName?: string }
  | { kind: "end"; attemptId: string; token: string | null; finished: FinishedTest; childName?: string }
  | { kind: "tab"; attemptId: string };

/**
 * A finished test as the launch funnel counts it (UNI-332): its status and how many placement questions it asked. Both
 * are already in the finished attempt's reply (AttemptV2View); never a grade, level or name.
 */
export interface FinishedTest { status: PlacementStatus; answeredCount: number }

export const finishedTestOf = (view: Extract<AttemptV2View, { status: "completed" }>): FinishedTest => ({ status: view.result.status, answeredCount: view.answeredCount });

/**
 * `signal` replaces the time limit with the caller's own; `cancel` ends the request early and keeps the time limit.
 * `isBody` checks a successful reply's shape: one that fails it reads as "bad_reply", like any other failed request.
 */
interface RequestOptions<T> { method: "GET" | "POST"; body?: unknown; token?: string | null; signal?: AbortSignal; cancel?: AbortSignal; successStatus?: 201; isBody: (body: unknown) => body is T }

async function request<T>(url: string, init: RequestOptions<T>): Promise<V2Reply<T>> {
  const limit = init.signal ? null : new AbortController();
  const signal = init.signal ?? limit?.signal;
  const timer = limit ? setTimeout(() => limit.abort(), REQUEST_LIMIT_MS) : undefined;
  const cancel = () => limit?.abort();
  if (init.cancel?.aborted) cancel();
  init.cancel?.addEventListener("abort", cancel);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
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
      ...(Array.isArray(error.children) && { children: error.children.filter(isClaimChildChoice) }),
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

/** Starts an anonymous attempt. Only the grade is sent: the first name stays in this browser (D-348). */
export const startAttempt = (grade: number) => request<StartReply>("/api/assessment-v2/attempts", {
  method: "POST", body: { grade }, successStatus: 201,
  isBody: (v): v is StartReply => isAttemptView(v) && v.status === "in_progress" && v.grade === grade
    && v.answeredCount === 0 && v.twoBoxAnswered === 0 && "token" in v && isText(v.token) && /^[A-Za-z0-9_-]{43}$/.test(v.token),
});

export const readAttemptView = (ref: AttemptRef, cancel?: AbortSignal) => request<AttemptV2View>(attemptUrl(ref.attemptId), { method: "GET", token: ref.token, cancel, isBody: forAttempt(ref) });

export interface AnswerBody { questionId: string; boxes: string[]; timeMs: number; awayCount: number; awayMs: number }

export const submitAnswer = (ref: AttemptRef, body: AnswerBody) => request<AttemptV2View>(`${attemptUrl(ref.attemptId)}/answers`, { method: "POST", body, token: ref.token, isBody: forAttempt(ref) });

const isTime = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isFact = (fact: unknown) => {
  const { id, a, op, b } = (fact && typeof fact === "object" ? fact : {}) as Record<string, unknown>;
  return typeof id === "string" && id.length > 0 && Number.isInteger(a) && Number.isInteger(b) && (op === "+" || op === "-" || op === "×" || op === "÷");
};

/** Every field the facts screen reads, of the right type: anything else from a facts route is a failed request. */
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

/** The parent's report of a claimed attempt (UNI-323). */
export const reportPathOf = (attemptId: string): string => `/account/report/${attemptId}`;
/**
 * The report page as the test's last step opens it: with the "Placement report ready" banner on top (UNI-345). The
 * banner only confirms the report is ready to open.
 */
export const reportReadyPath = (attemptId: string): string => `${reportPathOf(attemptId)}?ready=1`;

/** What the parent gives after the test (UNI-345): a first name for a new child, the region and the main goal. */
export interface ClaimFields { firstName: string; region: Region; goals: ChildGoals; phone?: string }
export interface ClaimReply { attemptId: string; childId: string; alreadyClaimed: boolean; reportOnly: boolean; reportPath: string }

/** The claim body the claim route reads (parseClaimBody): a new child by first name, never an email or an existing child. */
export const claimBodyOf = ({ firstName, region, goals }: ClaimFields) => ({ firstName: firstName.trim(), region, goals });

export interface ReportAccount { parentId: string; email: string }

/** The preview sends only the region (D-348): the device keeps the first name and adds it when it renders the view. */
type PreviewReply = { status: "found"; input: V2PreviewInput };
export const previewReport = (ref: AttemptRef, region: Region) =>
  request<PreviewReply>(`${attemptUrl(ref.attemptId)}/report`, {
    method: "POST", body: { region }, token: ref.token,
    isBody: (v): v is PreviewReply => isPlainObject(v) && v.status === "found" && isPreview(v.input) && v.input.attemptId === ref.attemptId,
  });

export type ReportChildSelection = { existingChildId: string } | { createNewChild: true };

export function saveReport(ref: AttemptRef, fields: ClaimFields, account: ReportAccount, options: { parentName?: string; child?: ReportChildSelection } = {}) {
  const { firstName, ...profile } = claimBodyOf(fields);
  const child = options.child && "existingChildId" in options.child ? options.child : { firstName, ...options.child };
  return request<ClaimReply>(`${attemptUrl(ref.attemptId)}/claim`, {
    method: "POST", token: ref.token,
    isBody: (v): v is ClaimReply => isPlainObject(v) && v.attemptId === ref.attemptId && v.reportPath === reportPathOf(ref.attemptId)
      && isText(v.childId) && typeof v.alreadyClaimed === "boolean" && typeof v.reportOnly === "boolean",
    body: { ...profile, ...child, accountId: account.parentId, accountEmail: account.email, parentName: options.parentName, phone: fields.phone },
  });
}

/** The emailed resume link's page and query (resumeLinkUrl): the token rides in the link, and the page takes it out of the address. */
export const resumeLinkPath = (ref: { attemptId: string; token: string }): string =>
  `/start/resume?attempt=${encodeURIComponent(ref.attemptId)}&token=${encodeURIComponent(ref.token)}`;

/**
 * The address the test shows while it runs, so a reload opens it again: the attempt only, never its token (S2). The token
 * stays in this tab (saveTabToken), and a signed-in owner needs none.
 */
export const attemptPath = (attemptId: string): string => `/start/resume?attempt=${encodeURIComponent(attemptId)}`;
