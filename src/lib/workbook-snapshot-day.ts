import type { ScanManifest } from "@/lib/workbook-print-contract";

export const SNAPSHOT_DAY = 7;

export const snapshotDayOf = (days: readonly number[]): number => Math.min(SNAPSHOT_DAY, Math.max(...days));

export const historySnapshotDay = (m: Pick<ScanManifest, "snapshotDay" | "days">): boolean =>
  m.snapshotDay === SNAPSHOT_DAY || (m.days.length > 0 && m.snapshotDay === snapshotDayOf(m.days.map((d) => d.day)));

export function snapshotDayProblem(m: Pick<ScanManifest, "snapshotDay" | "days">): string | null {
  const days = m.days.map((d) => d.day);
  if (days.length === 0 || m.snapshotDay !== snapshotDayOf(days) || !days.includes(m.snapshotDay)) return `the snapshot day ${m.snapshotDay} is not Day 7 or the last day of a shorter book`;
  return null;
}
