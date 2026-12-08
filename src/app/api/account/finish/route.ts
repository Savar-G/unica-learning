import { activeSignupPromoCode, SIGNUP_PROMO_SOURCE_KEY } from "@/lib/signup-promo";
import { normalizePhone } from "@/lib/phone-number";
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { isAuthSessionMissingError, type AuthError } from "@supabase/supabase-js";
import { cleanChild, cleanDetails, fail, validPassword, type AccountResult, type FinishPayload } from "@/lib/account";
import { claimFamilyFinish, createFamily, isPhone, linkOrigin, releaseFamilyFinish, sendSignInLink, sendWelcome } from "@/lib/account-server";
import { checkFamilyFinishSession, clearUnprovedPassword, hasFamilyFinishProof } from "@/lib/account-finish-server";
import { signupPauseAt, signupPauseCutoff, signupPauseState } from "@/lib/signup-pause-server";
import { adminClient, sessionClient } from "@/lib/supabase-auth";

// The one step that writes a family: the parent row and the first child (#63, #82). The id and the email come from the
// session, never from the request body.
//
// Supabase keeps the first password of an unconfirmed address, so someone else may have set a password for this email
// before its owner proved it. Three rules keep that password away from a family, and a fourth keeps two tabs apart:
// 1. Only a session that proved the email may make a family (the email code, a sign-in or reset link, or Google). A
//    password sign-in alone writes nothing.
// 2. Before any step that can fail, the password becomes one that nobody knows, and every other session ends. The
//    password from the signup form (or from /account/finish) is set after that.
// 3. An existing family changes nothing: no new child, no new password.
// 4. One finish at a time for a user (claim_family_finish, docs/state-machines.md item 12). Two tabs that finish at once
//    would otherwise both change the password, and the one that lost create_family's race would answer "existing"
//    after its change. The claim comes before the first password change and goes when the route ends. A second tab
//    waits for it: when the first made the family, it changes nothing; when the first failed, it goes on (and usually
//    answers signed_out, since the first tab's random password ended its session). A claim lives 5 minutes, longer
//    than this route can run (maxDuration below), so a claim is never taken from a route that is still running.
//
// Both password changes go through the parent's own session (PUT /auth/v1/user). Supabase Auth then ends every other
// session of the user in the same transaction and keeps the parent's. An admin password change (updateUserById) ends
// every session, the parent's too: the parent is signed out with a password nobody knows (2026-10-12, every first
// signup failed). Checked on the hosted project; see docs/assessment-signup.md.

/** At most 300 s (Vercel's limit): the finish claim lives 5 minutes, so it always outlives the route. */
export const maxDuration = 300;

/**
 * The answer when Auth refuses a password change. A session that ended, or one that "Secure password change" calls too
 * old (more than 24 hours, if that setting is ever turned on), needs a new sign-in. "Require current password" blocks
 * every finish, so it gets its own answer (#121). Only the parent's own password can be weak.
 */
function passwordFailed(logLabel: "password reset" | "password save", error: AuthError, chosenPassword: boolean) {
  if (chosenPassword && error.code === "weak_password") return fail("weak_password", 400);
  console.error(`[account] ${logLabel} failed`, error.code, error.message);
  if (error.code === "current_password_required") return fail("password_change_blocked", 503);
  if (isAuthSessionMissingError(error) || error.code === "reauthentication_needed") return fail("signed_out", 401);
  return fail("store_failed", 502);
}

