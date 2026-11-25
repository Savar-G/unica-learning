import { workbookLevelLabel } from "@/lib/workbook-v2/contract";

export interface ShippedWorkbook {
  levelData?: { generator: string; levels: readonly number[] };
  id: string;
  childId: string;
  number: number;
  shippedAt: string | null;
}
export function bookLevelLabel(book: ShippedWorkbook, history = false): string | undefined {
  const data = book.levelData;
  if (!data || !data.levels?.length) return;
  if (data.generator === "v2" && data.levels.length === 1) return workbookLevelLabel(data.levels[0]);
  if (data.generator === "v1" && history) return data.levels.map(level => `U${level}`).join(", ");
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
