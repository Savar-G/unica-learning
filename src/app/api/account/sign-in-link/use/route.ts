import { NextResponse } from "next/server";
import { SIGNUP_PAUSE_PATH } from "@/lib/signup-pause-path";
import { signupPauseState } from "@/lib/signup-pause-server";
import { hashToken, startPath } from "@/lib/sign-in-link";
import { adminClient, sessionClient } from "@/lib/supabase-auth";

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return new Response(null, { status: 403 });
  const token = (await request.formData().catch(() => null))?.get("t");
  const back = (error: boolean) =>
    NextResponse.redirect(new URL(`/sign-in/link?t=${encodeURIComponent(String(token ?? ""))}${error ? "&error=1" : ""}`, request.url), 303);

  const hash = hashToken(token);
  const admin = adminClient();
  if (!hash || !admin) return back(!!hash);

  const now = new Date().toISOString();
  const { data: link } = await admin.from("sign_in_links")
    .update({ used_at: now })
    .eq("token_hash", hash).is("used_at", null).gt("expires_at", now)
    .select("parent_id, child_id").maybeSingle();
  if (!link) return back(false);

  const { data: user } = await admin.auth.admin.getUserById(link.parent_id);
  const email = user.user?.email;
  const generated = email ? await admin.auth.admin.generateLink({ type: "magiclink", email }) : null;
  const tokenHash = generated?.data.properties?.hashed_token;
  const { error } = tokenHash ? await (await sessionClient()).auth.verifyOtp({ type: "email", token_hash: tokenHash }) : { error: generated?.error ?? new Error("no email") };
  if (error) {
    console.error("[account] link sign-in failed", link.parent_id, error.message);
    return back(true);
  }
  const pause = await signupPauseState(link.parent_id, { db: admin });
  const destination = pause === "paused" ? SIGNUP_PAUSE_PATH : `${startPath(link.child_id)}?via=link`;
  return NextResponse.redirect(new URL(destination, request.url), 303);
}
