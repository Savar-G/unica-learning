import type { CardRequest, CardResult, NextStepError } from "@/lib/next-step";
import { readV2ReportEnrolment } from "@/lib/assessment-v2-report/planning-store";
import { startCard } from "@/lib/next-step-server";
import { isUuid } from "@/lib/assessment-store";
import { parentId, sessionClient } from "@/lib/supabase-auth";

const fail = (error: NextStepError, status: number) => Response.json({ ok: false, error } satisfies CardResult, { status });

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return fail("bad_json", 415);
  const id = await parentId(await sessionClient());
  if (!id) return fail("signed_out", 401);

  let body: Partial<CardRequest>;
  try {
    body = await request.json();
  } catch {
    return fail("bad_json", 400);
  }
  if (typeof body.report !== "string" || !isUuid(body.report) || body.plan !== "one") return fail("invalid", 400);

  const result = await startCard(id, body.report, body.plan, body.src === "email" ? "email" : "account", new URL(request.url).origin, readV2ReportEnrolment);
  if (!result.ok) {
    const status = "status" in result ? result.status : 400;
    console.error("[next-step] card refused", result.error, status);
    return fail(result.error, status);
  }
  return Response.json(result satisfies CardResult);
}
