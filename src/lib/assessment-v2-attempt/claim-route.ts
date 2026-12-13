// The session owns the claim. The attempt token only identifies the test to save.
import { claimAttemptV2, type ClaimStartDeps } from "./claim";
import type { ClaimV2Store } from "./claim-store";
import { attemptTokenOf, hasNul, isAttemptId, parseJsonBody, readBody, v2Closed, v2Error, v2Json } from "./http";
import type { OnCompleted } from "./service";
import type { V2Gate } from "./routes";
import { normalizePhone } from "@/lib/phone-number";

export interface ClaimSession { parentId: string | null; emailVerified: boolean; email?: string; restricted?: boolean }
export interface ClaimDeps {
  store: ClaimV2Store;
  now: () => number;
  start?: ClaimStartDeps;
  hasMobile?: (parentId: string) => Promise<boolean>;
  saveMobile?: (parentId: string, mobile: string) => Promise<string | null>;
  /**
   * After every successful claim (a retry too): the results email (Report v2) and the Workbook 1 preview. `saved`: the
   * session's address when this claim saved the report now, for verified public results delivery.
   */
  onClaim?: (owner: Parameters<OnCompleted>[0], reportOnly: boolean, saved?: { email: string }) => void;
}

export async function claimAttemptRoute(request: Request, id: string, gate: V2Gate, session: () => Promise<ClaimSession>, deps: () => ClaimDeps | null): Promise<Response> {
  if (!(await gate()).open) return v2Closed();
  if (!isAttemptId(id)) return v2Json({ error: "not_found", message: "No test was found." }, 404);
  const raw = await readBody(request);
  const body = raw === null ? { ok: false as const, code: "bad_request" as const, status: 413, message: "The request is too big." } : parseJsonBody(raw);
  if (!body.ok) return v2Error(body);
  const d = deps();
  if (!d) return v2Json({ error: "store_failed", message: "The test cannot be saved right now." }, 503);
  const who = await session();
  const { accountId, accountEmail, parentName, createNewChild, mobile, ...fields } = body.value;
  if (!who.restricted && ((accountId !== undefined && who.parentId !== accountId)
    || (accountEmail !== undefined && (typeof accountEmail !== "string" || who.email?.toLowerCase() !== accountEmail.toLowerCase())))) {
    return v2Json({ error: "session_changed", message: "Sign in again to save this report." }, 409);
  }
  if (parentName !== undefined && (typeof parentName !== "string" || hasNul(parentName) || parentName.trim().length < 2 || parentName.trim().length > 120)) {
    return v2Json({ error: "bad_request", message: "Enter your name to finish saving the report." }, 400);
  }
  if (createNewChild !== undefined && (typeof createNewChild !== "boolean" || fields.existingChildId !== undefined)) {
    return v2Json({ error: "bad_request", message: "Choose one of your children or add a new child." }, 400);
  }
  const phone = normalizePhone(mobile);
  if (mobile !== undefined && (!phone || !d.saveMobile)) {
    return v2Json({ error: "invalid_mobile", message: "Enter a valid Canadian or US mobile number." }, 400);
  }
  if (!phone && who.parentId && who.emailVerified && !who.restricted && d.hasMobile && !await d.hasMobile(who.parentId)) {
    return v2Json({ error: "mobile_required", message: "Enter your mobile number." }, 400);
  }
  const done = await claimAttemptV2({
    attemptId: id, token: attemptTokenOf(request.headers), ...who, body: fields,
    parentName: typeof parentName === "string" ? parentName.trim() : undefined,
    createNewChild: createNewChild === true, ...d,
  });
  if (!done.ok) {
    return v2Json({
      error: done.code, message: done.message, ...(done.children && { children: done.children }),
      ...(done.savedChildName && { savedChildName: done.savedChildName }),
    }, done.status);
  }
  const { attemptId, childId, alreadyClaimed, reportOnly, reportPath } = done;
  if (who.parentId) d.onClaim?.({ attemptId, childId, parentId: who.parentId }, reportOnly, !alreadyClaimed && who.email ? { email: who.email } : undefined);
  // Save the parent row in a separate transaction. Claims take a parent FOR SHARE lock before child and attempt locks.
  // A failed phone write is retryable through the existing idempotent claim and never overwrites an Account edit.
  if (who.parentId && phone && !await d.saveMobile?.(who.parentId, phone)) {
    return v2Json({ error: "store_failed", message: "We could not save your mobile number. Try again." }, 503);
  }
  return v2Json({ attemptId, childId, alreadyClaimed, reportOnly, reportPath });
}
