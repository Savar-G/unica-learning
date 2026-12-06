// The on-device report preview. The attempt token stays in the Authorization header. Before a claim the request
// carries only the region (D-348): the child's first name stays on the device, which adds it to the view.
import type { V2TokenReportLoad } from "@/lib/assessment-v2-report/server";
import { attemptTokenOf, isAttemptId, parseJsonBody, readBody, v2Closed, v2Error, v2Json } from "./http";
import { cleanRegion, regionColumns } from "./regions";
import type { V2Gate } from "./routes";

export async function previewReportRoute(
  request: Request,
  id: string,
  gate: V2Gate,
  load: (attemptId: string, token: string | null, region: ReturnType<typeof regionColumns>) => Promise<V2TokenReportLoad>,
): Promise<Response> {
  if (!(await gate()).open) return v2Closed();
  const notFound = () => v2Json({ error: "not_found", message: "No test was found." }, 404);
  if (!isAttemptId(id)) return notFound();
  const raw = await readBody(request);
  if (raw === null) return v2Json({ error: "bad_request", message: "The request is too big." }, 413);
  const body = parseJsonBody(raw);
  if (!body.ok) return v2Error(body);
  const extra = Object.keys(body.value).filter((key) => key !== "region");
  const nested = body.value.region;
  // Before a claim only the region leaves the device (D-348): a name or anything else nested in it is refused too.
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    extra.push(...Object.keys(nested).filter((key) => key !== "country" && key !== "subdivision").map((key) => `region.${key}`));
  }
  if (extra.length > 0) return v2Json({ error: "bad_request", message: `Unknown field: ${extra.join(", ")}.` }, 400);
  const region = cleanRegion(body.value.region);
  if (!region) return v2Json({ error: "bad_request", message: "Choose Canada or the United States, and the province or state." }, 400);
  const loaded = await load(id, attemptTokenOf(request.headers), regionColumns(region));
  if (loaded.status === "found") return v2Json(loaded);
  if (loaded.status === "saved") return v2Json({ error: "already_claimed", message: "This report is saved to an account. Sign in to see it." }, 409);
  if (loaded.status === "unavailable") return v2Json({ error: "store_failed", message: "The report cannot be shown right now." }, 503);
  return notFound();
}
