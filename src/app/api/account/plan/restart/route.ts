import { isUuid } from "@/lib/assessment-store";
import { restartFamilyPlan } from "@/lib/plan-controls-server";
import { planControlFail as fail, planControlRequest } from "@/lib/plan-control-request";
import { pressedAt } from "@/lib/pressed-at";
import { monitorProduct } from "@/lib/product-monitoring";

export async function POST(request: Request) {
  const at = pressedAt(request);
  const parsed = await planControlRequest(request);
  if (parsed instanceof Response) return parsed;
  try {
    const { action, token, notice } = parsed.body;
    const result = action === "confirm" ? await restartFamilyPlan(parsed.parent, parsed.card, String(token), isUuid(notice) ? { notice, at } : undefined)
      : await restartFamilyPlan(parsed.parent, parsed.card);
    if (!result.ok && result.error === "placed_lower") {
      monitorProduct("billing.lower_placement_hold", { reason: "restart_refused", cardId: parsed.card });
    }
    if (!result.ok) return fail(result.error, result.error === "not_found" ? 404 : result.error === "unavailable" ? 503 : 409);
    return Response.json(result);
  } catch (error) {
    console.error("[plan] restart failed", error instanceof Error ? error.message : "failed");
    return fail("pending", 502);
  }
}
