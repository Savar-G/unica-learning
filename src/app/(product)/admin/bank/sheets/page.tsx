import Link from "next/link";
import { requireAdmin } from "@/lib/admin-store";
import { pageMetadata } from "@/lib/metadata";
import { sheetReviewDeps } from "@/lib/workbook-v2-review/server";
import { levelTitle, sheetList, sheetListPath, sheetReviewPath, type SheetListEntry } from "@/lib/workbook-v2-review/view";
import type { LevelListing } from "@/lib/workbook-v2-bank/types";
import { Table } from "@/components/admin";
import { AdminFrame } from "@/components/admin-frame";
import { StateChip } from "@/components/admin-sheet-review";
import "@/components/admin-sheet-review.css";

export const metadata = pageMetadata({ path: "/admin/bank/sheets", title: "Admin: sheet review", description: "Admin area.", index: false });

// Workbooks > Sheet review (UNI-268): the sheets of one level of the bank's working copy, in book order, each with the
// decision on its current revision and its open comments. ?level= picks the level (the first that is not retired by
// default). Each row opens the sheet's review page.
export default async function SheetListPage({ searchParams }: PageProps<"/admin/bank/sheets">) {
  const admin = await requireAdmin();
  const asked = (await searchParams).level;
  const deps = sheetReviewDeps();
  let levels: LevelListing[] = [];
  let level: LevelListing | undefined;
  let sheets: SheetListEntry[] | null = null;
  if (deps) {
    try {
      levels = (await deps.bank.readLevels()).filter((l) => l.status !== "retired" || l.id === asked);
      level = levels.find((l) => l.id === asked) ?? levels[0];
      if (level) {
        const [rows, reviews, open] = await Promise.all([deps.bank.readLevel(level.id), deps.bank.readReviews(level.id), deps.comments.openCounts(level.id)]);
        sheets = sheetList(rows, reviews, open);
      } else sheets = [];
    } catch (e) {
      console.error("[sheet review] list failed", e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <AdminFrame email={admin.email} title="Sheet review" lead="Open a sheet to see both pages with 3 seeds, comment on it, and approve, ask for changes on or reject its revision.">
      {sheets === null ? <p className="adm-empty" role="status">The bank could not be loaded right now. Reload the page in a minute.</p> : (
        <>
          {levels.length > 1 ? (
            <nav className="sr-list-tabs" aria-label="Levels">
              {levels.map((l) => <Link key={l.id} href={sheetListPath(l.id)} className={`adm-btn${l.id === level?.id ? "" : " is-quiet"}`} aria-current={l.id === level?.id ? "page" : undefined}>{levelTitle(l.display_name)}</Link>)}
            </nav>
          ) : null}
          <Table label="Sheets" head={["Topic", "Sheet", "Pages", "Revision", "Decision", "Open comments"]} empty="This level has no sheets yet.">
            {sheets.map((s) => (
              <tr key={s.sheetId}>
                <td>{s.topicCode} {s.topicTitle}</td>
                <td><Link href={sheetReviewPath(s.sheetId)}>Sheet {s.number}</Link></td>
                <td>{s.firstPage} and {s.firstPage + 1}</td>
                <td>{s.revision}</td>
                <td><StateChip state={s.state} /></td>
                <td>{s.openComments}</td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </AdminFrame>
  );
}
