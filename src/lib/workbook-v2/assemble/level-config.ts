// The pace and the mastery line of a book, as data. The assembler reads only the fields of a config and never asks
// which level it is for: a difference between levels is a different config (scripts/engine-guard.mjs, engine-level-branch).
import { FieldReader } from "../bank/fields";
import { plainCopy } from "../bank/plain";
import type { ResultConfig } from "../results/sheet-results";

/** The days of a book when a config gives none: Monday to Friday, two weeks. */
export const DEFAULT_DAYS = 10;
export const DEFAULT_ITEMS_PER_BOOK = 2000;

export interface LevelConfig extends ResultConfig {
  /** Pages a day: a whole-number average of at least 2. */
  pagesPerDay: number;
  /** The minutes that one page should take. Printed on the cover plan; it decides nothing in the assembler. */
  minutesPerPage: number;
  /** The days of the book, DEFAULT_DAYS when not given. */
  days?: number;
  maxItemsPerBook?: number;
  /**
   * The interior pages of the level test booklet (UNI-254), DEFAULT_TEST_BOOKLET_PAGES when not given: a multiple of 4, so
   * that with its 4 cover pages it folds with no blank page, and at most one sitting (MOST_PAGES_A_DAY). It stays a config
   * number until the founders decide it (UNI-168).
   */
  testBookletPages?: number;
  /** The questions of each topic's item group in the level test, DEFAULT_TEST_ITEMS_PER_TOPIC when not given. */
  testItemsPerTopic?: number;
  /** The pass mark of the level test, as a percent: the level's `masteryPercent` when not given (D-392). */
  testPassPercent?: number;
  /**
   * The share of a studied topic's questions (at or after the start sheet) that a failed level test must have right for
   * the topic not to be missed, DEFAULT_STUDIED_TOPIC_PERCENT when not given (D-392: 2 or more wrong of 5 is missed).
   */
  testStudiedTopicPercent?: number;
  /** The same share for a topic below the start sheet, DEFAULT_BELOW_START_TOPIC_PERCENT (D-392: 3 or more wrong of 5). */
  testBelowStartTopicPercent?: number;
  /** The last (harder) sheets of a missed topic practised after a failed test, DEFAULT_PRACTICE_SHEETS_PER_TOPIC (D-392). */
  testPracticeSheetsPerTopic?: number;
}

/** The level test numbers of a config, which `readTestBooklet` reads with their defaults. */
type TestBookletFields = "testBookletPages" | "testItemsPerTopic" | "testPassPercent" | "testStudiedTopicPercent" | "testBelowStartTopicPercent" | "testPracticeSheetsPerTopic";
const TEST_BOOKLET_FIELDS: readonly TestBookletFields[] = [
  "testBookletPages", "testItemsPerTopic", "testPassPercent", "testStudiedTopicPercent", "testBelowStartTopicPercent", "testPracticeSheetsPerTopic",
];

/**
 * A config that was read: every pace field is there and good. The level test numbers are kept only when the config gives
 * them; `readTestBooklet` gives their defaults.
 */
export type ReadLevelConfig = Required<Omit<LevelConfig, TestBookletFields>> & Pick<LevelConfig, TestBookletFields>;

/** The interior pages of a level test booklet when a config gives none: one page for each of 20 topics. */
export const DEFAULT_TEST_BOOKLET_PAGES = 20;
/** About 5 questions a topic, 100 in all over 20 topics (UNI-168). */
export const DEFAULT_TEST_ITEMS_PER_TOPIC = 5;
/** The most questions of one topic's item group. */
export const MOST_TEST_ITEMS_PER_TOPIC = 20;

/** A studied topic is missed under 80% right: 2 or more wrong of 5 (D-392). */
export const DEFAULT_STUDIED_TOPIC_PERCENT = 80;
/** A topic below the start sheet is missed under 60% right: 3 or more wrong of 5 (D-392). */
export const DEFAULT_BELOW_START_TOPIC_PERCENT = 60;
/**
 * The last 2 sheets of a missed topic (D-392 says 2 to 3): every topic adds an even number of sheets to the practice book,
 * and all 20 topics of a level (40 sheets) still fit one book of MAX_SHEETS.
 */
export const DEFAULT_PRACTICE_SHEETS_PER_TOPIC = 2;
/** The most practice sheets of one missed topic. */
export const MOST_PRACTICE_SHEETS_PER_TOPIC = 5;

