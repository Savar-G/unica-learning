import { validateRules, type PlacementRules } from "@/lib/assessment-v2";
import { isPlainObject } from "@/lib/input-validation";
import type { PinnedLevel } from "@/lib/workbook-v2-bank/ladder-reader";
import { levelVersionSuffix } from "./live-levels";
import type { AttemptV2Flags } from "./types";

export class InvalidAttemptData extends Error {
  constructor(field: string) { super(`assessment v2: invalid ${field}`); }
}

const label = (v: unknown) => typeof v === "string" && v.trim().length > 0;
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

function isPin(v: unknown): v is PinnedLevel {
  return isPlainObject(v) && label(v.levelId) && label(v.levelName) && Number.isSafeInteger(v.position)
    && label(v.snapshotId) && label(v.snapshotName) && label(v.contentHash) && count(v.version) && v.version > 0;
}

function isFlags(v: unknown): v is AttemptV2Flags {
  return isPlainObject(v) && count(v.answerCount) && count(v.totalTimeMs)
    && count(v.tooFastCount) && count(v.tooFastRightCount) && v.tooFastRightCount <= v.tooFastCount && v.tooFastCount <= v.answerCount
    && typeof v.tooFastShare === "number" && v.tooFastShare >= 0 && v.tooFastShare <= 1
    && count(v.totalAwayCount) && count(v.totalAwayMs)
    && Array.isArray(v.tooFastQuestionIds) && v.tooFastQuestionIds.every(label)
    && Array.isArray(v.awayQuestionIds) && v.awayQuestionIds.every(label);
}

function pinnedRules(value: unknown, version: unknown): PlacementRules {
  try {
    validateRules(value);
  } catch {
    throw new InvalidAttemptData("rules");
  }
  if (value.version !== version) throw new InvalidAttemptData("rules version");
  if (value.version.includes("/levels-") && (!value.liveLevels || !value.version.endsWith(levelVersionSuffix(value.liveLevels)))) {
    throw new InvalidAttemptData("rules range");
  }
  return value;
}

export function storedPlacement(row: Record<string, unknown>) {
  const rules = pinnedRules(row.rules, row.rules_version);
  const pins: unknown = row.ladder_versions;
  const range = rules.liveLevels;
  if (!Array.isArray(pins) || !pins.length || !pins.every(isPin)
    || new Set(pins.map(p => p.levelId)).size !== pins.length || new Set(pins.map(p => p.snapshotId)).size !== pins.length
    || pins.some((p, i) => i > 0 && p.position < pins[i - 1].position)
    || (range && (pins.length !== range.upper - range.lower + 1 || pins.some((p, i) => p.levelName !== String(range.lower + i))))) {
    throw new InvalidAttemptData("pinned ladder");
  }
  const flags = row.flags ?? null;
  if (flags !== null && !isFlags(flags)) throw new InvalidAttemptData("flags");
  return { rulesVersion: rules.version, rules, ladderVersions: pins, flags };
}
