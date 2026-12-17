// The handlers behind /api/assessment-v2/attempts/*, with the gate and the deps passed in so they are tested without
// Next. The route files only wire the server gate and deps. No response holds an expected answer or the flags.
import { monitorProduct } from "@/lib/product-monitoring";
import { assessmentStartsPaused } from "@/lib/signup-pause-server";
import { attemptTokenOf, isAttemptId, parseStartBody, readJsonBody, v2Closed, v2Error, v2Json } from "./http";
import type { AssessmentV2Access } from "./access-server";
import { gradeIsLive, placementLiveGrades } from "./live-levels";
import { readResumeAddress } from "./resume-client";
import { isV2Grade, readAttempt, startAnonymousAttempt, submitAttemptAnswer, type StartDeps } from "./service";
import { InvalidAttemptData } from "./stored-placement";
import type { AttemptV2Outcome, AttemptV2View } from "./types";
import { finishedTestOf, type ResumeOpening } from "./test-client";

export type V2Gate = () => Promise<AssessmentV2Access>;
export type V2Deps = () => StartDeps | null;

const unavailable = () => v2Json({ error: "store_failed", message: "The test cannot be saved right now." }, 503);
async function attemptReply(pending: Promise<AttemptV2Outcome<{ view: AttemptV2View }>>) {
  try {
    const result = await pending;
    return result.ok ? v2Json(result.view) : v2Error(result);
  } catch (error) {
    if (!(error instanceof InvalidAttemptData)) throw error;
    monitorProduct("assessment.invalid_attempt");
    return unavailable();
  }
}

const notFound = () => v2Json({ error: "not_found", message: "No test was found." }, 404);

export async function startAttemptRoute(request: Request, gate: V2Gate, deps: V2Deps): Promise<Response> {
  if (!(await gate()).open) return v2Closed();
  if (assessmentStartsPaused()) return v2Json({ error: "signup_paused" }, 409);
  const body = await readJsonBody(request);
  if (!body.ok) return v2Error(body);
  const start = parseStartBody(body.value);
  if (!start.ok) return v2Error(start);
  const grades = placementLiveGrades();
  if (!grades) return unavailable();
  if (isV2Grade(start.value.grade) && !gradeIsLive(start.value.grade, grades)) return v2Json({ error: "grade_not_open" }, 409);
  const d = deps();
  if (!d) return unavailable();
  const started = await startAnonymousAttempt({ grade: start.value.grade, ...d });
  if (!started.ok) return v2Error(started);
  const { attemptId, token, grade, status, resumeUntil, answeredCount, twoBoxAnswered, question } = started;
  return v2Json({ attemptId, token, grade, status, resumeUntil, answeredCount, twoBoxAnswered, question }, 201);
}

export async function readAttemptRoute(request: Request, id: string, gate: V2Gate, deps: V2Deps): Promise<Response> {
  const access = await gate();
  if (!access.open) return v2Closed();
  if (!isAttemptId(id)) return notFound();
  const d = deps();
  if (!d) return unavailable();
  return attemptReply(readAttempt({ attemptId: id, token: attemptTokenOf(request.headers), parentId: access.parentId, ...d }));
}

export async function submitAnswerRoute(request: Request, id: string, gate: V2Gate, deps: V2Deps): Promise<Response> {
  const access = await gate();
  if (!access.open) return v2Closed();
  if (!isAttemptId(id)) return notFound();
  const body = await readJsonBody(request);
  if (!body.ok) return v2Error(body);
  const d = deps();
  if (!d) return unavailable();
  const { questionId, boxes, timeMs, awayCount, awayMs } = body.value;
  return attemptReply(submitAttemptAnswer({ attemptId: id, token: attemptTokenOf(request.headers), parentId: access.parentId, questionId, boxes, timeMs, awayCount, awayMs, ...d }));
}

/**
 * What /start/resume shows (D11, S3). A notice ("missing", "expired") carries no attempt field. "tab": the address has an
 * attempt but no token and no owner session, so the browser opens it with the token this tab keeps (S2), or shows the
 * missing-link notice when the tab keeps none.
 */
export type ResumePage = { kind: "missing" } | { kind: "expired" } | ResumeOpening;

/**
 * The resume page's attempt, read on the server; null when the gate is closed (the page is not found). A token in the
 * address must match, also for a signed-in owner (S3). With no token, only the signed-in owner opens it here (a parent's
 * own attempt has no token in the browser, D11).
 */
/**
 * A page's query as the resume address reads it: an absent key is null, one value is kept, and any other value (a
 * repeated `token`) is "", which the address refuses. A repeated token never reads as no token (the owner's path).
 */
export function queryReader(query: Record<string, string | string[] | undefined>): { get(key: string): string | null } {
  return { get: (key) => { const value = query[key]; return value === undefined ? null : typeof value === "string" ? value : ""; } };
}

/** The saved child's first name for the signed-in parent's own attempt; null when there is none to give. */
export type OwnedChildName = (parentId: string, attemptId: string) => Promise<string | null>;

export async function resumePageState(params: { get(key: string): string | null }, gate: V2Gate, deps: V2Deps, childName?: OwnedChildName): Promise<ResumePage | null> {
  const access = await gate();
  if (!access.open) return null;
  const address = readResumeAddress(params);
  if (address.kind === "bad") return { kind: "missing" };
  const { attemptId } = address;
  if (address.kind === "attempt" && !access.parentId) return { kind: "tab", attemptId };
  const d = deps();
  if (!d) throw new Error("assessment v2 resume: the secret key is not set");
  const token = address.kind === "link" ? address.token : null;
  const read = await readAttempt({ attemptId, token, parentId: token ? null : access.parentId, ...d });
  if (!read.ok) {
    if (read.code === "not_found") return token ? { kind: "missing" } : { kind: "tab", attemptId };
    throw new Error(`assessment v2 resume: ${read.code}`);
  }
  if (read.view.status === "expired") return { kind: "expired" };
  // UNI-411: the owner's attempt is a saved child's (started from Account), and the report reads that child, so the page
  // carries the saved name and never asks for one. A failed lookup leaves the page as before: this device asks.
  const owner = !token && access.parentId ? access.parentId : null;
  const name = owner && childName ? (await childName(owner, attemptId).catch(() => null))?.trim() : undefined;
  const named = name ? { childName: name } : {};
  // The End screen keeps the address's token: the parent's claim after the test needs it (UNI-345). The owner's is null.
  // `finished` (the status and question count the read already gives) lets a reload after the last answer still count
  // the finished test in the launch funnel (UNI-332).
  if (read.view.status === "completed") return { kind: "end", attemptId, token, finished: finishedTestOf(read.view), ...named };
  return { kind: "test", attemptId, token, view: read.view, ...named };
}
