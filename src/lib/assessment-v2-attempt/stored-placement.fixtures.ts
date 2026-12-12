import { DEFAULT_PLACEMENT_RULES } from "@/lib/assessment-v2";
import type { PinnedLevel } from "@/lib/workbook-v2-bank/ladder-reader";

export function testPin(level: number, levelId = "L" + level, snapshotId = "s" + level): PinnedLevel {
  return { levelName: String(level), levelId, snapshotId, position: level, snapshotName: "Level " + level, version: 1, contentHash: "a".repeat(64) };
}

/** A complete pre-range placement record for fixtures that exercise account and report flows. */
export function storedPlacementFixture(version: string, level: number, levelId: string) {
  return { rules_version: version, rules: { ...DEFAULT_PLACEMENT_RULES, version }, ladder_versions: [testPin(level, levelId)] };
}
