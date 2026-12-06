// The on-device report preview. The attempt token stays in the Authorization header.
import type { V2TokenReportLoad } from "@/lib/assessment-v2-report/server";
import { parseClaimBody } from "./claim";
import { attemptTokenOf, isAttemptId, parseJsonBody, readBody, v2Closed, v2Error, v2Json } from "./http";
import { regionColumns } from "./regions";
import type { V2Gate } from "./routes";

export async function previewReportRoute(
  request: Request,
  id: string,
  gate: V2Gate,
  load: (attemptId: string, token: string | null, child: { firstName: string } & ReturnType<typeof regionColumns>) => Promise<V2TokenReportLoad>,
): Promise<Response> {
  if (!(await gate()).open) return v2Closed();
  const notFound = () => v2Json({ error: "not_found", message: "No test was found." }, 404);
  if (!isAttemptId(id)) return notFound();
  const raw = await readBody(request);
  if (raw === null) return v2Json({ error: "bad_request", message: "The request is too big." }, 413);
  const body = parseJsonBody(raw);
  if (!body.ok) return v2Error(body);
  const profile = parseClaimBody(body.value);
  if ("ok" in profile) return v2Json({ error: profile.code, message: profile.message }, profile.status);
  if (!("firstName" in profile.child)) return v2Json({ error: "bad_request", message: "Enter your child's first name." }, 400);
  const loaded = await load(id, attemptTokenOf(request.headers), { ...profile.child, ...regionColumns(profile.region) });
  if (loaded.status === "found") return v2Json(loaded);
  if (loaded.status === "saved") return v2Json({ error: "already_claimed", message: "This report is saved to an account. Sign in to see it." }, 409);
  if (loaded.status === "unavailable") return v2Json({ error: "store_failed", message: "The report cannot be shown right now." }, 503);
  return notFound();
}
