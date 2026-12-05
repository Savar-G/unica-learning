// The emailed save link of the placement report (UNI-345, docs/assessment-v2-claim.md "The link"). The link is
// /start/save#t=<token>: the token sits in the fragment, so it reaches no server log; the page posts it in a JSON body.
// Reading the page changes nothing (claimLinkPage); only the button's same-origin post claims (redeemClaimLink). The
// click checks the link first, so a dead link creates no Auth user; then it finds or makes the Auth user of the row's
// email (made with the email confirmed and no password), takes the one finish of that user (claim_family_finish), gives
// a half signup's Auth user (one with no parent row) a password nobody knows, and calls assessment_v2_claim_by_link,
// which makes the parent row, chooses the child under the parent's lock, or refuses with nothing written. Only after a
// claim does it sign this device in, and only as the very user id the claim used. Auth and the database sit behind
// seams, so every rule is tested in memory.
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
  /** The Auth user that has this email, or null. Never makes one. */
  findUser(email: string): Promise<LinkAuthUser | null>;
  userById(id: string): Promise<LinkAuthUser | null>;
  /** A half signup (an Auth user with no family): a password nobody knows (it ends the user's sessions) and the email confirmed. */
  lockHalfSignup(id: string): Promise<boolean>;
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
  if (!link) return { kind: "unknown" };
  const signed = await deps.auth.signedIn();
  if (!link.open) {
    const attempt = await deps.claimStore.readAttempt(link.attemptId);
    const signedIn: SignedInHere = !signed ? "none" : attempt && attempt.parentId === signed.id ? "owner" : "other";
    return { kind: "used", attemptId: link.attemptId, signedIn };
  }
  if (Date.parse(link.open.linkExpiresAt) <= deps.now()) return { kind: "link_expired" };
  const family = await deps.store.familyByEmail(link.open.email);
  return {
    kind: "open",
    firstName: link.open.firstName,
    needsName: !family,
    otherSignedIn: !!signed && signed.email.trim().toLowerCase() !== link.open.email,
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
const refused = (error: LinkPageError): LinkUse => ({ kind: "refused", error });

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
  const family = await deps.store.familyByEmail(email);
  const parentName = family ? null : parentNameOf(name);
  // Checked before any Auth user is made: a click without the name changes nothing.
  if (!family && !parentName) return refused("name_required");

  let user: LinkAuthUser | null;
  let found = false;
  if (family) {
    user = await deps.auth.userById(family.parentId);
  } else {
    const created = await deps.auth.createConfirmedUser(email);
    found = created === "exists";
    user = created === "exists" ? await deps.auth.findUser(email) : created;
  }
  if (!user) return refused("failed");

  const claim = (deps.newClaimId ?? randomUUID)();
  const held = await deps.auth.takeFinish(user.id, claim);
  if (held === "busy") return refused("busy");
  if (held === "failed") {
    await deps.auth.releaseFinish(user.id, claim);
    return refused("failed");
  }
  let result: ClaimByLinkResult;
  try {
    // Finish rule 2: an Auth user with no parent row (a half signup), whom someone else may have given a password, gets
    // one nobody knows before a family is made. An existing parent found by the Auth address (its parent row holds an
    // older address) is a family, not a half signup: its password stays. Checked under the finish claim.
    if (found && held === "claimed" && !(await deps.store.parentExists(user.id)) && !(await deps.auth.lockHalfSignup(user.id))) return refused("failed");
    result = await deps.store.claimByLink({
      linkTokenHash: hash, userId: user.id, userEmail: user.email, now: new Date(deps.now()).toISOString(), maxChildren: MAX_CHILDREN,
      parentName, familyCap: LINK_FAMILY_CAP,
    });
  } finally {
    if (held === "claimed") await deps.auth.releaseFinish(user.id, claim);
  }
  if (result.status !== "claimed" && result.status !== "already_claimed_by_self") return refused(REFUSAL_PAGE[result.status]);
  const signed = await deps.auth.signedIn();
  if (signed?.id !== user.id && !(await startSessionAs(deps.auth, user, signed !== null))) return refused("signin_failed");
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
 * click answers the reason (the page shows it in place, the token stays in its fragment); a claim answers the report's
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