/** The level test booklet of a level config, every number read with its default. */
export interface TestBookletConfig { pages: number; itemsPerTopic: number; passPercent: number }

/** How a level test is marked and what a fail practises (UNI-255, D-392), every number read with its default. */
export interface TestMarkingConfig { passPercent: number; studiedTopicPercent: number; belowStartTopicPercent: number; practiceSheetsPerTopic: number }

/**
 * The Workbook 1 starting midpoints and per-page time estimates, with the mastery line of product spec 7.3 (90% at Levels 1
 * to 6, 80% from Level 7). Each record names the levels it is for by the snapshot's `level.name`. This is data for the
 * caller, which picks the record of a child's level outside the engine; the assembler takes the config alone. Level 1
 * shares the pace of Levels 2 to 6, and Calc 1 and Calc 2 share the pace of Levels 11 and 12 (Savar, 2026-12-03). Level 5
 * alone has 10 pages a day (2026-12-16).
 */
export const WORKBOOK_1_PACES: readonly { names: readonly string[]; config: LevelConfig }[] = [
  { names: ["1", "2", "3", "4", "6"], config: { pagesPerDay: 9, minutesPerPage: 2, masteryPercent: 90 } },
  { names: ["5"], config: { pagesPerDay: 10, minutesPerPage: 2, masteryPercent: 90 } },
  { names: ["7", "8", "9"], config: { pagesPerDay: 7, minutesPerPage: 3, masteryPercent: 80 } },
  { names: ["10"], config: { pagesPerDay: 5, minutesPerPage: 4, masteryPercent: 80 } },
  { names: ["11", "12", "Calc 1", "Calc 2"], config: { pagesPerDay: 5, minutesPerPage: 6, masteryPercent: 80 } },
];

/**
 * The mastery line of every launch level (product spec 7.3: 90% at Levels 1 to 6, 80% from Level 7, Calc 1 and Calc 2). Kept as
 * data alongside WORKBOOK_1_PACES, so a level has its mastery line even before its Workbook 1 pace is confirmed.
 */
export const LEVEL_MASTERY_PERCENTS: readonly { names: readonly string[]; masteryPercent: number }[] = [
  { names: ["1", "2", "3", "4", "5", "6"], masteryPercent: 90 },
  { names: ["7", "8", "9", "10", "11", "12", "Calc 1", "Calc 2"], masteryPercent: 80 },
];

const isWhole = (n: unknown, min: number, max = Number.MAX_SAFE_INTEGER): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= min && n <= max;
const show = (value: unknown): string => {
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "symbol") return String(value);
  return JSON.stringify(value) ?? String(value);
};

/** The config with its default days, or every problem in plain words. */
export function readLevelConfig(raw: unknown): { ok: true; config: ReadLevelConfig } | { ok: false; problems: string[] } {
  const plain = plainCopy("The pace config", raw);
  if (!plain.ok) return plain;
  const r = new FieldReader();
  const fields = r.object("The pace config", plain.value, ["pagesPerDay", "minutesPerPage", "masteryPercent"], ["days", "maxItemsPerBook", ...TEST_BOOKLET_FIELDS]);
  if (!fields) return { ok: false, problems: r.problems };
  const pagesPerDay = fields.pagesPerDay;
  const minutesPerPage = fields.minutesPerPage;
  const masteryPercent = fields.masteryPercent;
  const days = Object.hasOwn(fields, "days") ? fields.days : DEFAULT_DAYS;
  const maxItemsPerBook = Object.hasOwn(fields, "maxItemsPerBook") ? fields.maxItemsPerBook : DEFAULT_ITEMS_PER_BOOK;
  const problems = [...r.problems];
  if (!isWhole(pagesPerDay, 2)) problems.push(`Pages a day must be a whole number, 2 or more, not ${show(pagesPerDay)}.`);
  if (typeof minutesPerPage !== "number" || !Number.isFinite(minutesPerPage) || minutesPerPage <= 0) problems.push(`Minutes a page must be a number more than 0, not ${show(minutesPerPage)}.`);
  if (!isWhole(masteryPercent, 1, 100)) problems.push(`The mastery percent must be a whole number from 1 to 100, not ${show(masteryPercent)}.`);
  if (!isWhole(days, 1)) problems.push(`Days must be a whole number, 1 or more, not ${show(days)}.`);
  if (!isWhole(maxItemsPerBook, 1, 4000)) problems.push("Items per book must be a whole number from 1 to 4000.");
  const given = Object.fromEntries(TEST_BOOKLET_FIELDS.filter((name) => Object.hasOwn(fields, name)).map((name) => [name, fields[name]]));
  problems.push(...testBookletProblems(given));
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, config: { pagesPerDay, minutesPerPage, masteryPercent, days, maxItemsPerBook, ...given } as ReadLevelConfig };
}

