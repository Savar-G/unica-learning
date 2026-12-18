import { LEVEL_MASTERY_PERCENTS, WORKBOOK_1_PACES, type LevelConfig } from "@/lib/workbook-v2/assemble/level-config";
import { PACE_RANGES, type PaceChoice, type PaceRange } from "@/lib/workbook-v2/assemble/pace-choice";
import type { Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import { interestsOf } from "@/lib/workbook-v2/themes/bind";
import type { PagesRequest } from "@/lib/workbook-v2-results/types";
import type { ReadPracticeDay } from "./types";

export interface NextBookPolicy {
  minimumReadDays: number;
  estimateMinutesPerPage: (days: readonly ReadPracticeDay[]) => number;
  levelConfig: (levelName: string) => LevelConfig | null;
  paceRange: (levelName: string) => PaceRange | null;
}

export const DEFAULT_MINIMUM_READ_DAYS = 3;

export function pooledMinutesPerPage(days: readonly ReadPracticeDay[]): number {
  const pages = days.reduce((sum, day) => sum + day.pages, 0);
  return pages > 0 ? days.reduce((sum, day) => sum + day.minutes, 0) / pages : Number.NaN;
}

export const DEFAULT_NEXT_BOOK_POLICY: NextBookPolicy = {
  minimumReadDays: DEFAULT_MINIMUM_READ_DAYS,
  estimateMinutesPerPage: pooledMinutesPerPage,
  levelConfig: (name) => {
    const pace = WORKBOOK_1_PACES.find((e) => e.names.includes(name));
    const mastery = LEVEL_MASTERY_PERCENTS.find((e) => e.names.includes(name));
    return pace ? { ...pace.config, masteryPercent: mastery?.masteryPercent ?? pace.config.masteryPercent } : null;
  },
  paceRange: (name) => {
    const band = PACE_RANGES.find((e) => e.names.includes(name));
    return band ? { ...band.range } : null;
  },
};

export const PACE_CHOICE_OF: Readonly<Record<PagesRequest, PaceChoice>> = { fewer: "fewer", same: "keep", more: "more" };

export function scenarioFor(snapshot: Snapshot, interests: readonly string[]): string | undefined {
  if (!snapshot.stories) return undefined;
  const offered = new Set(interestsOf(snapshot.stories));
  return interests.find((interest) => offered.has(interest));
}
