import { curriculumStructure, curriculumVersion } from ".";
import { archivedCurriculumStructure } from "./history";
import { structureDifference, type CurriculumStructure } from "./structure";

export interface CurriculumCompatSource {
  version(key: string): string | null;
  structure(key: string): CurriculumStructure | null;
  frozen(key: string, version: string): CurriculumStructure | null;
}
export const CURRENT_CURRICULUM: CurriculumCompatSource = { version: curriculumVersion, structure: curriculumStructure, frozen: archivedCurriculumStructure };

export type CurriculumCompatRefusal = "curriculum-version-changed" | "curriculum-history-missing" | "curriculum-incompatible";
export type CurriculumCompat = { ok: true; same: boolean } | { ok: false; reason: CurriculumCompatRefusal; difference?: string };

export function nextBookCurriculumCompat(key: string, version: string, source: CurriculumCompatSource = CURRENT_CURRICULUM): CurriculumCompat {
  try {
    const now = source.version(key);
    if (now === null) return { ok: false, reason: "curriculum-version-changed" };
    if (now === version) return { ok: true, same: true };
    const frozen = source.frozen(key, version);
    if (!frozen) return { ok: false, reason: "curriculum-history-missing" };
    const today = source.structure(key);
    if (!today) return { ok: false, reason: "curriculum-incompatible", difference: `no structure for ${key} now` };
    const difference = structureDifference(frozen, today);
    return difference === null ? { ok: true, same: false } : { ok: false, reason: "curriculum-incompatible", difference };
  } catch { return { ok: false, reason: "curriculum-incompatible", difference: "the structures could not be compared" }; }
}
