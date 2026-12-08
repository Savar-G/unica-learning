// A region pack draft can name school conventions for authors. The working copy keeps them; the story filler uses the
// units, coins and spelling of the frozen pack.
import { isRecord } from "../shapes/shape";
import type { StoryBank } from "./types";

export const PACK_CONVENTIONS = ["clockFormat", "dateFormat", "gradeNames"] as const;

const LAUNCH_REGIONS = ["CA", "US"];
const REQUIRED_UNITS = ["length", "mass", "volume", "money", "cent"];
const SCHOOL_GRADES = ["K", ...Array.from({ length: 12 }, (_, i) => String(i + 1))];

const packRecords = (packs: unknown) => Array.isArray(packs) ? packs.filter(isRecord) : [];

export function packConventionProblems(packs: unknown): string[] {
  return packRecords(packs).flatMap((pack) => {
    const label = `Region pack ${JSON.stringify(pack.id)}`;
    const problems: string[] = [];
    for (const field of ["clockFormat", "dateFormat"]) {
      if (!Object.hasOwn(pack, field)) continue;
      const value = pack[field];
      if (typeof value !== "string" || !value.trim() || [...value].length > 40) {
        problems.push(`${label}: ${field} must be text of 1 to 40 characters.`);
      }
    }
    if (Object.hasOwn(pack, "gradeNames")) {
      const names = isRecord(pack.gradeNames) ? Object.values(pack.gradeNames) : [];
      if (names.length === 0 || names.some((name) => typeof name !== "string" || !name.trim())) {
        problems.push(`${label}: gradeNames must map grade keys to non-empty names.`);
      }
    }
    return problems;
  });
}

/** Profiles and story units needed by a full level with word problems. */
export function launchPackProblems(stories: StoryBank | null, packs: unknown): string[] {
  if (!stories) return [];
  const drafts = new Map(packRecords(packs).map((pack) => [pack.id, pack]));
  return LAUNCH_REGIONS.flatMap((id) => {
    const pack = stories.packs.get(id);
    const draft = drafts.get(id);
    if (!pack || !draft) return [`A full level with word problems needs region pack "${id}".`];
    const missing = REQUIRED_UNITS.filter((unit) => !Object.hasOwn(pack.units, unit)).map((unit) => `units.${unit}`);
    missing.push(...PACK_CONVENTIONS.filter((field) => !Object.hasOwn(draft, field)));
    const { gradeNames } = draft;
    if (isRecord(gradeNames)) {
      missing.push(...SCHOOL_GRADES.filter((grade) => !Object.hasOwn(gradeNames, grade)).map((grade) => `gradeNames.${grade}`));
    }
    return missing.map((field) => `Region pack "${id}": a full level needs ${field}.`);
  });
}
