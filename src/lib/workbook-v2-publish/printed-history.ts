import { historyFromBooks, type PrintedHistoryItem } from "@/lib/workbook-v2/assemble/plan-book";
import type { BookHistory } from "@/lib/workbook-v2/build/book-history";

interface PrintedAnswer {
  itemId: string;
  sheetId: string;
  rowId: string;
  attempt: number;
  pageNumber: number;
  questionNumber: number;
  shape: string;
  params: unknown;
}

interface PrintedBook { bookId: string; number: number; answers: readonly PrintedAnswer[] }

function asItem(answer: PrintedAnswer): PrintedHistoryItem {
  const { itemId, sheetId, rowId, attempt, questionNumber, shape, params } = answer;
  const side = itemId.split("/")[2];
  if ((side !== "front" && side !== "back") || itemId !== `${sheetId}/${attempt}/${side}/${questionNumber}`) {
    throw new Error("v2 answer history: item id does not match the printed answer");
  }
  return { id: itemId, sheetId, rowId, side, shape, question: params };
}

export function printedHistory(childId: string, books: readonly PrintedBook[]): BookHistory {
  const ordered = [...books].sort((a, b) => a.number - b.number).map(({ bookId, answers }) => ({
    record: { bookId },
    items: [...answers].sort((a, b) => a.pageNumber - b.pageNumber || a.questionNumber - b.questionNumber).map(asItem),
  }));
  return { childId, ...historyFromBooks(ordered) };
}
