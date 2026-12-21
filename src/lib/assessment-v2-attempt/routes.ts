import { readAssessmentSource, type AssessmentSource } from "@/lib/assessment-acquisition";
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
export type V2Deps = () => (StartDeps & {
  capture?: (id: string, source: AssessmentSource) => Promise<void>;
  onFinish?: (request: Request, id: string) => void;
}) | null;

const unavailable = () => v2Json({ error: "store_failed", message: "The test cannot be saved right now." }, 503);
async function attemptReply(pending: Promise<AttemptV2Outcome<{ view: AttemptV2View }>>, onFinish?: () => void) {
  try {
    const result = await pending;
    if (result.ok && result.view.status === "completed") onFinish?.();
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
  const source = readAssessmentSource(request.headers);
  if (source && d.capture) {
    try { await d.capture(started.attemptId, source); }
    catch { console.error("[assessment] source unavailable"); }
  }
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
  return attemptReply(
    submitAttemptAnswer({ attemptId: id, token: attemptTokenOf(request.headers), parentId: access.parentId, questionId, boxes, timeMs, awayCount, awayMs, ...d }),
    () => d.onFinish?.(request, id),
  );
}

export type ResumePage = { kind: "missing" } | { kind: "expired" } | ResumeOpening;

export function queryReader(query: Record<string, string | string[] | undefined>): { get(key: string): string | null } {
  return { get: (key) => { const value = query[key]; return value === undefined ? null : typeof value === "string" ? value : ""; } };
}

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
  const owner = !token && access.parentId ? access.parentId : null;
  const name = owner && childName ? (await childName(owner, attemptId).catch(() => null))?.trim() : undefined;
  const named = name ? { childName: name } : {};
  if (read.view.status === "completed") return { kind: "end", attemptId, token, finished: finishedTestOf(read.view), ...named };
  return { kind: "test", attemptId, token, view: read.view, ...named };
}
