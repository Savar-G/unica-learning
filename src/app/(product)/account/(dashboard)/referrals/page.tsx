import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { ReferralCard } from "@/components/referral-card";
import { AccountFrame } from "@/components/account-frame";
import { parentId, sessionClient } from "@/lib/supabase-auth";
import { DESK_COOKIE, deskAccess } from "@/lib/desk";
import { pageMetadata } from "@/lib/metadata";
import { PLAN_PATH } from "@/lib/parent-shell";
export const metadata = pageMetadata({ path: "/account/referrals", title: "Family referrals", description: "Your referral code and rewards.", index: false });
export default async function ReferralsPage() {
  const parent = await parentId(await sessionClient());
  if (!parent) redirect("/sign-in?next=/account/referrals");
  if (deskAccess((await cookies()).get(DESK_COOKIE)?.value, parent).state === "open") redirect("/tutor");
  return <AccountFrame title="Family referrals" parent={{ label: "Plan and billing", href: PLAN_PATH }} className="acct-pg acct-sub"><ReferralCard look="parent" /></AccountFrame>;
}
