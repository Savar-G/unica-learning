// The browser side of the v2 attempt routes (UNI-321): start, read, answer and "email me a link to finish later". Every
// request has a time limit. Saves are never retried automatically. No server imports: safe for the browser and for tests.
import type { FactsStepV2View } from "./facts-step";
import type { AttemptV2ErrorCode, AttemptV2View } from "./types";

/** The longest the screen waits for one request, so a server that hangs never holds Submit with no way forward. */
export const REQUEST_LIMIT_MS = 45_000;

/** An attempt and the key that opens it: the attempt token, or none for a signed-in parent's own attempt. */
export interface AttemptRef { attemptId: string; token: string | null }

/** What a request gave: the body, or the server's error code and message ("network" when no answer came in time). */
export type V2Reply<T> = { ok: true; body: T } | { ok: false; status: number; error: AttemptV2ErrorCode | "network" | "store_failed"; message: string | null };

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
  | { kind: "end"; attemptId: string }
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
    const error = body && typeof body === "object" ? (body as { error?: unknown; message?: unknown }) : {};
    return {
      ok: false,
      status: res.status,
      error: typeof error.error === "string" ? (error.error as AttemptV2ErrorCode) : "store_failed",
      message: typeof error.message === "string" ? error.message : null,
    };
  } catch {
    return { ok: false, status: 0, error: "network", message: null };
  } finally {
    clearTimeout(timer);
  }
}

const attemptUrl = (attemptId: string) => `/api/assessment-v2/attempts/${encodeURIComponent(attemptId)}`;

/** Starts an anonymous attempt. Only the grade is sent: the first name stays in this browser (D-348). */
export const startAttempt = (grade: number) => request<StartReply>("/api/assessment-v2/attempts", { method: "POST", body: { grade } });

export const readAttemptView = (ref: AttemptRef) => request<AttemptV2View>(attemptUrl(ref.attemptId), { method: "GET", token: ref.token });

export interface AnswerBody { questionId: string; boxes: string[]; timeMs: number; awayCount: number; awayMs: number }

export const submitAnswer = (ref: AttemptRef, body: AnswerBody) => request<AttemptV2View>(`${attemptUrl(ref.attemptId)}/answers`, { method: "POST", body, token: ref.token });

const factsUrl = (ref: AttemptRef) => `${attemptUrl(ref.attemptId)}/facts`;
const readFacts = (ref: AttemptRef) => request<FactsStepV2View>(factsUrl(ref), { method: "GET", token: ref.token });
export const startFacts = (ref: AttemptRef) => request<FactsStepV2View>(factsUrl(ref), { method: "POST", token: ref.token });
export const endFacts = (ref: AttemptRef) => request<FactsStepV2View>(`${factsUrl(ref)}/end`, { method: "POST", token: ref.token });

export interface FactAnswerBody { factId: string; response: string; browserMs: number; answerToken: string }

export const submitFact = (ref: AttemptRef, body: FactAnswerBody) => request<FactsStepV2View>(`${factsUrl(ref)}/answers`, { method: "POST", body, token: ref.token });

/** A stop read may race with a write or reach a server whose clock is behind. Give it one more try. */
export const FACTS_READ_BACKOFF_MS = 250;
export async function readFactsWithBackoff(ref: AttemptRef, waitForStop: boolean): Promise<V2Reply<FactsStepV2View>> {
  const reply = await readFacts(ref);
  const retry = reply.ok ? waitForStop && reply.body.status === "running" : reply.error === "busy";
  if (!retry) return reply;
  await new Promise<void>((resolve) => setTimeout(resolve, FACTS_READ_BACKOFF_MS));
  return readFacts(ref);
}

export const sendResumeLink = (ref: AttemptRef, email: string) => request<{ ok: true; resumeUntil: string }>(`${attemptUrl(ref.attemptId)}/resume-link`, { method: "POST", body: { email }, token: ref.token });

/** The emailed resume link's page and query (resumeLinkUrl): the token rides in the link, and the page takes it out of the address. */
export const resumeLinkPath = (ref: { attemptId: string; token: string }): string =>
  `/start/resume?attempt=${encodeURIComponent(ref.attemptId)}&token=${encodeURIComponent(ref.token)}`;

/**
 * The address the test shows while it runs, so a reload opens it again: the attempt only, never its token (S2). The token
 * stays in this tab (saveTabToken), and a signed-in owner needs none.
 */
export const attemptPath = (attemptId: string): string => `/start/resume?attempt=${encodeURIComponent(attemptId)}`;
