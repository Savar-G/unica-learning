import { after } from "next/server";
import { isHelpAnswer } from "@/lib/assessment";
import { isUuid } from "@/lib/assessment-store";
import { linkOrigin } from "@/lib/account-server";
import { runReportJob } from "@/lib/report-job";
import { reportEmailAllowed } from "@/lib/report-retry-server";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { refusalResponse, testFail, type FinishResult } from "@/lib/test-api";
import { finishTest, type HelpInput } from "@/lib/test-attempt";
import { attemptStore } from "@/lib/test-attempt-server";

export const maxDuration = 300;

export async function POST(request: Request, ctx: RouteContext<"/api/account/assessments/[id]/finish">) {
  const parent = await parentId(await sessionClient());
  if (!parent) return testFail("signed_out", 401);
  const admin = adminClient();
  if (!admin) return testFail("store_failed", 503);
  const { id } = await ctx.params;
  if (!isUuid(id)) return testFail("not_found", 404);

  const result = await finishTest(attemptStore(admin), parent, id, await helpAnswer(request), Date.now());
  if (!result.ok) return refusalResponse(result);
  if (result.finished === "already" && result.completedAt !== null && Date.now() - result.completedAt < maxDuration * 1000) return Response.json({ ok: true } satisfies FinishResult);
  const origin = linkOrigin(request);
  const assessmentId = result.id;
  after(() => runReportJob(assessmentId, origin, result.finished === "already" ? { mayEmail: () => reportEmailAllowed(assessmentId) } : {}));
  return Response.json({ ok: true } satisfies FinishResult);
}

async function helpAnswer(request: Request): Promise<HelpInput> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return null;
  }
  const value = body && typeof body === "object" ? (body as { help?: unknown }).help : undefined;
  if (value === undefined || value === null) return null;
  return isHelpAnswer(value) ? value : "invalid";
}
