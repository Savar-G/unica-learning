import { restartFamilyPlan } from "@/lib/plan-controls-server";
import { planControlFail as fail, planControlRequest } from "@/lib/plan-control-request";
import { monitorProduct } from "@/lib/product-monitoring";
export async function POST(request: Request) {
  const parsed = await planControlRequest(request);
  if (parsed instanceof Response) return parsed;
  try {
    const result = await restartFamilyPlan(parsed.parent, parsed.card, parsed.body.action === "confirm" ? String(parsed.body.token) : undefined);
    // UNI-383: a parent asked to pay again and was refused, so staff hear of it. The child's admin page says why.
    if (!result.ok && result.error === "placed_lower") monitorProduct("workbook.v2_book_failed", { step: "level" });
    if (!result.ok) return fail(result.error, result.error === "not_found" ? 404 : result.error === "unavailable" ? 503 : 409);
    return Response.json(result);
  } catch (error) {
    console.error("[plan] restart failed", error instanceof Error ? error.message : "failed");
    return fail("pending", 502);
  }
}
