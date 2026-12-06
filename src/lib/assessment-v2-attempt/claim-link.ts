// The emailed save link of the placement report (UNI-345, docs/assessment-v2-claim.md "The link"). The link is
// /start/save#t=<token>: the token sits in the fragment, so it reaches no server log; the page posts it in a JSON body.
// Reading the page changes nothing (claimLinkPage); only the button's same-origin post claims (redeemClaimLink). The
// click resolves the current Auth owner and holds that user's finish claim. The database retires an unconfirmed half
// signup before any family exists for its id. The server creates a confirmed replacement, claims for that id, and
// verifies the id again when signing this device in.
import { randomUUID } from "node:crypto";
import { MAX_CHILDREN } from "@/lib/account";
import { hashToken } from "@/lib/sign-in-link";
import type { ClaimV2Store } from "./claim-store";
import { parseJsonBody, readBody, v2Json } from "./http";
import type { ClaimByLinkRefusal, ClaimByLinkResult, ReportClaimStore } from "./report-claim-store";
import { parentNameOf, type ClaimLinkPage, type LinkPageError, type SaveLinkUse, type SignedInHere } from "./save-page";
import { reportReadyPath } from "./test-client";

/** create_family's cap: new families in 10 minutes. */
export const LINK_FAMILY_CAP = 20;

export interface LinkAuthUser { id: string; email: string }
export type FinishHold = "claimed" | "exists" | "busy" | "failed";

export interface LinkAuth {
  /** The verified signed-in user of this device, or null. */
  signedIn(): Promise<LinkAuthUser | null>;
  /** Makes the Auth user of this email with the email confirmed and no password; "exists" when one already has it. */
  createConfirmedUser(email: string): Promise<LinkAuthUser | "exists" | null>;
  takeFinish(id: string, claim: string): Promise<FinishHold>;
  releaseFinish(id: string, claim: string): Promise<void>;
  /** Signs this device out (only this device's session). */
  signOutHere(): Promise<void>;
  /** A one-time sign-in token for the Auth user that has this email now, with that user's id; null when none. Never makes a user. */
  sessionLinkFor(email: string): Promise<{ userId: string; tokenHash: string } | null>;
  /** Spends the token on this device's session; the id of the user it signed in, or null. */
  verifySessionLink(tokenHash: string): Promise<string | null>;
}

export interface ClaimLinkDeps {
  store: ReportClaimStore;
  claimStore: Pick<ClaimV2Store, "readAttempt">;
  auth: LinkAuth;
  now: () => number;
  newClaimId?: () => string;
}

/** The page's state. It only reads: a mail scanner that opens the link changes nothing. */
export async function claimLinkPage(token: unknown, deps: ClaimLinkDeps): Promise<ClaimLinkPage> {
  const hash = hashToken(token);
  const link = hash ? await deps.store.linkByHash(hash) : null;
  if (!hash || !link) return { kind: "unknown" };
  const signed = await deps.auth.signedIn();
  if (link.open && Date.parse(link.open.linkExpiresAt) <= deps.now()) return { kind: "link_expired" };
  const recipient = link.open ? await deps.store.recipientByLink(hash, new Date(deps.now()).toISOString()) : { status: "used" as const };
  if (recipient.status === "link_expired") return { kind: "link_expired" };
  if (recipient.status === "used") {
    const attempt = await deps.claimStore.readAttempt(link.attemptId);
    const signedIn: SignedInHere = !signed ? "none" : attempt?.parentId === signed.id ? "owner" : "other";
    return { kind: "used", attemptId: link.attemptId, signedIn };
  }
  if (recipient.status === "unavailable") throw new Error("assessment v2 link recipient unavailable");
  if (recipient.status !== "recipient" || !link.open) return { kind: "unknown" };
  const { userId } = recipient;
  return {
    kind: "open",
    firstName: link.open.firstName,
    needsName: !userId || !(await deps.store.parentExists(userId)),
    otherSignedIn: !!signed && signed.id !== userId,
  };
}

const REFUSAL_PAGE: Record<ClaimByLinkRefusal, LinkPageError> = {
  unknown: "unknown", used: "used", link_expired: "link_expired", email_mismatch: "email_mismatch", name_required: "name_required",
  unavailable: "unavailable", busy: "busy", too_many_children: "too_many_children",
  // The test went (the 7-day cleanup or a family deletion) or is not one a link can save: the link no longer works.
  not_found: "unknown", expired: "unknown", not_completed: "unknown", already_claimed: "used",
  child_not_found: "failed", parent_not_found: "failed",
};

export type LinkUse = { kind: "opened"; attemptId: string } | { kind: "refused"; error: LinkPageError };
type LinkRefusal = Extract<LinkUse, { kind: "refused" }>;
const refused = (error: LinkPageError): LinkRefusal => ({ kind: "refused", error });

/**
 * Signs this device in as exactly `user` (the id the claim used), or not at all. The sign-in token is made for the
 * address, so the Auth user it names, and the user the session then holds, must both be this id: an address that moved
 * to another user since the claim signs no one in.
 */
async function startSessionAs(auth: LinkAuth, user: LinkAuthUser, signOutFirst: boolean): Promise<boolean> {
  if (signOutFirst) await auth.signOutHere();
  const link = await auth.sessionLinkFor(user.email);
  if (!link || link.userId !== user.id) return false;
  const started = await auth.verifySessionLink(link.tokenHash);
  if (started === user.id) return true;
  if (started) await auth.signOutHere();
  return false;
}

