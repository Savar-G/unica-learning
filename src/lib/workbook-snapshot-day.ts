// The snapshot day of a printed book (D-213, UNI-327): the printed day whose required pages trigger the next workbook's
// snapshot. Day 7, or the last day of a book shorter than 7 days. Pure TypeScript.
import type { ScanManifest } from "@/lib/workbook-print-contract";

/** A printed day whose required pages trigger the next workbook's snapshot (D-213); the test workbook's level test day. */
export const SNAPSHOT_DAY = 7;

/**
 * The snapshot day of a book with these printed days: Day 7, or the last day of a book shorter than 7 days (UNI-327). The
 * SQL `_workbook_scan_day7` holds the same rule.
 */
export const snapshotDayOf = (days: readonly number[]): number => Math.min(SNAPSHOT_DAY, Math.max(...days));

/**
 * Whether printed history reads a manifest's snapshot day: `snapshotDayOf` its days, or Day 7, which every book stored
 * before UNI-327 names. Scan progress is stricter (snapshotDayProblem): a short book that names Day 7 has no trigger day.
 */
export const historySnapshotDay = (m: Pick<ScanManifest, "snapshotDay" | "days">): boolean =>
  m.snapshotDay === SNAPSHOT_DAY || (m.days.length > 0 && m.snapshotDay === snapshotDayOf(m.days.map((d) => d.day)));

/** What is wrong with a manifest's snapshot day, or null: it must be `snapshotDayOf` its days, and one of them. */
export function snapshotDayProblem(m: Pick<ScanManifest, "snapshotDay" | "days">): string | null {
  const days = m.days.map((d) => d.day);
  if (days.length === 0 || m.snapshotDay !== snapshotDayOf(days) || !days.includes(m.snapshotDay)) return `the snapshot day ${m.snapshotDay} is not Day 7 or the last day of a shorter book`;
  return null;
}
