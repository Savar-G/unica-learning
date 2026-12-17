// An older report of a child whose newest finished test starts below the levels sold (UNI-383). It stays a dated record of
// its own test, with its results and level, but it must not read as if its workbook could be started. All three reports
// (first version, current and backup) use these words. Draft wording for approval.
import { reportPath } from "@/lib/report-view";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import type { NewestLower } from "@/lib/lower-placement";

/** The newest result of an older report's child, or "unread" when it cannot be read: then no next step and no note. */
export type OlderReport = NewestLower | "unread";
export interface OlderReportNote { text: string; link: { href: string; label: string } }

/** Null when the report is the newest one, or the newest result is in a level that is sold: the report is unchanged. */
export async function readOlderReport(newest: () => Promise<NewestLower | null>, reportId: string): Promise<OlderReport | null> {
  try {
    const lower = await newest();
    return lower && lower.attemptId !== reportId ? lower : null;
  } catch (error) {
    console.error("[report] newest placement read failed", error instanceof Error ? error.message : String(error));
    return "unread";
  }
}

/** It names no waitlist: a family with an ended plan can open an older report too. Null when there is nothing to say. */
export function olderReportNote(older: OlderReport | null | undefined, childName: string | null): OlderReportNote | null {
  if (!older || older === "unread") return null;
  const level = levelLabel(older.levelName);
  const notReady = older.live ? "" : ` ${level} workbooks aren't ready yet, so there's nothing to order right now.`;
  return {
    text: `This is an older result. ${childName ?? "Your child"}'s newest test starts at ${level}.${notReady}`,
    link: { href: reportPath(older.attemptId), label: `See ${childName ?? "your child"}'s newest report` },
  };
}
