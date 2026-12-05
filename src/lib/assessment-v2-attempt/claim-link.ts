// The emailed save link of the placement report (UNI-345, docs/assessment-v2-claim.md "The link"). Opening /start/save
// changes nothing (claimLinkPage only reads); only the page's same-origin button post claims (redeemClaimLink). The click
// checks the link first, so a dead link creates no Auth user; then it finds or makes the Auth user of the row's email
// (made with the email confirmed and no password), takes the one finish of that user (claim_family_finish), gives a half
// signup's Auth user a password nobody knows, and calls assessment_v2_claim_by_link, which makes the parent row and the
// child or refuses with nothing written. Only after a claim does it sign this device in. Auth and the database sit behind
// seams, so every rule is tested in memory.
import { randomUUID } from "node:crypto";
import { MAX_CHILDREN } from "@/lib/account";
import { hashToken } from "@/lib/sign-in-link";
import type { ClaimV2Store } from "./claim-store";
import { hasNul } from "./http";
import type { ClaimByLinkRefusal, ClaimByLinkResult, ReportClaimStore } from "./report-claim-store";
import { reportReadyPath } from "./test-client";

/** create_family's cap: new families in 10 minutes. */
export const LINK_FAMILY_CAP = 20;
export const PARENT_NAME_MIN = 2;
export const PARENT_NAME_MAX = 120;

export interface LinkAuthUser { id: string; email: string }
export type FinishHold = "claimed" | "exists" | "busy" | "failed";

export interface LinkAuth {
  /** The verified signed-in user of this device, or null. */
  signedIn(): Promise<LinkAuthUser | null>;
  /** Makes the Auth user of this email with the email confirmed and no password; "exists" when one already has it. */
  createConfirmedUser(email: string): Promise<LinkAuthUser | "exists" | null>;
  /** The Auth user that has this email, or null. */
  findUser(email: string): Promise<LinkAuthUser | null>;
  userById(id: string): Promise<LinkAuthUser | null>;
  /** A half signup (an Auth user with no family): a password nobody knows (it ends the user's sessions) and the email confirmed. */
  lockHalfSignup(id: string): Promise<boolean>;
  takeFinish(id: string, claim: string): Promise<FinishHold>;
  releaseFinish(id: string, claim: string): Promise<void>;
  /** Signs this device in as `email` (a magic link made and verified at once), after signing another account out. */
  startSession(email: string, signOutFirst: boolean): Promise<boolean>;
}

export interface ClaimLinkDeps {
  store: ReportClaimStore;
  claimStore: Pick<ClaimV2Store, "readAttempt">;
  auth: LinkAuth;
  now: () => number;
  newClaimId?: () => string;
}

/** Why the page shows what it shows after a refused click. */
export type LinkPageError =
  | "unknown" | "used" | "link_expired" | "name_required" | "busy" | "unavailable" | "too_many_children" | "email_mismatch"
  | "failed" | "signin_failed";
export const LINK_PAGE_ERRORS: readonly LinkPageError[] = [
  "unknown", "used", "link_expired", "name_required", "busy", "unavailable", "too_many_children", "email_mismatch", "failed", "signin_failed",
];

export type ClaimLinkPage =
  | { kind: "open"; firstName: string; needsName: boolean; otherSignedIn: boolean }
  | { kind: "used"; attemptId: string; ownerHere: boolean }
  | { kind: "link_expired" }
  | { kind: "unknown" };

