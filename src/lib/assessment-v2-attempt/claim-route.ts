// The session owns the claim. The attempt token only identifies the test to save.
import { claimAttemptV2, type ClaimStartDeps } from "./claim";
import type { ClaimV2Store } from "./claim-store";
import { attemptTokenOf, hasNul, isAttemptId, parseJsonBody, readBody, v2Closed, v2Error, v2Json } from "./http";
import type { OnCompleted } from "./service";
import type { V2Gate } from "./routes";
import { normalizePhone } from "@/lib/phone-number";

export const PHONE_INVALID = "Enter a valid Canadian or US phone number.";

export interface ClaimSession { parentId: string | null; emailVerified: boolean; email?: string; restricted?: boolean }
export interface ClaimDeps {
  store: ClaimV2Store;
  now: () => number;
  start?: ClaimStartDeps;
  /** Saves the parent's phone number (parents.phone) once the claim has succeeded; false when it could not be saved. */
  savePhone?: (parentId: string, phone: string) => Promise<boolean>;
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
  const { accountId, accountEmail, parentName, createNewChild, phone, ...fields } = body.value;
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
  // The card requires the number. A number that is sent is checked here, whatever the browser did; an older tab that
  // sends none still saves its report.
  const phoneNumber = phone === undefined ? null : normalizePhone(phone);
  if (phone !== undefined && (!phoneNumber || !d.savePhone)) {
    return v2Json({ error: "invalid_phone", message: PHONE_INVALID }, 400);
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
  // The number is its own write after the claim. A failure answers like any save failure, and the parent's retry repeats it.
  if (who.parentId && phoneNumber && !await d.savePhone?.(who.parentId, phoneNumber)) {
    return v2Json({ error: "store_failed", message: "We could not save the report. Try again." }, 503);
  }
  return v2Json({ attemptId, childId, alreadyClaimed, reportOnly, reportPath });
}
