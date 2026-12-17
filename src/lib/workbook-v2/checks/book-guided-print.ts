import { fractionBaseline } from "../layout/stacked-fraction-geometry";
import type { BookItem, Ink, Rect, Region } from "../contract";
import { bookGuidedPlace, type GuidedFinalRail } from "../layout/book-guided-fraction";
import { canonicalJson } from "../hash";
import { type Area } from "./face-print";
import { near } from "./rects";

const sameRect = (a: Rect | null, b: Rect | null) => !a || !b ? a === b : near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);

function sameInk(actual: readonly Ink[], expected: readonly Ink[]): boolean {
  return actual.length === expected.length && actual.every(({ rect, ...draw }, i) => {
    const { rect: wanted, ...planned } = expected[i];
    return sameRect(rect, wanted) && canonicalJson(draw) === canonicalJson(planned);
  });
}

/** Verify the crop and the named answers of each row, including shorter numerator boxes. */
export function bookGuidedPrint(item: BookItem, slot: Region, label: Region, question: Region, areas: ReadonlyMap<string, Area>, work: Rect | null, tell: (message: string) => void, finalColumn?: GuidedFinalRail, leftAnchored = false, sourceLayout = false) {
  const geometry = item.face.kind === "equation"
    ? bookGuidedPlace({ guidedFraction: true, bookFraction: true, leftAnchored, ...(sourceLayout && { sourceLayout: true as const }), slot: slot.rect, label: label.rect, question: question.rect }, item.face, item.answer, finalColumn, item.number, fractionBaseline(label.rect) - 4)
    : null;
  if (!geometry) tell(`question ${item.number} has no guided fraction layout`);
  if (geometry && !sameRect(question.rect, geometry.question)) tell(`question ${item.number} has the wrong crop for its guided fraction`);
  if (geometry) {
    for (const expected of geometry.areas) {
      const area = areas.get(expected.part);
      if (!area || !sameRect(area.answer, expected.answer) || !sameRect(area.reach, expected.reach)) {
        tell(`question ${item.number} has the wrong scan region for ${expected.part}`);
      }
    }
    if (!sameInk(question.ink, geometry.ink) || !sameInk(label.ink, [geometry.numberInk])) {
      tell(`question ${item.number} must print stacked fractions on the guided line`);
    }
    if (!sameRect(work, geometry.work)) tell(`question ${item.number} has the wrong working area`);
  }
  return geometry;
}
