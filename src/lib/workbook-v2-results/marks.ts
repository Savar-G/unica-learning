import type { EffectiveMark } from "@/lib/scan-marking";
import type { BookItemRow, ChildMark } from "./types";

export const V2_ITEM_PREFIX = "v2:";

export function matchesPrintedItem(mark: ChildMark, item: BookItemRow): boolean {
  return mark.workbookId === item.workbookId && mark.printedRevision === item.printedRevision && mark.itemId === item.itemId
    && (mark.pageId === undefined || mark.pageId === item.pageId)
    && (!mark.teaching || mark.teaching.sheetId === item.sheetId && mark.teaching.attempt === item.attempt);
}

export function childMarksFrom(effective: readonly Pick<EffectiveMark, "expected" | "observation">[]): ChildMark[] {
  return effective.flatMap(({ expected, observation }) => {
    const { workbookId, printedRevision, pageId, itemId } = expected.identity;
    const result = observation.result;
    if (!itemId.startsWith(V2_ITEM_PREFIX) || result === null || observation.state === "pending" || observation.state === "parent-pending") return [];
    const teaching = expected.teaching?.version === 2 ? expected.teaching : null;
    if (teaching && (!teaching.sheetId || !Number.isInteger(teaching.attempt) ||
      observation.teaching?.version !== 2 || observation.teaching.sheetId !== teaching.sheetId || observation.teaching.attempt !== teaching.attempt)) return [];
    return [{ workbookId, printedRevision, pageId, itemId: itemId.slice(V2_ITEM_PREFIX.length), firstTry: result,
      ...(teaching ? { teaching: { sheetId: teaching.sheetId!, attempt: teaching.attempt! } } : {}) }];
  });
}
