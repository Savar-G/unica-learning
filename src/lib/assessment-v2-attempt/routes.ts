// The handlers behind /api/assessment-v2/attempts/*, with the gate and the deps passed in so they are tested without
// Next. The route files only wire the server gate and deps. No response holds an expected answer or the flags.
import { attemptTokenOf, isAttemptId, parseJsonBody, parseStartBody, readBody, v2Closed, v2Error, v2Json } from "./http";
import type { AssessmentV2Access } from "./access-server";
import { readAttempt, startAnonymousAttempt, submitAttemptAnswer, type StartDeps } from "./service";

export type V2Gate = () => Promise<AssessmentV2Access>;
export type V2Deps = () => StartDeps | null;

const unavailable = () => v2Json({ error: "store_failed", message: "The test cannot be saved right now." }, 503);
const notFound = () => v2Json({ error: "not_found", message: "No test was found." }, 404);

async function bodyOf(request: Request) {
  const raw = await readBody(request);
  if (raw === null) return { ok: false as const, code: "bad_request" as const, status: 413, message: "The request is too big." };
  return parseJsonBody(raw);
}

export async function startAttemptRoute(request: Request, gate: V2Gate, deps: V2Deps): Promise<Response> {
  if (!(await gate()).open) return v2Closed();
  const body = await bodyOf(request);
  if (!body.ok) return v2Error(body);
  const start = parseStartBody(body.value);
  if (!start.ok) return v2Error(start);
  const d = deps();
  if (!d) return unavailable();
  const started = await startAnonymousAttempt({ grade: start.value.grade, ...d });
  if (!started.ok) return v2Error(started);
  const { attemptId, token, grade, status, resumeUntil, answeredCount, question } = started;
  return v2Json({ attemptId, token, grade, status, resumeUntil, answeredCount, question }, 201);
}

export async function readAttemptRoute(request: Request, id: string, gate: V2Gate, deps: V2Deps): Promise<Response> {
  const access = await gate();
  if (!access.open) return v2Closed();
  if (!isAttemptId(id)) return notFound();
  const d = deps();
  if (!d) return unavailable();
  const read = await readAttempt({ attemptId: id, token: attemptTokenOf(request.headers), parentId: access.parentId, ...d });
  return read.ok ? v2Json(read.view) : v2Error(read);
}

export async function submitAnswerRoute(request: Request, id: string, gate: V2Gate, deps: V2Deps): Promise<Response> {
  const access = await gate();
  if (!access.open) return v2Closed();
  if (!isAttemptId(id)) return notFound();
  const body = await bodyOf(request);
  if (!body.ok) return v2Error(body);
  const d = deps();
  if (!d) return unavailable();
  const { questionId, boxes, timeMs, awayCount, awayMs } = body.value;
  const done = await submitAttemptAnswer({ attemptId: id, token: attemptTokenOf(request.headers), parentId: access.parentId, questionId, boxes, timeMs, awayCount, awayMs, ...d });
  return done.ok ? v2Json(done.view) : v2Error(done);
}
