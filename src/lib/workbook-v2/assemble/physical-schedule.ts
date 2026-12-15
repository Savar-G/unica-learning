import { MOST_PAGES_A_DAY } from "./level-config";

/** The pages of a cover: front, inside front with the plan, inside back, back. */
export const COVER_PAGES = 4;
export const LEADING_COVER_PAGES = 2;
export const physicalPageNumber = (interiorIndex: number): number => LEADING_COVER_PAGES + interiorIndex + 1;
/** The most pages of a printed book, its cover included (product spec 7.2). */
export const MAX_TOTAL_PAGES = 120;
/** The most sheets of a book: 58 sheets are 116 pages, and with the cover 120. */
export const MAX_SHEETS = (MAX_TOTAL_PAGES - COVER_PAGES) / 2;

/**
 * Sums of whole duplex sheets, in the given book order. The first sheet of each day carries the Time field on its front.
 */
export type DayPlan = readonly number[];

/** A per-book plan must cover every sheet once and agree with the starts recorded on that ordered list. */
export function explicitDayPlanProblem(raw: unknown, starts: readonly boolean[]): string | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SHEETS) {
    return "the day plan must list the number of whole sheets for each day";
  }
  const limits = MOST_PAGES_A_DAY / 2;
  const boundaries = new Set<number>();
  let total = 0;
  for (const count of raw) {
    if (!Number.isSafeInteger(count) || count < 1 || count > limits) {
      return `each day in the day plan needs 1 to ${limits} whole sheets`;
    }
    boundaries.add(total);
    total += count;
  }
  if (total !== starts.length) return `the day plan covers ${total} sheets but the book has ${starts.length}`;
  const mismatch = starts.findIndex((start, i) => start !== boundaries.has(i));
  return mismatch === -1 ? null : `sheet ${mismatch + 1} does not match the first sheet of its day in the day plan`;
}

/** A physical volume's place in the full practice schedule. */
export interface Volume { days: number; part: 1 | 2 }

/** Cumulative half sheets round down. A binding sheet beyond the target belongs to the last day. */
export const dayOf = (index: number, pagesPerDay: number, days: number): number =>
  Math.min(Math.ceil((index + 1) * 2 / pagesPerDay), days);

export function volumeSchedule(pagesPerDay: number, volume: Volume) {
  const wanted = Math.floor(pagesPerDay * volume.days / 2);
  const count = wanted + wanted % 2;
  if (!Number.isSafeInteger(volume.days) || volume.days < 1 || !(volume.part === 1 || volume.part === 2)
    || count <= MAX_SHEETS || count > 2 * MAX_SHEETS) return null;
  const cut = 2 * Math.floor(count / 4);
  const start = volume.part === 1 ? 0 : cut;
  const end = volume.part === 1 ? cut : count;
  const days = Array.from({ length: end - start }, (_, i) => dayOf(start + i, pagesPerDay, volume.days));
  const lengths: number[] = [];
  for (const day of days) lengths[day - days[0]] = (lengths[day - days[0]] ?? 0) + 1;
  return { start, end, days, lengths };
}
