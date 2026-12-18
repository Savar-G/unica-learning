import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { notFound, redirect } from "next/navigation";
import type { Database } from "@/lib/database";
import { parentDashboard } from "@/lib/parent-dashboard-server";
import { parentSchedule } from "@/lib/parent-schedule-server";
import { readWorkbooks, type ShippedBookView, type WorkbooksView } from "@/lib/parent-view";
import { parentViewReader } from "@/lib/parent-view-server";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { bookDays, mainBook, withHomeCount, type BookDays } from "@/lib/workbook-days";
import { readScanHistory } from "@/lib/scan-history";
import { scanHistoryStore } from "@/lib/scan-history-reader";
import { scanChildAccess } from "@/lib/scan-pages-access";
import { markingAccess } from "@/lib/scan-marking-server";

export async function workbooksPage(session: SupabaseClient<Database>, parent: string, admin: SupabaseClient<Database> | null, childId: string,
  { dashboard, now = Date.now() }: { dashboard: boolean; now?: number }): Promise<{ view: WorkbooksView; historyAvailable: boolean } | null> {
  if (!dashboard) return null;
  const view = await readWorkbooks(parentViewReader(session, parent, admin), childId, now);
  if (!view) return null;
  const historyAvailable = Boolean(admin && await scanChildAccess(parent, childId, admin) && await markingAccess(admin, parent, process.env, { child: view.child.id }));
  return { view, historyAvailable };
}

export const workbooksHistoryShown = (page: Awaited<ReturnType<typeof workbooksPage>>) => Boolean(page?.historyAvailable && page.view.books.length > 0);

export async function loadWorkbooksPage(childId: string) {
  const session = await sessionClient(), parent = await parentId(session);
  if (!parent) redirect("/sign-in");
  const page = await workbooksPage(session, parent, adminClient(), childId, { dashboard: Boolean(await parentDashboard()) });
  if (!page) notFound();
  return { ...page, parent };
}

export async function workbookDaysFor(parent: string, view: WorkbooksView, book: ShippedBookView): Promise<BookDays | null> {
  const schedule = await parentSchedule(parent, view.child.id, book.id);
  if (schedule.kind !== "ready") return null;
  const isMain = mainBook(view.books)?.id === book.id;
  const days = bookDays(schedule, isMain && book.deliveredOn ? { start: book.deliveredOn, today: view.today, ended: view.child.readOnly } : null);
  return view.homeScan?.bookId === book.id && !days.scansUnknown ? withHomeCount(days, view.homeScan) : days;
}

export async function bookChecking(parent: string, childId: string, bookId: string, days: BookDays | null, historyAvailable: boolean): Promise<number> {
  const admin = days && historyAvailable ? adminClient() : null;
  if (!admin) return 0;
  try {
    const result = await readScanHistory(scanHistoryStore(admin, { parent }), { child: childId, workbook: bookId, status: "review", scannedOnly: true }, Date.now(), 100);
    return result ? result.pages.length : 0;
  } catch { return 0; }
}

export const openDayOf = (day: string | string[] | undefined): number | null => {
  const n = typeof day === "string" && /^[0-9]{1,2}$/.test(day) ? Number(day) : null;
  return n !== null && n >= 1 && n <= 10 ? n : null;
};
