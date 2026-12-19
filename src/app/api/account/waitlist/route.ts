import { observeAssessmentOutcome } from "@/lib/assessment-acquisition-server";
import type { NextStepError, WaitlistRequest, WaitlistResult } from "@/lib/next-step";
import { readV2ReportEnrolment } from "@/lib/assessment-v2-report/planning-store";
import { joinWaitlist } from "@/lib/next-step-server";
import { isUuid } from "@/lib/assessment-store";
import { findUnknownKeysDeep } from "@/lib/input-validation";
import { parentId, sessionClient } from "@/lib/supabase-auth";

const fail = (error: NextStepError, status: number) => Response.json({ ok: false, error } satisfies WaitlistResult, { status });

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return fail("bad_json", 415);
  const id = await parentId(await sessionClient());
  if (!id) return fail("signed_out", 401);

  let body: Partial<WaitlistRequest> | null;
  try {
    body = await request.json();
  } catch {
    return fail("bad_json", 400);
  }
  if (typeof body?.report !== "string" || !isUuid(body.report) || findUnknownKeysDeep(body, { report: "primitive" }).length) return fail("invalid", 400);

  const result = await joinWaitlist(id, body.report, new URL(request.url).origin, readV2ReportEnrolment);
  if (!result.ok) return fail(result.error, "status" in result ? result.status : 400);
  if (result.state === "joined") observeAssessmentOutcome(request, { event: "join", attempt: body.report, parent: id });
  return Response.json(result satisfies WaitlistResult);
}
