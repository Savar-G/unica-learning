import { addDays, formatCalendarDate, weekStartFor } from "@/lib/family-time";

export const WORKBOOK_DAYS = 10;
export const WEEK_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri"] as const;

export type WeekDayState = "done" | "today" | "today_done" | "open";
export interface WeekDay {
  label: (typeof WEEK_LABELS)[number];
  state: WeekDayState;
}

function weekdayIndex(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function bookDayDate(start: string, n: number): string {
  let day = start, count = 0;
  for (;;) {
    if (weekdayIndex(day) < 5 && ++count === n) return day;
    day = addDays(day, 1);
  }
}

export const bookOver = (start: string, today: string, days = WORKBOOK_DAYS): boolean => today > bookDayDate(start, days);

export interface BookToday {
  label: string;
  day: number;
}

export function bookToday(start: string, today: string, { days = WORKBOOK_DAYS, ended = false }: { days?: number; ended?: boolean } = {}): BookToday | null {
  if (ended || bookOver(start, today, days)) return null;
  const count = weekdaysThrough(start, today);
  if (count === 0) return { day: 1, label: `Day 1 · ${formatCalendarDate(bookDayDate(start, 1), { weekday: "long" })}` };
  return { day: Math.min(count, days), label: weekdayIndex(today) < 5 ? "Today" : "Friday" };
}

export function dayNumber(label: string | null): number | null {
  const m = label === null ? null : /^Day (\d{1,2})$/.exec(label);
  return m ? Number(m[1]) : null;
}

function weekdaysThrough(start: string, day: string): number {
  let count = 0;
  for (let d = start; d <= day; d = addDays(d, 1)) if (weekdayIndex(d) < 5) count++;
  return count;
}

export function workbookDay(start: string, day: string, days = WORKBOOK_DAYS): number | null {
  const count = weekdaysThrough(start, day);
  return count === 0 ? null : Math.min(count, days);
}

export interface WeekProgress {
  done: number;
  due: number;
  missed: number[];
  catchingUp: boolean;
}

type WeekOptions = { days?: number; ended?: boolean };

export function workbookWeek(today: string, start: string | null, doneDays: ReadonlySet<number>, { days = WORKBOOK_DAYS, ended = false }: WeekOptions = {}): { circles: WeekDay[]; progress: WeekProgress | null } {
  const monday = weekStartFor(today);
  const ringed = !ended && (start === null || !bookOver(start, today, days));
  const dates = WEEK_LABELS.map((label, i) => {
    const date = addDays(monday, i);
    const count = start === null ? 0 : weekdaysThrough(start, date);
    const day = count >= 1 && count <= days ? count : null;
    const done = day !== null && doneDays.has(day);
    const state: WeekDayState = ringed && date === today ? (done ? "today_done" : "today") : done ? "done" : "open";
    return { date, day, done, circle: { label, state } };
  });

  const circles = dates.map(({ circle }) => circle);
  const scheduled = dates.filter(({ day }) => day !== null);
  if (ended || scheduled.length === 0) return { circles, progress: null };

  const due = scheduled.filter(({ date }) => date < today);
  const missed = due.flatMap(({ day, done }) => day !== null && !done ? [day] : []);
  const done = scheduled.filter((day) => day.done).length;
  const catchingUp = missed.length > 0 && (due.at(-1)?.done === true || scheduled.some((day) => day.date === today && day.done));
  return { circles, progress: { done, due: due.length, missed, catchingUp } };
}

export function weekCircles(today: string, start: string | null, doneDays: ReadonlySet<number>, options?: WeekOptions): WeekDay[] {
  return workbookWeek(today, start, doneDays, options).circles;
}

export function weekProgress(today: string, start: string | null, doneDays: ReadonlySet<number>, options?: WeekOptions): WeekProgress | null {
  return workbookWeek(today, start, doneDays, options).progress;
}

export function earliestOpenDay(start: string, today: string, pages: ReadonlyMap<number, readonly string[]>, saved: ReadonlySet<string>, { days = WORKBOOK_DAYS, ended = false }: { days?: number; ended?: boolean } = {}): number | null {
  if (ended) return null;
  const reached = workbookDay(start, today, days);
  for (const day of [...pages.keys()].sort((a, b) => a - b)) {
    const ids = pages.get(day)!;
    const started = (reached !== null && day <= reached) || ids.some((id) => saved.has(id));
    if (started && ids.some((id) => !saved.has(id))) return day;
  }
  return null;
}

export function doneStreak(today: string, start: string | null, doneDays: ReadonlySet<number>, { days = WORKBOOK_DAYS, ended = false }: { days?: number; ended?: boolean } = {}): number {
  if (ended || start === null) return 0;
  const through = workbookDay(start, today, days);
  if (through === null) return 0;
  if (bookOver(start, today, days) && bookDayDate(start, days) < weekStartFor(today)) return 0;
  const todayOpen = weekdayIndex(today) < 5 && !bookOver(start, today, days) && !doneDays.has(through);
  let n = todayOpen ? through - 1 : through, run = 0;
  while (n >= 1 && doneDays.has(n)) { run++; n--; }
  return run;
}
