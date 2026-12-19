import { bookLevelName, levelLabel } from "@/lib/workbook-v2-bank/level-names";

export interface ShippedWorkbook {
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

export type WorkbookDeliveryView = { method: "hand" } | { method: "mail"; carrier: string; trackingNumber: string; trackingUrl: string | null };

export interface CurrentWorkbookView {
  id: string;
  number: number;
  shippedOn: string | null;
  deliveredOn: string | null;
  delivery: WorkbookDeliveryView | null;
}

export interface ShippedBookView {
  levelLabel?: string;
  historyLevelLabel?: string;
  id: string;
  number: number;
  shippedOn: string | null;
  deliveredOn: string | null;
}
