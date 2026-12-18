import { BOM, csvLine } from "@/lib/admin-export";
import { COPY_FIELDS, type AnonymousTestCopy } from "@/lib/assessment";

export interface AnonymousTestRow {
  id: string;
  copy: AnonymousTestCopy;
}

export interface ExportOptions {
  includeTestFamilies: boolean;
}

export const ANONYMOUS_COPIES_PATH = "/api/admin/anonymous-copies";

export function anonymousCopiesHref({ format, withTests }: { format: "csv" | "json"; withTests: boolean }): string {
  const q = new URLSearchParams({ format });
  if (withTests) q.set("test", "1");
  return `${ANONYMOUS_COPIES_PATH}?${q}`;
}

const kept = (rows: readonly AnonymousTestRow[], { includeTestFamilies }: ExportOptions) =>
  rows.filter((r) => includeTestFamilies || r.copy.testFamily !== true);

export function anonymousCopiesJson(rows: readonly AnonymousTestRow[], options: ExportOptions): string {
  return JSON.stringify(kept(rows, options).map((r) => ({ id: r.id, ...r.copy })));
}

const TEST_COLUMNS = ["copyVersion", "grade", "province", "testMonth", "testFamily", "status", "route", "help", "durationMs"] as const;

const snake = (name: string) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

export function anonymousCopiesCsv(rows: readonly AnonymousTestRow[], options: ExportOptions): string {
  const header = ["copy_id", ...TEST_COLUMNS.map(snake), ...COPY_FIELDS.question.map(snake)];
  const lines = kept(rows, options).flatMap((r) => r.copy.questions.map((q) => csvLine([
    r.id, ...TEST_COLUMNS.map((k) => r.copy[k]), ...COPY_FIELDS.question.map((k) => q[k]),
  ])));
  return BOM + csvLine(header) + lines.join("");
}
