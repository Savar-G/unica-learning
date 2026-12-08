// The handler behind POST /api/account/assessment-v2/start (UNI-319), with the session, the gate and the deps passed
// in so it is tested without Next. Signed out is 401; a closed switch looks like no route (404). The reply never holds
// a token: the signed-in parent reads and answers the attempt through their session.
import { isUuid } from "@/lib/assessment-store";
import type { AssessmentV2Access } from "./access-server";
import { parseJsonBody, readBody, v2Closed, v2Error, v2Json } from "./http";
import { startParentAttemptV2, type ParentStartV2Deps } from "./parent-start";

export async function parentStartRoute(
  request: Request,
  signedIn: () => Promise<string | null>,
  gate: (parentId: string) => Promise<AssessmentV2Access>,
  deps: () => ParentStartV2Deps | null,
): Promise<Response> {
  const parentId = await signedIn();
  if (!parentId) return v2Json({ error: "signed_out", message: "Sign in to start a test." }, 401);
  if (!(await gate(parentId)).open) return v2Closed();
  const raw = await readBody(request);
  if (raw === null) return v2Json({ error: "bad_request", message: "The request is too big." }, 413);
  const body = parseJsonBody(raw);
  if (!body.ok) return v2Error(body);
  const { childId } = body.value;
  if (!isUuid(childId)) return v2Json({ error: "bad_request", message: "Choose a child for the test." }, 400);
  const d = deps();
  if (!d) return v2Json({ error: "store_failed", message: "The test cannot be saved right now." }, 503);
  const started = await startParentAttemptV2({ parentId, childId, ...d });
  if (!started.ok) return v2Error(started);
  return v2Json(started, started.resumed ? 200 : 201);
}
