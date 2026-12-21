import { sheetHelpPath } from "@/lib/sheet-help-copy";
import { isUuid } from "@/lib/workbook-content";
import { redirect } from "next/navigation";
import { pageMetadata } from "@/lib/metadata";
import { parentId, sessionClient } from "@/lib/supabase-auth";
import { serverPins } from "@/lib/parent-pin-server";
import { PinForm } from "@/components/account";
import { AccountFrame } from "@/components/account-frame";
import { ParentCard } from "@/components/parent-ui";
import { ACCOUNT_PATH } from "@/lib/parent-shell";

export const metadata = pageMetadata({
  path: "/account/pin",
  title: "Your PIN",
  description: "Set or change the PIN that lets your child leave their desk.",
  index: false,
});

const SETTINGS = { label: "Settings", href: ACCOUNT_PATH };

export default async function Pin({ searchParams }: PageProps<"/account/pin">) {
  const id = await parentId(await sessionClient());
  if (!id) redirect("/sign-in");
  let isSet: boolean | null = null;
  try {
    isSet = (await serverPins()?.isSet(id)) ?? null;
  } catch (error) {
    console.error("[pin] load failed", error instanceof Error ? error.message : error);
  }
  if (isSet === null) {
    return (
      <AccountFrame title="Your PIN" parent={SETTINGS} className="acct-pg acct-sub">
        <ParentCard><p role="alert">We cannot load your PIN settings right now. Try again in a moment.</p></ParentCard>
      </AccountFrame>
    );
  }
  const { desk, sheetHelp } = await searchParams;
  return (
    <AccountFrame title={isSet ? "Change your PIN" : "Set your PIN"} parent={SETTINGS} className="acct-pg acct-sub">
      {desk === "1" && !isSet && <p role="status" className="acct-alert">Set your PIN first. Then you can open the desk.</p>}
      <ParentCard>
        <p className="acct-lead">The PIN is 4 digits. Your child needs it to leave their desk. We keep it as a scrambled code, never as the digits.</p>
        <PinForm isSet={isSet} next={isUuid(sheetHelp) ? sheetHelpPath(sheetHelp) : undefined} />
      </ParentCard>
    </AccountFrame>
  );
}
