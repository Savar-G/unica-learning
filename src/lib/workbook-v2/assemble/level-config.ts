import { FieldReader } from "../bank/fields";
import { plainCopy } from "../bank/plain";
import type { ResultConfig } from "../results/sheet-results";
import { MOST_PAGES_A_DAY } from "./most-pages-a-day";

export { MOST_PAGES_A_DAY };

export const DEFAULT_DAYS = 10;
export const DEFAULT_ITEMS_PER_BOOK = 2000;

export interface LevelConfig extends ResultConfig {
  pagesPerDay: number;
  minutesPerPage: number;
  days?: number;
  maxItemsPerBook?: number;
  testBookletPages?: number;
  testItemsPerTopic?: number;
  testPassPercent?: number;
  testStudiedTopicPercent?: number;
  testBelowStartTopicPercent?: number;
  testPracticeSheetsPerTopic?: number;
}

type TestBookletFields = "testBookletPages" | "testItemsPerTopic" | "testPassPercent" | "testStudiedTopicPercent" | "testBelowStartTopicPercent" | "testPracticeSheetsPerTopic";
const TEST_BOOKLET_FIELDS: readonly TestBookletFields[] = [
  "testBookletPages", "testItemsPerTopic", "testPassPercent", "testStudiedTopicPercent", "testBelowStartTopicPercent", "testPracticeSheetsPerTopic",
];

export type ReadLevelConfig = Required<Omit<LevelConfig, TestBookletFields>> & Pick<LevelConfig, TestBookletFields>;

export const DEFAULT_TEST_BOOKLET_PAGES = 20;
export const DEFAULT_TEST_ITEMS_PER_TOPIC = 5;
export const MOST_TEST_ITEMS_PER_TOPIC = 20;

export const DEFAULT_STUDIED_TOPIC_PERCENT = 80;
export const DEFAULT_BELOW_START_TOPIC_PERCENT = 60;
export const DEFAULT_PRACTICE_SHEETS_PER_TOPIC = 2;
export const MOST_PRACTICE_SHEETS_PER_TOPIC = 5;

export interface TestBookletConfig { pages: number; itemsPerTopic: number; passPercent: number }

export interface TestMarkingConfig { passPercent: number; studiedTopicPercent: number; belowStartTopicPercent: number; practiceSheetsPerTopic: number }

export const WORKBOOK_1_PACES: readonly { names: readonly string[]; config: LevelConfig }[] = [
  { names: ["1", "2", "3", "4", "6"], config: { pagesPerDay: 9, minutesPerPage: 2, masteryPercent: 90 } },
  { names: ["5"], config: { pagesPerDay: 10, minutesPerPage: 2, masteryPercent: 90 } },
  { names: ["7", "8", "9"], config: { pagesPerDay: 7, minutesPerPage: 3, masteryPercent: 80 } },
  { names: ["10"], config: { pagesPerDay: 5, minutesPerPage: 4, masteryPercent: 80 } },
  { names: ["11", "12", "Calc 1", "Calc 2"], config: { pagesPerDay: 5, minutesPerPage: 6, masteryPercent: 80 } },
];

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
