import { bookLevelName, levelLabel } from "@/lib/workbook-v2-bank/level-names";

export interface ShippedWorkbook {
  /** `levelName`: workbooks.level_name, the only name of a Calc 1 or Calc 2 book (its `levels` are empty). */
  levelData?: { generator: string; levels: readonly number[]; levelName?: string | null };
  id: string;
  childId: string;
  number: number;
  shippedAt: string | null;
}
export function bookLevelLabel(book: Pick<ShippedWorkbook, "levelData">, history = false): string | undefined {
  const data = book.levelData;
  if (!data) return;
  if (data.generator === "v2") {
    const name = bookLevelName(data.levels ?? [], data.levelName);
    return name === null ? undefined : levelLabel(name);
  }
  if (data.generator === "v1" && history && data.levels?.length) return data.levels.map(level => `U${level}`).join(", ");
}

/** How a book travels. Mail always has a carrier and a tracking number; the tracking link is optional. */
export type WorkbookDeliveryView = { method: "hand" } | { method: "mail"; carrier: string; trackingNumber: string; trackingUrl: string | null };

export interface CurrentWorkbookView {
  id: string;
  number: number;
  /** Calendar days in family time. */
  shippedOn: string | null;
  deliveredOn: string | null;
  /** Null until the dispatch email holds checked details. */
  delivery: WorkbookDeliveryView | null;
}

export interface ShippedBookView {
  levelLabel?: string;
  historyLevelLabel?: string;
  id: string;
  number: number;
  shippedOn: string | null;
  /** A confirmed receipt, after its latest correction; null before delivery. */
  deliveredOn: string | null;
}