/** The page's state. It only reads: a mail scanner that opens the link changes nothing. */
export async function claimLinkPage(token: unknown, deps: ClaimLinkDeps): Promise<ClaimLinkPage> {
  const hash = hashToken(token);
  const link = hash ? await deps.store.linkByHash(hash) : null;
  if (!link) return { kind: "unknown" };
  const signed = await deps.auth.signedIn();
  if (!link.open) {
    const attempt = await deps.claimStore.readAttempt(link.attemptId);
    return { kind: "used", attemptId: link.attemptId, ownerHere: !!signed && !!attempt && attempt.parentId === signed.id };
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

/** The parent's name for a new account (parents.name), trimmed, or null when it cannot be one. */
export function parentNameOf(value: unknown): string | null {
  const name = typeof value === "string" ? value.trim() : "";
  return name.length >= PARENT_NAME_MIN && name.length <= PARENT_NAME_MAX && !hasNul(name) ? name : null;
}

/** The one existing child to reuse: exactly one child whose first name matches (trimmed, any case); else none. */
export function matchingChild(children: readonly { id: string; firstName: string }[], firstName: string): string | null {
  const key = firstName.trim().toLocaleLowerCase("en");
  const matches = children.filter((child) => child.firstName.trim().toLocaleLowerCase("en") === key);
  return matches.length === 1 ? matches[0].id : null;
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

/** The button's post: `token` and, for a new account, `name`. */
export async function redeemClaimLink({ token, name }: { token: unknown; name: unknown }, deps: ClaimLinkDeps): Promise<LinkUse> {
  const hash = hashToken(token);
  const link = hash ? await deps.store.linkByHash(hash) : null;
  if (!hash || !link) return refused("unknown");
  if (!link.open) return refused("used");
  if (Date.parse(link.open.linkExpiresAt) <= deps.now()) return refused("link_expired");
  const { email, firstName } = link.open;
  const family = await deps.store.familyByEmail(email);
  const parentName = family ? null : parentNameOf(name);
  // Checked before any Auth user is made: a click without the name changes nothing.
  if (!family && !parentName) return refused("name_required");

  let user: LinkAuthUser | null;
  let halfSignup = false;
  if (family) {
    user = await deps.auth.userById(family.parentId);
  } else {
    const created = await deps.auth.createConfirmedUser(email);
    halfSignup = created === "exists";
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
    // Finish rule 2: an Auth user someone else may have given a password gets one nobody knows before a family is made.
    if (halfSignup && held === "claimed" && !(await deps.auth.lockHalfSignup(user.id))) return refused("failed");
    result = await deps.store.claimByLink({
      linkTokenHash: hash, userId: user.id, userEmail: user.email, now: new Date(deps.now()).toISOString(), maxChildren: MAX_CHILDREN,
      existingChildId: family ? matchingChild(family.children, firstName) : null, parentName, familyCap: LINK_FAMILY_CAP,
    });
  } finally {
    if (held === "claimed") await deps.auth.releaseFinish(user.id, claim);
  }
  if (result.status !== "claimed" && result.status !== "already_claimed_by_self") return refused(REFUSAL_PAGE[result.status]);
  const signed = await deps.auth.signedIn();
  if (signed?.id !== user.id && !(await deps.auth.startSession(user.email, signed !== null))) return refused("signin_failed");
  return { kind: "opened", attemptId: result.attemptId };
}

const redirect = (request: Request, path: string) => new Response(null, { status: 303, headers: { location: new URL(path, request.url).toString(), "cache-control": "no-store" } });

/**
 * The handler behind POST /api/assessment-v2/claim-link/use, with the gate and the deps passed in so it is tested without
 * Next. Only our own page may post (another site could otherwise sign a visitor in to the account of the link's email).
 * A refused click goes back to the page with the reason; a claim opens the report under the banner.
 */
export async function claimLinkUseRoute(request: Request, gate: () => Promise<{ open: boolean }>, deps: () => ClaimLinkDeps | null): Promise<Response> {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return new Response(null, { status: 403 });
  if (!(await gate()).open) return new Response(null, { status: 404 });
  const form = await request.formData().catch(() => null);
  const token = form?.get("t");
  const back = (error: LinkPageError) => redirect(request, `/start/save?t=${encodeURIComponent(String(token ?? ""))}&error=${error}`);
  const d = deps();
  if (!d) return back("failed");
  let used: LinkUse;
  try {
    used = await redeemClaimLink({ token, name: form?.get("name") }, d);
  } catch (error) {
    // Only the message of our own errors: they name a step and a code, never the address or the token.
    console.error("[assessment-v2] save link failed:", error instanceof Error ? error.message : "unknown");
    return back("failed");
  }
  return used.kind === "refused" ? back(used.error) : redirect(request, reportReadyPath(used.attemptId));
}
