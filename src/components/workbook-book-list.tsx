import { ScanHistory } from "@/components/scan-history";
import { WorkbookDays } from "@/components/workbook-days";
import type { BookDays } from "@/lib/workbook-days";

export function WorkbookBookList({ parent, child, book, days, open, openDay, checking }: {
  parent: string; child: string; book: string; days: BookDays | null; open: boolean; openDay: number | null; checking: number;
}) {
  if (days) return <WorkbookDays parent={parent} child={child} book={book} weeks={days.weeks} openDay={openDay} open={open} checking={checking} />;
  return open ? <div id="page-history"><ScanHistory parent={parent} child={child} books={[book]} /></div> : null;
}
