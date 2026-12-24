import type { AttemptStatus, TestStep } from "@/lib/assessment";
import type { Refusal } from "@/lib/test-attempt";
import type { FactsRefusal } from "@/lib/test-attempt";
import type { BreakResume } from "@/lib/test-context";
import type { StrokeRecording } from "@/lib/strokes";

export type AssessmentStatus = AttemptStatus;

export type TestError =
  | "signed_out"
  | "bad_json"
  | "invalid"
  | "not_found"
  | "not_ready"
  | "signup_paused"
  | "conflict"
  | "incomplete"
  | "expired"
  | "retake_closed"
  | "work_too_big"
  | "use_v2"
  | "store_failed";

export type StartResult = { ok: true; id: string; resumed: boolean } | { ok: false; error: TestError };
export type StepResult = { ok: true; step: TestStep; break?: BreakResume } | { ok: false; error: TestError; step?: TestStep };
export type FinishResult = { ok: true } | { ok: false; error: TestError };

export const ANSWER_MAX = 12;
export { QUESTION_TIME_CAP_MS } from "@/lib/assessment/constants";

export interface WorkPayload {
  image?: string;
  text?: string;
  strokes?: StrokeRecording;
}

export const WORK_IMAGE_MAX_BYTES = 1_000_000;
export const WORK_TEXT_MAX = 1000;
export const STROKES_MAX_BYTES = 500_000;
export const ANSWER_BODY_MAX = 2_000_000;

export const testFail = (error: TestError, status: number, extra: object = {}) => Response.json({ ok: false, error, ...extra }, { status });

export function refusalResponse(refusal: Refusal | FactsRefusal): Response {
  switch (refusal.error) {
    case "not_found":
      return testFail("not_found", 404);
    case "expired":
      return testFail("expired", 410);
    case "conflict":
      return testFail("conflict", 409, refusal.step ? { step: refusal.step } : {});
    case "invalid":
      return testFail("invalid", 400, refusal.message ? { message: refusal.message } : {});
    case "typing_off":
      return testFail("invalid", 400, { message: "Grades 1 and 2 draw their work. Typed working is not taken." });
    case "work_too_big":
      return testFail("work_too_big", 413, { message: refusal.message });
    case "incomplete":
      return testFail("incomplete", 409);
    case "not_ready":
    case "signup_paused":
      return testFail(refusal.error, 409);
    case "busy":
      return testFail("store_failed", 503);
    case "retake_closed":
      return testFail("retake_closed", 409, { opensAt: new Date(refusal.opensAt).toISOString() });
    case "use_v2":
      return testFail("use_v2", 409);
    case "store_failed":
      return testFail("store_failed", refusal.unreadable ? 500 : 502);
  }
}
