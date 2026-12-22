import { restartFamilyPlan } from "@/lib/plan-controls-server";
import { planControlFail as fail, planControlRequest } from "@/lib/plan-control-request";
import { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";
import { noticeStore } from "@/lib/maya-notice-store";
import { saveRestartAgreement } from "@/lib/plan-agreement-server";
import { monitorProduct } from "@/lib/product-monitoring";
import { adminClient } from "@/lib/supabase-auth";

export async function POST(request: Request) {
  const parsed = await planControlRequest(request);
  if (parsed instanceof Response) return parsed;
  try {
    const result = await restartFamilyPlan(parsed.parent, parsed.card, parsed.body.action === "confirm" ? String(parsed.body.token) : undefined);
    if (!result.ok && result.error === "placed_lower") {
      monitorProduct("billing.lower_placement_hold", { reason: "restart_refused", cardId: parsed.card });
    }
    if (!result.ok) return fail(result.error, result.error === "not_found" ? 404 : result.error === "unavailable" ? 503 : 409);
    if (result.state === "preview") return Response.json({ ...result, notice: MAYA_NOTICE_VERSION });
    const db = parsed.body.action === "confirm" ? adminClient() : null;
    if (db) await saveRestartAgreement(parsed.parent, parsed.body.notice, MAYA_NOTICE_VERSION, noticeStore(db));
    return Response.json(result);
  } catch (error) {
    console.error("[plan] restart failed", error instanceof Error ? error.message : "failed");
    return fail("pending", 502);
  }
}
