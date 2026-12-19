import { isUuid } from "@/lib/assessment-store";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { refusalResponse, testFail, type StepResult } from "@/lib/test-api";
import { doneChecking, type CheckSection } from "@/lib/test-attempt";
import { attemptStore } from "@/lib/test-attempt-server";

export async function POST(request: Request, ctx: RouteContext<"/api/account/assessments/[id]/check">) {
  const parent = await parentId(await sessionClient());
  if (!parent) return testFail("signed_out", 401);
  const admin = adminClient();
  if (!admin) return testFail("store_failed", 503);
  const { id } = await ctx.params;
  if (!isUuid(id)) return testFail("not_found", 404);

  let body: { section?: unknown };
  try {
    body = (await request.json()) ?? {};
  } catch {
    return testFail("bad_json", 400);
  }
  if (body.section !== "stage1" && body.section !== "stage2" && body.section !== "stage3" && !(typeof body.section === "string" && /^block-[1-9][0-9]*$/.test(body.section))) return testFail("invalid", 400);

  const result = await doneChecking(attemptStore(admin), parent, id, body.section as CheckSection, Date.now());
  if (!result.ok) return refusalResponse(result);
  return Response.json({ ok: true, step: result.step } satisfies StepResult, { headers: { "Cache-Control": "no-store" } });
}
