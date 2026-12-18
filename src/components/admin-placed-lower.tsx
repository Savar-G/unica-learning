import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import type { LowerPlacement } from "@/lib/lower-placement";

export type PlacedLowerState = LowerPlacement | "unread" | null;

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
