import type { ScheduleView } from "@/lib/parent-schedule";
import type { HistoryPage } from "@/lib/scan-history";
import { WORKBOOK_DAYS, bookOver, bookToday, dayNumber, workbookDay } from "@/lib/parent-week";

export type ReadySchedule = Extract<ScheduleView, { kind: "ready" }>;

export type DayStatus = "scanned" | "to_scan" | "next" | null;

export interface DayRow {
  day: number;
  topic: string;
  pages: [number, number];
  requiredPages: number[];
  status: DayStatus;
  today: boolean;
  missing: number[];
}

export interface BookDays {
  bookId: string;
  number: number;
  rows: DayRow[];
  weeks: [DayRow[], DayRow[]];
  day: number;
  topic: string;
  scanned: number;
  total: number;
  percent: number;
  allScanned: boolean;
  gap: { day: number; pages: number[] } | null;
  scansUnknown: boolean;
  minutes: { min: number; max: number };
}

export const planDayTopic = (rows: readonly { day: number; topic: string }[] | null | undefined, day: number): string | null =>
  rows?.find(r => r.day === day)?.topic || null;

export interface BookCalendar { start: string | null; today: string; ended: boolean }

export function pageList(numbers: readonly number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(j > i ? `${sorted[i]}–${sorted[j]}` : String(sorted[i]));
    i = j + 1;
  }
  return parts.join(", ");
}

export function bookDays(schedule: ReadySchedule, calendar: BookCalendar | null): BookDays {
  const start = calendar?.start ?? null;
  const ended = calendar?.ended ?? false;
  const scansUnknown = schedule.scansUnknown;
  const reached = start === null || ended ? null : workbookDay(start, calendar!.today);
  const ring = start === null || !calendar ? null : bookToday(start, calendar.today, { ended })?.day ?? null;
  const rows = schedule.rows.map((r): DayRow => {
    const known = !scansUnknown && r.scan.kind === "known" ? r.scan : null;
    const scanned = known !== null && known.missing.length === 0;
    const started = !scansUnknown && (known !== null || (reached !== null && r.day <= reached));
    const left = started && !scanned;
    const status: DayStatus = scanned ? "scanned" : left ? "to_scan" : null;
    return { day: r.day, topic: r.topic, pages: r.pages, requiredPages: r.requiredPages, status, today: ring === r.day, missing: left ? known?.missing ?? r.requiredPages : [] };
  });
  if (!scansUnknown && !ended && calendar !== null && (start !== null || rows.some(r => r.status !== null))) {
    const next = rows.find(r => r.status === null);
    if (next) next.status = "next";
  }
  const total = schedule.rows.reduce((n, r) => n + r.requiredPages.length, 0);
  const scanned = scansUnknown ? 0 : schedule.rows.reduce((n, r) => n + (r.scan.kind === "known" ? r.scan.accepted : 0), 0);
  const gap = rows.find(r => r.missing.length > 0) ?? null;
  const allScanned = rows.length > 0 && rows.every(r => r.status === "scanned");
  const days = rows.length || WORKBOOK_DAYS;
  const day = allScanned ? days : start === null ? 1 : ring ?? (bookOver(start, calendar!.today, days) ? days : workbookDay(start, calendar!.today, days) ?? 1);
  return {
    bookId: schedule.book.id, number: schedule.book.number, rows, weeks: [rows.slice(0, 5), rows.slice(5, 10)], day,
    topic: planDayTopic(rows, day) ?? "", scanned, total, percent: total > 0 ? Math.round((scanned / total) * 100) : 0, allScanned,
    gap: gap ? { day: gap.day, pages: gap.missing } : null, scansUnknown, minutes: schedule.minutes,
  };
}

export const withHomeCount = (days: BookDays, count: { scanned: number; total: number }): BookDays =>
  ({ ...days, scanned: count.scanned, total: count.total, percent: count.total > 0 ? Math.floor((count.scanned / count.total) * 100) : 0 });

export function extraPracticePages(rows: readonly DayRow[], pages: readonly HistoryPage[], book: string): Map<number, HistoryPage[]> {
  const required = new Set(rows.flatMap(r => r.requiredPages));
  const found = new Map<number, HistoryPage[]>();
  for (const page of pages) {
    if (page.workbookId !== book || required.has(page.pageNumber)) continue;
    const labelled = dayNumber(page.day);
    const day = labelled !== null ? rows.find(r => r.day === labelled)?.day : rows.find(r => page.pageNumber >= r.pages[0] && page.pageNumber <= r.pages[1])?.day;
    if (day !== undefined) found.set(day, [...(found.get(day) ?? []), page]);
  }
  for (const list of found.values()) list.sort((a, b) => a.pageNumber - b.pageNumber);
  return found;
}

export const minutesLine = (m: { min: number; max: number }): string => `About ${m.min === m.max ? m.max : `${m.min}–${m.max}`} min a day`;

export const mainBook = <B extends { deliveredOn: string | null }>(books: readonly B[]): B | null => books.find(b => b.deliveredOn !== null) ?? books[0] ?? null;
