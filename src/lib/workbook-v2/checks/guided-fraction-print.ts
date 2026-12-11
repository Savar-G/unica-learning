import type { BookItem, PageModel, Rect, Region } from "../contract";
import { guidedFinalBlank, guidedFinalColumn, guidedFractionPlace, type GuidedFractionPlace } from "../layout/guided-fraction";
import { faceBlanks, type Area } from "./face-print";
import { near } from "./rects";

const sameRect = (a: Rect | null, b: Rect | null) => !a || !b ? a === b : near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);

/** Verify the crop and the named answers of each row, including shorter numerator boxes. */
export function guidedFractionPrint(item: BookItem, slot: Region, label: Region, question: Region, areas: ReadonlyMap<string, Area>, work: Rect | null, tell: (message: string) => void, finalColumn?: number) {
  const geometry = item.face.kind === "equation"
    ? guidedFractionPlace({ guidedFraction: true, slot: slot.rect, label: label.rect, question: question.rect }, item.face, item.answer, finalColumn)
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

/** Check the expected column from the slots and faces, including a column shifted equally on every row. */
export function checkGuidedFinalColumn(page: PageModel, items: readonly BookItem[], tell: (message: string) => void): number | undefined {
  const places = items.map((item): GuidedFractionPlace | undefined => {
    const own = page.regions.filter(region => region.item === item.id);
    const slot = own.find(region => region.role === "slot");
    const label = own.find(region => region.role === "label");
    const question = own.find(region => region.role === "question");
    if (slot && label && question) return { guidedFraction: true, slot: slot.rect, label: label.rect, question: question.rect };
  });
  const column = guidedFinalColumn(places, items);
  if (column === undefined) return undefined;
  for (const item of items) {
    const part = guidedFinalBlank(item.face, item.answer);
    const answer = part === undefined ? undefined : page.regions.find(region => region.role === "answer" && region.item === item.id && region.part === part);
    if (answer && !near(answer.rect.x, column)) tell("the final answer boxes must start in one column at the widest row");
  }
  return column;
}
