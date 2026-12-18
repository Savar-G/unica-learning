import { PaceChoiceCard } from "@/components/pace-choice-card";
import { WorkbookBookList } from "@/components/workbook-book-list";
import { ParentWorkbooks } from "@/components/parent-workbooks";
import { pageMetadata } from "@/lib/metadata";
import { paceChoiceOpen } from "@/lib/child-pace";
import { readPaceChoice } from "@/lib/child-pace-server";
import { adminClient } from "@/lib/supabase-auth";
import { mainBook } from "@/lib/workbook-days";
import { bookChecking, loadWorkbooksPage, openDayOf, workbookDaysFor } from "@/lib/workbooks-page-server";

export const metadata = pageMetadata({ path: "/account/workbooks", title: "Workbooks", description: "Your child's workbooks.", index: false });

export default async function Workbooks({ params, searchParams }: PageProps<"/account/workbooks/[child]">) {
  const { view, parent, historyAvailable } = await loadWorkbooksPage((await params).child);
  const main = mainBook(view.books);
  const days = main ? await workbookDaysFor(parent, view, main) : null;
  const openDay = openDayOf((await searchParams).day);
  const checking = main ? await bookChecking(parent, view.child.id, main.id, days, historyAvailable) : 0;
  const admin = paceChoiceOpen() ? adminClient() : null;
  const paceState = admin && main ? await readPaceChoice(admin, parent, view.child.id) : null;
  return <ParentWorkbooks view={view} days={days} scanOpen={view.child.tabs.includes("scan_pages")}
    pace={paceState && <PaceChoiceCard key={`${view.child.id}-${paceState.book}`} childId={view.child.id} name={view.child.firstName} state={paceState} />}
    list={main && <WorkbookBookList parent={parent} child={view.child.id} book={main.id} days={days} open={historyAvailable} openDay={openDay} checking={checking} />} />;
}
