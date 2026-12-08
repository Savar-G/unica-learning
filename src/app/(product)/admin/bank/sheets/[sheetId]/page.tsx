import Link from "next/link";
import { requireAdmin } from "@/lib/admin-store";
import { pageMetadata } from "@/lib/metadata";
import { loadSheetReview } from "@/lib/workbook-v2-review/load";
import { sheetReviewDeps } from "@/lib/workbook-v2-review/server";
import { levelTitle, sheetListPath } from "@/lib/workbook-v2-review/view";
import { AdminFrame } from "@/components/admin-frame";
import { SheetReferencePanel } from "@/components/admin-sheet-reference";
import { SheetReview, StateChip } from "@/components/admin-sheet-review";
import { notFound } from "next/navigation";

export const metadata = pageMetadata({ path: "/admin/bank/sheets", title: "Admin: sheet review", description: "Admin area.", index: false });
export const maxDuration = 60;

// Workbooks > Sheet review (UNI-268, PS 12.1 and 12.2): one sheet of the bank's working copy. Both pages of 3 seeds are
// drawn by the book renderer and cached by input hash (src/lib/workbook-v2-review/); the reviewer comments, resolves
// comments, and approves, asks for changes on or rejects the exact revision shown. The bank tables are service-role
// only, so they are read with the secret key after the admin check.
export default async function SheetReviewPage({ params }: PageProps<"/admin/bank/sheets/[sheetId]">) {
  const admin = await requireAdmin();
  const { sheetId } = await params;
  const deps = sheetReviewDeps();
  const loaded = deps ? await loadSheetReview(deps, sheetId) : null;
  if (loaded?.status === "not-found") notFound();
  const header = loaded?.status === "ok" ? loaded.view.header : null;
  const title = header ? `${levelTitle(header.levelName)}, topic ${header.topicCode}, ${header.retired ? `retired sheet ${header.sheetId}` : `sheet ${header.number}`}` : "Sheet review";
  const lead = header
    ? <>{header.topicTitle}. Pages {header.firstPage} and {header.firstPage + 1}, revision {header.revision}. <Link href={sheetListPath(header.levelId)}>All sheets of the level</Link></>
    : undefined;
  return (
    <AdminFrame email={admin.email} title={title} lead={lead} wide actions={loaded?.status === "ok" ? <StateChip state={loaded.view.state} /> : undefined}>
      {loaded?.status === "ok"
        ? <><SheetReview view={loaded.view} seeds={loaded.seeds} drawn={loaded.drawn} /><SheetReferencePanel panel={loaded.reference} /></>
        : <p className="adm-empty" role="status">The bank could not be loaded right now. Reload the page in a minute.</p>}
    </AdminFrame>
  );
}
