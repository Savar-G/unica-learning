/** The pages of a cover: front, inside front with the plan, inside back, back. */
export const COVER_PAGES = 4;
/** The most pages of a printed book, its cover included (product spec 7.2). */
export const MAX_TOTAL_PAGES = 120;
/** The most sheets of a book: 58 sheets are 116 pages, and with the cover 120. */
export const MAX_SHEETS = (MAX_TOTAL_PAGES - COVER_PAGES) / 2;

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
