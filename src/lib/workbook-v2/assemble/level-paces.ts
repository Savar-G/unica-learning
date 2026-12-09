import type { LevelConfig } from "./level-config";

/** The days of a book when a config gives none: Monday to Friday, two weeks. */
export const DEFAULT_DAYS = 10;

/**
 * The Workbook 1 starting midpoints and per-page time estimates, with the mastery line of product spec 7.3 (90% at Levels 1
 * to 6, 80% from Level 7). Each record names the levels it is for by the snapshot's `level.name`. This is data for the
 * caller, which picks the record of a child's level outside the engine; the assembler takes the config alone. Level 1
 * shares the pace of Levels 2 to 6, and Calc 1 and Calc 2 share the pace of Levels 11 and 12 (Savar, 2026-12-03).
 */
export const WORKBOOK_1_PACES: readonly { names: readonly string[]; config: LevelConfig }[] = [
  { names: ["1", "2", "3", "4", "5", "6"], config: { pagesPerDay: 9, minutesPerPage: 2, masteryPercent: 90 } },
  { names: ["7", "8", "9"], config: { pagesPerDay: 7, minutesPerPage: 3, masteryPercent: 80 } },
  { names: ["10"], config: { pagesPerDay: 5, minutesPerPage: 4, masteryPercent: 80 } },
  { names: ["11", "12", "Calc 1", "Calc 2"], config: { pagesPerDay: 5, minutesPerPage: 6, masteryPercent: 80 } },
];
