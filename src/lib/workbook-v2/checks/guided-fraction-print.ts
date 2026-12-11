import type { BookItem, Rect, Region } from "../contract";
import { guidedFractionPlace } from "../layout/guided-fraction";
import { faceBlanks, type Area } from "./face-print";
import { near } from "./rects";

const sameRect = (a: Rect | null, b: Rect | null) => !a || !b ? a === b : near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);

/** Verify the crop and the named answers of each row, including shorter numerator boxes. */
export function guidedFractionPrint(item: BookItem, slot: Region, label: Region, question: Region, areas: ReadonlyMap<string, Area>, work: Rect | null, tell: (message: string) => void) {
  const geometry = item.face.kind === "equation"
    ? guidedFractionPlace({ guidedFraction: true, slot: slot.rect, label: label.rect, question: question.rect }, item.face, item.answer)
    : null;
  if (!geometry) tell(`question ${item.number} has no guided fraction layout`);
  if (geometry && !sameRect(question.rect, geometry.question)) tell(`question ${item.number} has the wrong crop for its guided fraction`);
  if (geometry) {
    const cells = geometry.cells.filter(cell => cell.area !== null);
    faceBlanks(item.face)?.forEach((name, index) => {
      const area = areas.get(name);
      const expected = cells[index]?.area;
      if (area && (!expected || !sameRect(area.answer, expected.answer) || !sameRect(area.reach, expected.reach))) {
        tell(`question ${item.number} has the wrong scan region for ${name}`);
      }
    });
    if (!sameRect(work, geometry.work)) tell(`question ${item.number} has the wrong working area`);
  }
  return geometry;
}
