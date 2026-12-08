import { walkthroughUrl } from "@/lib/getting-started";
import { notFound } from "next/navigation";
import { getWorkbook, requireAdmin } from "@/lib/admin-store";
import { v2FamilyState } from "@/lib/admin-v2-family";
import { testIdsFor } from "@/lib/admin-test-families-server";
import { AdminWorkbook } from "@/components/admin-workbook";
import { savedWorkbookInstructions, savedWorkbookWhy } from "./saved-why";
import { InstructionsUsed } from "./instructions-used";
import { WhyThisBook } from "./why-this-book";
import { getWorkbookEmailPanel } from "@/lib/admin-workbook-emails";
import { WorkbookEmails } from "@/components/workbook-emails";
import { loadWorkbookGenerator } from "@/components/admin-generator";

// One workbook as data (#299): its pages, page images, measured question boxes and question packages, read through the
// workbook store with the admin's session. Each child's workbooks are listed on the admin child page.
export default async function AdminWorkbookPage({ params }: PageProps<"/admin/workbooks/[id]">) {
  const admin = await requireAdmin();
  const detail = await getWorkbook(admin, (await params).id);
  if (!detail) notFound();
  const printed = detail.workbook.status === "printed" || detail.workbook.status === "shipped";
  const [why, instructions, panel, generator, v2] = await Promise.all([
    savedWorkbookWhy(admin, detail.runId),
    savedWorkbookInstructions(admin, detail.runId),
    printed ? getWorkbookEmailPanel(admin, detail.workbook) : Promise.resolve(null),
    loadWorkbookGenerator(admin, detail.workbook.id),
    // UNI-408: the family gets v2 workbooks (on the v2 list, or a test family, from the per-request test ids): the v2 tag
    // beside the title, and whether a v2 draft can be approved.
    v2FamilyState(admin, detail.workbook.parentId, testIdsFor(admin).then((ids) => ids.includes(detail.workbook.parentId))),
  ]);
  const emails = printed ? panel
    ? <WorkbookEmails walkthrough={walkthroughUrl()} key={`${panel.cardId}:${detail.workbook.number}`} {...panel} workbookNumber={detail.workbook.number} allowReady={detail.workbook.status === "printed"} />
    : <p className="adm-note">Workbook emails are unavailable because this child has no confirmed saved card.</p>
    : <p className="adm-note">Print this workbook before sending its ready or delivery email.</p>;
  return <AdminWorkbook email={admin.email} detail={detail} why={<><InstructionsUsed trace={instructions} /><WhyThisBook why={why} /></>} emails={emails} generator={generator} v2Family={v2.v2} />;
}
