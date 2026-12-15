import { isId } from "@/lib/workbook-v2/bank/fields";
import { SNAPSHOT_FORMAT, type Snapshot, type SnapshotSheet } from "@/lib/workbook-v2/bank/snapshot";
import { isRecord } from "@/lib/workbook-v2/shapes/shape";
import { isLevelName, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";
import { isComposedSheet } from "@/lib/workbook-v2-results/composed-history";

type ProgressSheet = Pick<SnapshotSheet, "id" | "firstPage"> & {
  topic: Pick<SnapshotSheet["topic"], "code" | "title">;
};
type ProgressSnapshot = {
  level: Pick<Snapshot["level"], "id" | "name">;
  sheets: ReadonlyMap<string, ProgressSheet>;
};

/** Project a verified frozen release onto the fields used by parent progress. */
export function readProgressSnapshot(raw: Record<string, unknown>): ProgressSnapshot | null {
  const { level, sheets, topics } = raw;
  if (raw.format !== SNAPSHOT_FORMAT || !isRecord(level) || !isId(level.id) ||
    typeof level.name !== "string" || !isLevelName(level.name) ||
    !Array.isArray(sheets) || !sheets.length || !Array.isArray(topics)) return null;

  const pagesBySheet = new Map<string, number>();
  const usedPages = new Set<number>();
  for (const sheet of sheets) {
    if (!isRecord(sheet) || !isId(sheet.id) || isComposedSheet(sheet.id)) return null;
    const { id, firstPage } = sheet;
    if (typeof firstPage !== "number" || firstPage < 1 || firstPage % 2 !== 1 ||
      !Number.isSafeInteger(firstPage + 1) || pagesBySheet.has(id) || usedPages.has(firstPage)) return null;
    pagesBySheet.set(id, firstPage);
    usedPages.add(firstPage);
  }

  const ordered = new Map<string, ProgressSheet>();
  const codes = new Set<string>();
  for (const topic of topics) {
    if (!isRecord(topic)) return null;
    const { code, title, sheets: ids } = topic;
    if (typeof code !== "string" || topicCodeParts(code)?.levelName !== level.name || codes.has(code) ||
      typeof title !== "string" || !title || title !== title.trim() || !Array.isArray(ids) || !ids.length) return null;
    codes.add(code);
    for (const id of ids) {
      if (typeof id !== "string" || ordered.has(id)) return null;
      const firstPage = pagesBySheet.get(id);
      if (firstPage === undefined) return null;
      ordered.set(id, { id, firstPage, topic: { code, title } });
    }
  }
  if (ordered.size !== pagesBySheet.size) return null;
  return { level: { id: level.id, name: level.name }, sheets: ordered };
}
