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

// External (Supabase Auth): retains the first password set on an unconfirmed email, and auth.admin.updateUserById revokes the caller's own session whereas PUT /auth/v1/user revokes only other sessions.

// External (Vercel): route maxDuration is capped at 300 s, so the 5-minute finish lease always outlives any handler.
export const maxDuration = 300;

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

  // External (Supabase Auth / PostgreSQL): updateUser and the create_family RPC do not share a transaction, so a concurrent password change can invalidate the session between them.
  const checked = await checkFamilyFinishSession(session, user.id);
  if (checked !== "verified") return fail(checked, checked === "signed_out" ? 401 : 502);

  const promoCode = activeSignupPromoCode(body.promoCode);
  const source = promoCode ? { ...details.source, [SIGNUP_PROMO_SOURCE_KEY]: promoCode } : details.source;
  const family = await createFamily(admin, user.id, { ...details, source, phone: telephone, email: user.email.toLowerCase() }, child);
  if (family.status === "exists") return existingReply(admin, user.id, cutoff);
  if (family.status === "busy") return fail("busy", 429);
  if (family.status === "unavailable") return fail("unavailable", 409);
  if (family.status !== "created") return fail("store_failed", 502);

  const pause = signupPauseAt(cutoff, family.createdAt);
  if (pause !== "open") return Response.json({ ok: true, paused: true } satisfies AccountResult);

  const phone = isPhone(request.headers);
  const linkSent = phone && (await sendSignInLink(admin, user.id, family.child, linkOrigin(request), { welcome: true })) === "sent";
  if (!phone) {
    const welcome = { name: details.name, email: user.email, childName: child.firstName, childId: family.child, origin: linkOrigin(request), parentId: user.id };
    after(() => sendWelcome(welcome));
  }
  return Response.json({ ok: true, linkSent } satisfies AccountResult);
}
