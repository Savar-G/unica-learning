// The product choices of the next v2 book (UNI-260) that are not settled yet: the minimum number of read days, the pace
// estimator, the level's starting pace and the parent's request. Each is an explicit default that a caller can replace
// (docs/workbook-v2-engine.md, "The next book of a child"). The book job reads only what it is given.
import { LEVEL_MASTERY_PERCENTS, WORKBOOK_1_PACES, type LevelConfig } from "@/lib/workbook-v2/assemble/level-config";
import { PACE_RANGES, type PaceChoice, type PaceRange } from "@/lib/workbook-v2/assemble/pace-choice";
import type { Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import { interestsOf } from "@/lib/workbook-v2/themes/bind";
import type { PagesRequest } from "@/lib/workbook-v2-results/types";
import type { ReadPracticeDay } from "./types";

export interface NextBookPolicy {
  /** Fewer verified read days than this: the job uses the stored paces and the level default, not the child's time. */
  minimumReadDays: number;
  /** Minutes a page from the child's verified read days. */
  estimateMinutesPerPage: (days: readonly ReadPracticeDay[]) => number;
  /** The pace config of a level, by the snapshot's level name. Null: the level has no confirmed pace, and no book is made. */
  levelConfig: (levelName: string) => LevelConfig | null;
  /** The starting pace band of a level. Null: the parent's request is not used. */
  paceRange: (levelName: string) => PaceRange | null;
}

/** Default: three read days, the same sample size as one school week of half days. Open product decision (UNI-247). */
export const DEFAULT_MINIMUM_READ_DAYS = 3;

/** Default estimator: all minutes over all verified pages of the read days. Open product decision (UNI-247). */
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

/** The parent's saved request (child_bank_state.pages_request) as the pace job's choice. */
export const PACE_CHOICE_OF: Readonly<Record<PagesRequest, PaceChoice>> = { fewer: "fewer", same: "keep", more: "more" };

/** The scenario of the book: the first of the child's interests that the snapshot fills; none for the default. */
export function scenarioFor(snapshot: Snapshot, interests: readonly string[]): string | undefined {
  if (!snapshot.stories) return undefined;
  const offered = new Set(interestsOf(snapshot.stories));
  return interests.find((interest) => offered.has(interest));
}
