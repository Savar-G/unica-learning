// Workbook 1 before purchase. Keep the same position, pace and story inputs as the publisher.
import type { TopicRef } from "@/lib/assessment-v2";
import { readLevelConfig } from "@/lib/workbook-v2/assemble/level-config";
import { MAX_SHEETS, planBookDays, planBookVolumes, type BookSheetJson } from "@/lib/workbook-v2/assemble/plan-book";
import { levelOrder, position } from "@/lib/workbook-v2/assemble/position";
import { planWorkbook, type CoverTopic, type PhysicalBook } from "@/lib/workbook-v2/assemble/workbook-plan";
import type { Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import { DEFAULT_NEXT_BOOK_POLICY, scenarioFor } from "@/lib/workbook-v2-publish/next-book-policy";
import { itemsPerBookFor, workbookRegionForPostal } from "@/lib/workbook-v2-publish/input";

export type ReportTopic = Pick<CoverTopic, "code" | "title">;
export interface ReportStart extends ReportTopic {
  levelId: string;
  levelName: string;
  /** One-based topic position in this level's snapshot, when available. */
  index: number | null;
  total: number | null;
}

export interface Workbook1Plan {
  snapshotHash: string;
  start: ReportStart;
  region: string | null;
  scenario: string | null;
  topics: ReportTopic[];
  books: { sheets: Omit<BookSheetJson, "qr">[]; volume: NonNullable<PhysicalBook["volume"]> | null }[];
}

function firstSheetOf(snapshot: Snapshot, start: { sheetId: string } | TopicRef) {
  if ("sheetId" in start) return snapshot.sheets.get(start.sheetId);
  if (snapshot.level.id === start.levelId) return levelOrder(snapshot).find(({ topic }) => topic.code === start.topicId);
}

export function snapshotStart(snapshot: Snapshot, start: { sheetId: string } | TopicRef): ReportStart | null {
  const sheet = firstSheetOf(snapshot, start);
  if (!sheet) return null;
  const topics = [...new Set(levelOrder(snapshot).map(({ topic }) => topic.code))];
  return {
    code: sheet.topic.code, title: sheet.topic.title,
    levelId: snapshot.level.id, levelName: snapshot.level.name,
    index: topics.indexOf(sheet.topic.code) + 1, total: topics.length,
  };
}

/** The preview job can reconstruct the request with these same placeholder ids and QR texts. */
export const previewBookId = (volume: number): string => `report-preview-book-${volume}`;
export const previewQrText = (page: number): string => `report-preview/${page + 1}`;

export function planWorkbook1(input: {
  childId: string; snapshot: Snapshot; snapshotHash: string;
  start: { sheetId: string } | TopicRef; postal: string | null; interests: readonly string[];
}): Workbook1Plan | null {
  const { childId, snapshot, snapshotHash } = input;
  const firstSheet = firstSheetOf(snapshot, input.start);
  if (!firstSheet) return null;
  const start = snapshotStart(snapshot, { sheetId: firstSheet.id });
  const read = readLevelConfig(DEFAULT_NEXT_BOOK_POLICY.levelConfig(snapshot.level.name));
  const where = position({ childId, startSheetId: firstSheet.id }, [], [], [], snapshot);
  if (!start || !read.ok || !where.ok) return null;

  const { pagesPerDay, days } = read.config;
  const split = Math.floor(pagesPerDay * days / 2) > MAX_SHEETS;
  const schedule = split ? planBookVolumes(where, pagesPerDay, days) : planBookDays(where, read.config, snapshot);
  if (!schedule.ok) return null;
  const count = "books" in schedule ? schedule.books.reduce((sum, book) => sum + book.sheets.length, 0) : schedule.sheets.length;
  const region = snapshot.stories ? workbookRegionForPostal(input.postal) : undefined;
  const scenario = scenarioFor(snapshot, input.interests);
  const levelConfig = { ...read.config, maxItemsPerBook: Math.min(read.config.maxItemsPerBook, itemsPerBookFor(snapshot.level.name)) };
  const plan = planWorkbook({
    bookId: previewBookId(1), secondBookId: previewBookId(2), childId, snapshot, position: where,
    levelConfig, qrTokens: Array.from({ length: 2 * count }, (_, index) => previewQrText(index)), region, scenario,
  });
  if (!plan.ok) return null;
  const topics = new Map<string, ReportTopic>();
  const books = plan.books.map((book) => {
    for (const day of book.coverFacts.days) {
      for (const { code, title } of day.topics) topics.set(code, { code, title });
    }
    return {
      volume: book.volume ?? null,
      sheets: book.request.sheets.map(({ sheetId, attempt, startsDay }) => ({ sheetId, attempt, ...(startsDay ? { startsDay } : {}) })),
    };
  });
  return { snapshotHash, start, region: region ?? null, scenario: scenario ?? null, topics: [...topics.values()], books };
}
