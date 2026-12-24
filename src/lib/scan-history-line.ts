import type { HistoryPage } from "@/lib/scan-history";

export type HistoryStatus = "never-scanned" | "pending" | "unfinished" | "review" | "failed" | "blank" | "unscored" | "ready";
export const HISTORY_LABELS: Record<HistoryStatus, string> = { "never-scanned": "No photo yet", pending: "Not marked yet", unfinished: "Looks unfinished: scan it when it's done", review: "Our team is checking", failed: "Could not mark", blank: "All answers blank", unscored: "Not scored", ready: "Results ready" };

export function historyLine(p: HistoryPage): string {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  const parts = [p.status === "never-scanned" ? "No saved results"
    : p.status === "review" && p.counts.teamChecks > 0 ? n(p.counts.teamChecks, "answer for our team to check", "answers for our team to check") : p.label];
  if (p.status === "ready") parts.push(`${p.right} of ${p.counts.scored} right`);
  if (p.blank > 0 && p.status !== "blank") parts.push(`${p.blank} left blank`);
  if (p.counts.unscored > 0) parts.push(`${p.counts.unscored} not scored`);
  return parts.join(" · ");
}
