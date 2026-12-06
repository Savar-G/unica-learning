// The browser side of the v2 attempt routes (UNI-321): start, read, answer, "email me a link to finish later" and the
// parent's report preview and account save (UNI-345). Every request has a time limit and none is ever sent again by itself: a
// failure goes back to the screen, and only the next press tries again. No server imports: safe for the browser and tests.
import type { ChildGoals } from "@/lib/child-goals";
import type { V2ReportView } from "@/lib/assessment-v2-report/view";
import type { ClaimV2ErrorCode } from "./claim";
import type { ClaimChildChoice } from "./claim-store";
import type { Region } from "./regions";
import type { AttemptV2ErrorCode, AttemptV2View } from "./types";

/** The longest the screen waits for one request, so a server that hangs never holds Submit with no way forward. */
export const REQUEST_LIMIT_MS = 45_000;

/** An attempt and the key that opens it: the attempt token, or none for a signed-in parent's own attempt. */
export interface AttemptRef { attemptId: string; token: string | null }

/** What a request gave: the body, or the server's error code and message ("network" when no answer came in time). */
export type V2Reply<T> = { ok: true; body: T } | { ok: false; status: number; error: V2ReplyError; message: string | null; children?: ClaimChildChoice[] };
/** The attempt routes' error codes, the claim's own (signed_out, unconfirmed, already_claimed, ...), or "network". */
export type V2ReplyError = AttemptV2ErrorCode | ClaimV2ErrorCode | "network" | "store_failed" | "rate_limited";

/** An attempt that is open, as its question screen shows it. */
export type InProgressView = Extract<AttemptV2View, { status: "in_progress" }>;

export type StartReply = InProgressView & { token: string };

/**
 * How /start/resume opens the test in the browser (resumePageState): the attempt read on the server ("test", with the
 * address's token or none for the signed-in owner), its End screen, or "tab": no token in the address, so the browser
 * reads the attempt with the token this tab keeps. Never a notice: those render on the server with no attempt field.
 */
export type ResumeOpening =
  | { kind: "test"; attemptId: string; token: string | null; view: InProgressView }
  | { kind: "end"; attemptId: string; token: string | null }
  | { kind: "tab"; attemptId: string };

async function request<T>(url: string, init: { method: "GET" | "POST"; body?: unknown; token?: string | null }): Promise<V2Reply<T>> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), REQUEST_LIMIT_MS);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  try {
    const res = await fetch(url, { method: init.method, headers, cache: "no-store", signal: limit.signal, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
    const body: unknown = await res.json().catch(() => null);
    if (res.ok && body && typeof body === "object") return { ok: true, body: body as T };
    const error = body && typeof body === "object" ? (body as { error?: unknown; message?: unknown; children?: unknown }) : {};
    return {
      ok: false,
      status: res.status,
      error: typeof error.error === "string" ? (error.error as V2ReplyError) : "store_failed",
      message: typeof error.message === "string" ? error.message : null,
      ...(Array.isArray(error.children) && { children: error.children.filter(isChildChoice) }),
    };
  } catch {
    return { ok: false, status: 0, error: "network", message: null };
  } finally {
    clearTimeout(timer);
  }
}

function isChildChoice(value: unknown): value is ClaimChildChoice {
  return typeof value === "object" && value !== null && "id" in value && typeof value.id === "string"
    && "grade" in value && typeof value.grade === "number" && Number.isInteger(value.grade);
}

const attemptUrl = (attemptId: string) => `/api/assessment-v2/attempts/${encodeURIComponent(attemptId)}`;

/** Starts an anonymous attempt. Only the grade is sent: the first name stays in this browser (D-348). */
export const startAttempt = (grade: number) => request<StartReply>("/api/assessment-v2/attempts", { method: "POST", body: { grade } });

export const readAttemptView = (ref: AttemptRef) => request<AttemptV2View>(attemptUrl(ref.attemptId), { method: "GET", token: ref.token });

export interface AnswerBody { questionId: string; boxes: string[]; timeMs: number; awayCount: number; awayMs: number }

export const submitAnswer = (ref: AttemptRef, body: AnswerBody) => request<AttemptV2View>(`${attemptUrl(ref.attemptId)}/answers`, { method: "POST", body, token: ref.token });

export const sendResumeLink = (ref: AttemptRef, email: string) => request<{ ok: true; resumeUntil: string }>(`${attemptUrl(ref.attemptId)}/resume-link`, { method: "POST", body: { email }, token: ref.token });

/** The parent's report of a claimed attempt (UNI-323). */
export const reportPathOf = (attemptId: string): string => `/account/report/${attemptId}`;
/**
 * The report page as the test's last step opens it: with the "Placement report ready" banner on top (UNI-345). The
 * banner only confirms the report is ready to open.
 */
export const reportReadyPath = (attemptId: string): string => `${reportPathOf(attemptId)}?ready=1`;

/** What the parent gives after the test (UNI-345): a first name for a new child, the region and the three goal answers. */
export interface ClaimFields { firstName: string; region: Region; goals: ChildGoals }
export interface ClaimReply { attemptId: string; childId: string; alreadyClaimed: boolean; reportOnly: boolean; reportPath: string }

/** The claim body the claim route reads (parseClaimBody): a new child by first name, never an email or an existing child. */
export const claimBodyOf = ({ firstName, region, goals }: ClaimFields) => ({ firstName: firstName.trim(), region, goals });

export interface ReportAccount { parentId: string; email: string }

export const previewReport = (ref: AttemptRef, fields: ClaimFields) =>
  request<{ status: "found"; view: V2ReportView }>(`${attemptUrl(ref.attemptId)}/report`, { method: "POST", body: claimBodyOf(fields), token: ref.token });

export type ReportChildSelection = { existingChildId: string } | { createNewChild: true };

export function saveReport(ref: AttemptRef, fields: ClaimFields, account: ReportAccount, options: { parentName?: string; child?: ReportChildSelection } = {}) {
  const { firstName, ...profile } = claimBodyOf(fields);
  const child = options.child && "existingChildId" in options.child ? options.child : { firstName, ...options.child };
  return request<ClaimReply>(`${attemptUrl(ref.attemptId)}/claim`, {
    method: "POST", token: ref.token,
    body: { ...profile, ...child, accountId: account.parentId, accountEmail: account.email, parentName: options.parentName },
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
