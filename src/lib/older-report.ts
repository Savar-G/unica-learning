// An older report of a child whose newest finished test starts below the levels sold (UNI-383). It stays a dated record of
// its own test, with its results and level, but it must not read as if its workbook could be started. All three reports
// (first version, current and backup) use these words. Draft wording for approval.
import { reportPath } from "@/lib/report-view";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import type { NewestLower } from "@/lib/lower-placement";

/** The newest result of an older report's child, or "unread" when it cannot be read: then a line to reload. */
export type OlderReport = NewestLower | "unread";
export interface OlderReportNote { text: string; link: { href: string; label: string } | null }

const UNREAD_NOTE = "We couldn't load the next step. Please reload the page.";

/** Null when the report is the newest one, or the newest result is in a level that is sold: the report is unchanged. */
export async function readOlderReport(newest: () => Promise<NewestLower | null>, reportId: string): Promise<OlderReport | null> {
  let lower: NewestLower | null;
  try {
    // One more try: a brief failure would hide the next step of a family that has nothing to do with Level 2.
    lower = await newest().catch(newest);
  } catch {
    // No error text: it could carry an id.
    console.error("[report] newest placement could not be read after two tries");
    return "unread";
  }
  return lower && lower.attemptId !== reportId ? lower : null;
}

/** It names no waitlist: a family with an ended plan can open an older report too. Null when the report is unchanged. */
export function olderReportNote(older: OlderReport | null | undefined, childName: string | null): OlderReportNote | null {
  if (!older) return null;
  if (older === "unread") return { text: UNREAD_NOTE, link: null };
  const level = levelLabel(older.levelName);
  const notReady = older.live ? "" : ` ${level} workbooks aren't ready yet, so there's nothing to order right now.`;
  return {
    text: `This is an older result. ${childName ?? "Your child"}'s newest test starts at ${level}.${notReady}`,
    link: { href: reportPath(older.attemptId), label: `See ${childName ?? "your child"}'s newest report` },
  };
}
