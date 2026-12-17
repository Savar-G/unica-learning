import { readCurriculumStructureRecord, structureOfRecord, type CurriculumStructure } from "../structure";
import bc_0c03a54a51742c070ffff230599f from "./bc-0c03a54a51742c070ffff230599f.json";

const ARCHIVE: readonly unknown[] = [bc_0c03a54a51742c070ffff230599f];

export function archivedStructureIn(files: readonly unknown[], key: string, version: string): CurriculumStructure | null {
  const found = files.flatMap(f => f && typeof f === "object" && (f as { key?: unknown }).key === key && (f as { digest?: unknown }).digest === version ? [f] : []);
  if (found.length !== 1) return null;
  const record = readCurriculumStructureRecord(found[0], key, version);
  return record ? structureOfRecord(record) : null;
}

export const archivedCurriculumStructure = (key: string, version: string): CurriculumStructure | null => archivedStructureIn(ARCHIVE, key, version);
