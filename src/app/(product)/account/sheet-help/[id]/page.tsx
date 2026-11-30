import { notFound, redirect } from "next/navigation";
import { SupportPage } from "@/components/support-page";
import { pageMetadata } from "@/lib/metadata";
import { SHEET_HELP_COPY, sheetHelpPath } from "@/lib/sheet-help-copy";
import { sheetHelpCall } from "@/lib/sheet-help-server";
import { parentId, sessionClient } from "@/lib/supabase-auth";
import { isUuid } from "@/lib/workbook-content";

export const metadata = pageMetadata({ path: "/account/sheet-help", title: "Help with Maya", description: "Open workbook help with Maya.", index: false });

export default async function SheetHelpPage({ params }: PageProps<"/account/sheet-help/[id]">) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const parent = await parentId(await sessionClient());
  if (!parent) redirect(`/sign-in?next=${encodeURIComponent(sheetHelpPath(id))}`);
  const notice = await sheetHelpCall(parent, id);
  if (!notice) notFound();
  return (
    <SupportPage label="" title={SHEET_HELP_COPY.title(notice.skill)}>
      <p className="lead">{SHEET_HELP_COPY.body(notice.child.first_name, notice.skill)}</p>
      <form method="post" action="/api/desk/open">
        <input type="hidden" name="child" value={notice.child_id} />
        <input type="hidden" name="sheetHelp" value={notice.id} />
        <button type="submit" className="btn">{SHEET_HELP_COPY.action}</button>
      </form>
    </SupportPage>
  );
}
