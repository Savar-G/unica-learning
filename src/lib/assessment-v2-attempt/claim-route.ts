// The handler behind POST /api/assessment-v2/attempts/[id]/claim, with the gate, the session and the deps passed in so
// it is tested without Next. The parent comes from the session, never from the body; the attempt from its token.
import type { ClaimV2Store } from "./claim-store";
import { claimAttemptV2, type ClaimStartDeps } from "./claim";
import { attemptTokenOf, isAttemptId, parseJsonBody, readBody, v2Closed, v2Error, v2Json } from "./http";
import type { OnCompleted } from "./service";
import type { V2Gate } from "./routes";

/** The signed-in parent (null when signed out or without a parent row) and whether their email is confirmed. */
export interface ClaimSession { parentId: string | null; emailVerified: boolean }
export interface ClaimDeps { store: ClaimV2Store; now: () => number; start?: ClaimStartDeps; onClaim?: (owner: Parameters<OnCompleted>[0], reportOnly: boolean) => void }

export async function claimAttemptRoute(request: Request, id: string, gate: V2Gate, session: () => Promise<ClaimSession>, deps: () => ClaimDeps | null): Promise<Response> {
  if (!(await gate()).open) return v2Closed();
  if (!isAttemptId(id)) return v2Json({ error: "not_found", message: "No test was found." }, 404);
  const raw = await readBody(request);
  const body = raw === null ? { ok: false as const, code: "bad_request" as const, status: 413, message: "The request is too big." } : parseJsonBody(raw);
  if (!body.ok) return v2Error(body);
  const d = deps();
  if (!d) return v2Json({ error: "store_failed", message: "The test cannot be saved right now." }, 503);
  const who = await session();
  const done = await claimAttemptV2({ attemptId: id, token: attemptTokenOf(request.headers), parentId: who.parentId, emailVerified: who.emailVerified, body: body.value, ...d });
  if (!done.ok) return v2Json({ error: done.code, message: done.message }, done.status);
  const { attemptId, childId, alreadyClaimed, reportOnly, reportPath } = done;
  if (who.parentId) d.onClaim?.({ attemptId, childId, parentId: who.parentId }, reportOnly);
  return v2Json({ attemptId, childId, alreadyClaimed, reportOnly, reportPath });
}