/** The problems of the level test numbers that a config gives. */
function testBookletProblems(given: Partial<Record<TestBookletFields, unknown>>): string[] {
  const problems: string[] = [];
  const { testBookletPages: pages, testItemsPerTopic: items, testPassPercent: pass } = given;
  if (pages !== undefined && !(isWhole(pages, 4, MOST_PAGES_A_DAY) && pages % 4 === 0)) {
    problems.push(`The pages of the level test must be a multiple of 4, from 4 to ${MOST_PAGES_A_DAY}, not ${show(pages)}.`);
  }
  if (items !== undefined && !isWhole(items, 2, MOST_TEST_ITEMS_PER_TOPIC)) {
    problems.push(`The questions a topic of the level test must be a whole number from 2 to ${MOST_TEST_ITEMS_PER_TOPIC}, not ${show(items)}.`);
  }
  if (pass !== undefined && !isWhole(pass, 1, 100)) problems.push(`The pass percent of the level test must be a whole number from 1 to 100, not ${show(pass)}.`);
  const { testStudiedTopicPercent: studied, testBelowStartTopicPercent: below, testPracticeSheetsPerTopic: practice } = given;
  if (studied !== undefined && !isWhole(studied, 1, 100)) problems.push(`The studied topic percent of the level test must be a whole number from 1 to 100, not ${show(studied)}.`);
  if (below !== undefined && !isWhole(below, 1, 100)) problems.push(`The below-start topic percent of the level test must be a whole number from 1 to 100, not ${show(below)}.`);
  if (practice !== undefined && !isWhole(practice, 1, MOST_PRACTICE_SHEETS_PER_TOPIC)) {
    problems.push(`The practice sheets a missed topic of the level test must be a whole number from 1 to ${MOST_PRACTICE_SHEETS_PER_TOPIC}, not ${show(practice)}.`);
  }
  return problems;
}

/**
 * The level test booklet of a config (UNI-254): its interior pages, the questions of each topic and its pass mark, which is
 * the mastery line of the level's sheets when the config gives none (D-392: 90% at Levels 1 to 6, 80% from Level 7). Every
 * number is data of the config; nothing here asks which level it is for.
 */
export function readTestBooklet(raw: unknown): { ok: true; booklet: TestBookletConfig } | { ok: false; problems: string[] } {
  const read = readLevelConfig(raw);
  if (!read.ok) return read;
  const { config } = read;
  return {
    ok: true,
    booklet: {
      pages: config.testBookletPages ?? DEFAULT_TEST_BOOKLET_PAGES,
      itemsPerTopic: config.testItemsPerTopic ?? DEFAULT_TEST_ITEMS_PER_TOPIC,
      passPercent: config.testPassPercent ?? config.masteryPercent,
    },
  };
}

/**
 * How the level test of a config is marked (UNI-255, D-392): its pass mark (as `readTestBooklet`), the share of a topic's
 * questions a failed test must have right for the topic not to be missed (studied, or below the start sheet), and the last
 * sheets of a missed topic that its practice takes. Every number is data of the config.
 */
export function readTestMarking(raw: unknown): { ok: true; marking: TestMarkingConfig } | { ok: false; problems: string[] } {
  const read = readLevelConfig(raw);
  if (!read.ok) return read;
  const { config } = read;
  return {
    ok: true,
    marking: {
      passPercent: config.testPassPercent ?? config.masteryPercent,
      studiedTopicPercent: config.testStudiedTopicPercent ?? DEFAULT_STUDIED_TOPIC_PERCENT,
      belowStartTopicPercent: config.testBelowStartTopicPercent ?? DEFAULT_BELOW_START_TOPIC_PERCENT,
      practiceSheetsPerTopic: config.testPracticeSheetsPerTopic ?? DEFAULT_PRACTICE_SHEETS_PER_TOPIC,
    },
  };
}

/** Maximum daily target supported by the publisher and stored workbooks. */
export const MOST_PAGES_A_DAY = 20;