/** The button's post: `token` and, for a new account, `name`. */
export async function redeemClaimLink({ token, name }: { token: unknown; name: unknown }, deps: ClaimLinkDeps): Promise<LinkUse> {
  const hash = hashToken(token);
  const link = hash ? await deps.store.linkByHash(hash) : null;
  if (!hash || !link) return refused("unknown");
  if (!link.open) return refused("used");
  if (Date.parse(link.open.linkExpiresAt) <= deps.now()) return refused("link_expired");
  const { email } = link.open;
  const readRecipient = () => deps.store.recipientByLink(hash, new Date(deps.now()).toISOString());
  const resolved = await readRecipient();
  if (resolved.status !== "recipient") return refused(resolved.status);

  const parentName = parentNameOf(name);
  if (!parentName && (!resolved.userId || !(await deps.store.parentExists(resolved.userId)))) return refused("name_required");

  let userId = resolved.userId;
  if (!userId) {
    const created = await deps.auth.createConfirmedUser(email);
    if (created === "exists") {
      const current = await readRecipient();
      if (current.status !== "recipient") return refused(current.status);
      userId = current.userId;
    } else if (created) userId = created.id;
  }
  if (!userId) return refused("failed");

  const claimAs = async (candidateId: string): Promise<ClaimByLinkResult | LinkRefusal> => {
    const claim = (deps.newClaimId ?? randomUUID)();
    const held = await deps.auth.takeFinish(candidateId, claim);
    if (held === "busy") return refused("busy");
    if (held === "failed") {
      await deps.auth.releaseFinish(candidateId, claim);
      return refused("failed");
    }
    try {
      return await deps.store.claimByLink({
        linkTokenHash: hash, userId: candidateId, userEmail: email, now: new Date(deps.now()).toISOString(), maxChildren: MAX_CHILDREN,
        parentName, familyCap: LINK_FAMILY_CAP,
      });
    } finally {
      if (held === "claimed") await deps.auth.releaseFinish(candidateId, claim);
    }
  };

  let result = await claimAs(userId);
  if ("status" in result && result.status === "replace_user") {
    // The retired id is gone. If someone else took the address first, recheck it on the next press.
    const replacement = await deps.auth.createConfirmedUser(email);
    if (replacement === "exists") return refused("busy");
    if (!replacement) return refused("failed");
    userId = replacement.id;
    result = await claimAs(userId);
  }
  if ("kind" in result) return result;
  if (result.status === "replace_user") return refused("failed");
  if (result.status !== "claimed" && result.status !== "already_claimed_by_self") return refused(REFUSAL_PAGE[result.status]);
  const signed = await deps.auth.signedIn();
  if (signed?.id !== userId && !(await startSessionAs(deps.auth, { id: userId, email }, signed !== null))) return refused("signin_failed");
  return { kind: "opened", attemptId: result.attemptId };
}

/**
 * Only our own page may post. The browser sends `Origin` on every POST; /start/save is served with
 * `Referrer-Policy: same-origin` (referrer-policy.ts), which keeps it on a same-origin post, so a missing or "null"
 * Origin is refused like a foreign one. Another site could otherwise sign a visitor in to the account of the link's email.
 */
export const sameOriginPost = (request: Request): boolean => request.headers.get("origin") === new URL(request.url).origin;

/** The token and name of a page post (a JSON body), or null when the body is not one. */
async function linkBody(request: Request): Promise<{ token: unknown; name: unknown } | null> {
  const raw = await readBody(request);
  const parsed = raw === null ? null : parseJsonBody(raw);
  return parsed?.ok ? { token: parsed.value.t, name: parsed.value.name } : null;
}

type Gate = () => Promise<{ open: boolean }>;
const forbidden = () => new Response(null, { status: 403 });

/** POST /api/assessment-v2/claim-link/read: what the link will save. It changes nothing. */
export async function claimLinkReadRoute(request: Request, gate: Gate, deps: () => ClaimLinkDeps | null): Promise<Response> {
  if (!sameOriginPost(request)) return forbidden();
  if (!(await gate()).open) return new Response(null, { status: 404 });
  const body = await linkBody(request);
  const d = deps();
  if (!body || !d) return v2Json({ page: { kind: "unknown" } satisfies ClaimLinkPage });
  try {
    return v2Json({ page: await claimLinkPage(body.token, d) });
  } catch (error) {
    console.error("[assessment-v2] save link read failed:", error instanceof Error ? error.message : "unknown");
    return v2Json({ error: "store_failed" }, 503);
  }
}

/**
 * POST /api/assessment-v2/claim-link/use, with the gate and the deps passed in so it is tested without Next. A refused
 * click answers the reason (the page shows it in place, with the token held in memory); a claim answers the report's
 * address under the banner. No answer, address or log line holds the token.
 */
export async function claimLinkUseRoute(request: Request, gate: Gate, deps: () => ClaimLinkDeps | null): Promise<Response> {
  if (!sameOriginPost(request)) return forbidden();
  if (!(await gate()).open) return new Response(null, { status: 404 });
  const body = await linkBody(request);
  const reply = (use: SaveLinkUse) => v2Json(use);
  const d = deps();
  if (!body) return reply({ status: "refused", error: "unknown" });
  if (!d) return reply({ status: "refused", error: "failed" });
  let used: LinkUse;
  try {
    used = await redeemClaimLink(body, d);
  } catch (error) {
    // Only the message of our own errors: they name a step and a code, never the address or the token.
    console.error("[assessment-v2] save link failed:", error instanceof Error ? error.message : "unknown");
    return reply({ status: "refused", error: "failed" });
  }
  return reply(used.kind === "refused" ? { status: "refused", error: used.error } : { status: "opened", path: reportReadyPath(used.attemptId) });
}
