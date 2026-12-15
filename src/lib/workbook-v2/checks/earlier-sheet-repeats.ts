import type { BookHistory } from "../build/book-history";
import type { BookItem } from "../contract";
import { canonicalJson, sha256 } from "../hash";

/** One printed occurrence and the latest matching print on a strictly earlier sheet. */
export interface EarlierSheetRepeat {
  itemId: string;
  predecessorId: string;
  key: string;
  itemDigest: string;
  predecessorDigest: string;
}

export const printedRepeatDigest = (item: BookItem): string => sha256(canonicalJson({
  id: item.id, rowId: item.rowId, shape: item.shape, shapeVersion: item.shapeVersion,
  question: item.question, answers: item.answer.parts,
}));

export function firstBookRepeatHistory(history: BookHistory | null): boolean {
  return !!history?.childId && history.selection === 2 && history.latestIssuedBook === 0
    && history.books.length === 0 && history.lastAttempts.length === 0
    && history.seenPhrasings.length === 0 && history.exposures?.length === 0;
}

export function matchesEarlierSheetRepeat(grant: EarlierSheetRepeat | undefined, item: BookItem, key: string,
  predecessor: BookItem | undefined): boolean {
  return grant !== undefined && grant.itemId === item.id && grant.key === key && predecessor?.id === grant.predecessorId
    && printedRepeatDigest(item) === grant.itemDigest && printedRepeatDigest(predecessor) === grant.predecessorDigest;
}
