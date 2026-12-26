import { redirect } from "next/navigation";
import { pageMetadata } from "@/lib/metadata";
import { parentId, sessionClient } from "@/lib/supabase-auth";
import { NewPassword } from "@/components/account-password";
import { AccountFrame } from "@/components/account-frame";
import { ParentCard } from "@/components/parent-ui";
import { ACCOUNT_PATH } from "@/lib/parent-shell";

export const metadata = pageMetadata({
  path: "/account/password",
  title: "Choose a password",
  description: "Add a password to your account, or change it.",
  index: false,
});

export default async function ChoosePassword() {
  if (!(await parentId(await sessionClient()))) redirect("/sign-in/reset?expired=1");
  return (
    <AccountFrame title="Choose a password" parent={{ label: "Settings", href: ACCOUNT_PATH }} className="acct-pg acct-sub">
      <ParentCard><NewPassword /></ParentCard>
    </AccountFrame>
  );
}
