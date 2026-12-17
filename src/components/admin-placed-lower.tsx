import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import type { LowerPlacement } from "@/lib/lower-placement";

/** The child's newest placement below the levels sold, null when there is none, or "unread" when the read failed. */
export type PlacedLowerState = LowerPlacement | "unread" | null;

/**
 * UNI-383: the line on a child's admin page that says why no workbook is made or sold for a child placed below Level 3,
 * and what staff should check. Nothing is changed by itself: a start, a plan, a card or a draft from an earlier test stays.
 */
export function PlacedLowerNote({ lower }: { lower: PlacedLowerState }) {
  if (!lower) return null;
  if (lower === "unread") return <p role="status" className="rec-warn">The newest placement could not be read, so no workbook can be made now. Reload the page.</p>;
  const label = levelLabel(lower.levelName);
  return <p role="status" className="rec-warn">
    {lower.live
      ? `This child was placed in ${label}. Check that their saved start is in ${label} before making a workbook.`
      : `This child was placed in ${label}. ${label} workbooks aren't ready yet, so no workbook is made or sold. Check any earlier draft, saved card or plan.`}
  </p>;
}