export async function POST(request: Request) {
  const session = await sessionClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user?.email) return fail("signed_out", 401);
  if (!user.email_confirmed_at) return fail("unconfirmed", 403);
  const jwt = (await session.auth.getSession()).data.session?.access_token;
  if (!jwt) return fail("signed_out", 401);

  const cutoff = signupPauseCutoff();
  if (cutoff !== null && !Number.isFinite(cutoff)) return fail("store_failed", 503);

  const admin = adminClient();
  if (!admin) return fail("store_failed", 503);
  const { data: existing, error: readError } = await admin.from("parents").select("id").eq("id", user.id).maybeSingle();
  if (readError) {
    console.error("[account] parent read failed", readError.message);
    return fail("store_failed", 502);
  }
  if (existing) return existingReply(admin, user.id, cutoff);

  if (!hasFamilyFinishProof(jwt)) return fail("unproved", 403);

  const claim = randomUUID();
  const held = await claimFamilyFinish(admin, user.id, claim);
  if (held === "exists") return existingReply(admin, user.id, cutoff);
  if (held !== "claimed") {
    // A lost answer may hide a claim that was taken: let it go, or the parent's retries wait 5 minutes.
    if (held === "failed") await releaseFamilyFinish(admin, user.id, claim);
    return fail("store_failed", 502);
  }
  try {
    return await finishClaimed(request, session, admin, { id: user.id, email: user.email }, cutoff);
  } finally {
    await releaseFamilyFinish(admin, user.id, claim);
  }
}

async function existingReply(admin: NonNullable<ReturnType<typeof adminClient>>, parent: string, cutoff: number | null) {
  const pause = await signupPauseState(parent, { db: admin, cutoff });
  if (pause === "unavailable") return fail("store_failed", 503);
  return Response.json({ ok: true, existing: true, ...(pause === "paused" && { paused: true }) } satisfies AccountResult);
}

/** The finish under the claim: rules 2 and 3 above, then the family. */
async function finishClaimed(
  request: Request,
  session: Awaited<ReturnType<typeof sessionClient>>,
  admin: NonNullable<ReturnType<typeof adminClient>>,
  user: { id: string; email: string },
  cutoff: number | null,
): Promise<Response> {
  const { error: resetError } = await clearUnprovedPassword(session);
  if (resetError) return passwordFailed("password reset", resetError, false);

  let body: Partial<FinishPayload>;
  try {
    body = await request.json();
  } catch {
    return fail("bad_json", 400);
  }
  const details = cleanDetails(body);
  const child = cleanChild(body.child);
  const telephone = normalizePhone(body.phone);
  if (!details || !child || !telephone || (body.password !== undefined && !validPassword(body.password))) return fail("invalid", 400);

  if (body.password !== undefined) {
    const { error } = await session.auth.updateUser({ password: body.password });
    if (error) return passwordFailed("password save", error, true);
  }

  // An already-running Auth password change can end our session after our own changes. Check again before the
  // service-key write. This narrows the race; Auth and create_family still do not share a transaction (#121).
  const checked = await checkFamilyFinishSession(session, user.id);
  if (checked !== "verified") return fail(checked, checked === "signed_out" ? 401 : 502);

  const promoCode = activeSignupPromoCode(body.promoCode);
  const source = promoCode ? { ...details.source, [SIGNUP_PROMO_SOURCE_KEY]: promoCode } : details.source;
  const family = await createFamily(admin, user.id, { ...details, source, phone: telephone, email: user.email.toLowerCase() }, child);
  if (family.status === "exists") return existingReply(admin, user.id, cutoff);
  if (family.status === "busy") return fail("busy", 429);
  if (family.status === "unavailable") return fail("unavailable", 409);
  if (family.status !== "created") return fail("store_failed", 502);

  // Use the timestamp returned with the committed family so a second read cannot lose the new-signup result.
  const pause = signupPauseAt(cutoff, family.createdAt);
  if (pause !== "open") return Response.json({ ok: true, paused: true } satisfies AccountResult);

  const phone = isPhone(request.headers);
  const linkSent = phone && (await sendSignInLink(admin, user.id, family.child, linkOrigin(request), { welcome: true })) === "sent";
  // The founders' welcome (D-225), after the answer so the signup does not wait for it. On a phone the link email above
  // is the welcome, so the parent gets one email.
  if (!phone) {
    const welcome = { name: details.name, email: user.email, childName: child.firstName, childId: family.child, origin: linkOrigin(request), parentId: user.id };
    after(() => sendWelcome(welcome));
  }
  return Response.json({ ok: true, linkSent } satisfies AccountResult);
}
