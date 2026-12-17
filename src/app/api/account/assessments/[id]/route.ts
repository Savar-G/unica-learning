import { isUuid } from "@/lib/assessment-store";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { refusalResponse, testFail, type StepResult } from "@/lib/test-api";
import { nextStep } from "@/lib/test-attempt";
import { attemptStore } from "@/lib/test-attempt-server";

export async function GET(_request: Request, ctx: RouteContext<"/api/account/assessments/[id]">) {
  const parent = await parentId(await sessionClient());
  if (!parent) return testFail("signed_out", 401);
  const admin = adminClient();
  if (!admin) return testFail("store_failed", 503);
  const { id } = await ctx.params;
  if (!isUuid(id)) return testFail("not_found", 404);
  const result = await nextStep(attemptStore(admin), parent, id, Date.now());
  if (!result.ok) return refusalResponse(result);
  return Response.json({ ok: true, step: result.step, ...(result.break && { break: result.break }) } satisfies StepResult, { headers: { "Cache-Control": "no-store" } });
}
