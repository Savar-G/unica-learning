import { notFound, redirect } from "next/navigation";
import { SignupPause } from "@/components/signup-pause";
import { SIGNUP_PAUSE_PATH } from "@/lib/signup-pause-path";
import { pageMetadata } from "@/lib/metadata";
import { signupPauseAt, signupPauseCutoff } from "@/lib/signup-pause-server";
import { savedSignupPromoCode } from "@/lib/signup-promo";
import { parentId, sessionClient } from "@/lib/supabase-auth";
import "./signup-pause.css";

export const metadata = pageMetadata({ path: SIGNUP_PAUSE_PATH, title: "You’re on the waitlist", description: "", index: false });

export default async function SignupThanksPage() {
  const db = await sessionClient();
  const parent = await parentId(db);
  if (!parent) redirect(`/sign-in?next=${encodeURIComponent(SIGNUP_PAUSE_PATH)}`);
  const cutoff = signupPauseCutoff();
  if (cutoff === null) redirect("/account");
  if (!Number.isFinite(cutoff)) notFound();

  const { data, error } = await db.from("parents").select("created_at,source").eq("id", parent).maybeSingle();
  if (error) notFound();
  if (!data) redirect("/account");
  const pause = signupPauseAt(cutoff, data.created_at);
  if (pause === "unavailable") notFound();
  if (pause === "open") redirect("/account");
  return <SignupPause discountSaved={savedSignupPromoCode(data.source) !== null} />;
}
