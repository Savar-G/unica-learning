import { notFound, redirect } from "next/navigation";
import { SignupPause } from "@/components/signup-pause";
import { SIGNUP_PAUSE_PATH } from "@/lib/signup-pause-path";
import { pageMetadata } from "@/lib/metadata";
import { signupPauseState } from "@/lib/signup-pause-server";
import { parentId, sessionClient } from "@/lib/supabase-auth";
import "./signup-pause.css";

export const metadata = pageMetadata({ path: SIGNUP_PAUSE_PATH, title: "Thanks for signing up", description: "", index: false });

export default async function SignupThanksPage() {
  const db = await sessionClient();
  const parent = await parentId(db);
  if (!parent) redirect(`/sign-in?next=${encodeURIComponent(SIGNUP_PAUSE_PATH)}`);
  const pause = await signupPauseState(parent, { db, requireFamily: false });
  if (pause === "unavailable") notFound();
  if (pause === "open") redirect("/account");
  return <SignupPause />;
}
