import { WORKBOOK_1_PACES } from "@/lib/workbook-v2/assemble/level-config";
import { LEVEL_5_PAGE_LAYOUT } from "@/lib/workbook-v2/build/book-input";
import { coverFactsOf, type CoverFacts } from "@/lib/workbook-v2/assemble/workbook-plan";
import type { CoverModel, CoverPlanRow } from "@/lib/workbook-v2/render/cover";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import type { SealedSheet } from "@/lib/workbook-v2/bank/sealed-snapshot";
import type { SavedInput } from "@/lib/workbook-v2-publish/input";
import { planStoredBook, readSavedInput } from "@/lib/workbook-v2-publish/replay";
import { readSealedBook, SEALED_INPUT_MISMATCH, SEALED_SNAPSHOT_MISMATCH } from "@/lib/workbook-v2-publish/stored-book";

export const MAX_BULLETS = 5;

export interface CoverDay extends Pick<CoverFacts["days"][number], "day" | "topics"> {
  pages: readonly number[];
}

export interface CoverInput {
  child: string;
  book: number;
  levelName: string;
  levelTitle?: string;
  days: readonly CoverDay[];
}

export const LEVEL_TITLES: Readonly<Record<string, string>> = { "3": "Multiplication and division", "5": "Fractions" };

const STEPS = [
  { title: "1. Time log", body: "Write start & finish time at the top of each day's first page." },
  { title: "2. Work in order", body: "Read the example first, show work clearly, write answers cleanly." },
  { title: "3. Scan pages", body: "Scan finished pages in the Unica app after each day." },
];
const NOTE = { lead: "Note:", body: "Stuck on a question? Maya, Unica's AI Teaching Assistant, helps you work it out, one step at a time." };

export const madeFromLabel = (child: string, book: number): string =>
  book === 1 ? `Made from ${child}'s placement test` : `Made from ${child}'s last workbook`;

export function madeFromParagraph(child: string, book: number, levelName: string): string {
  const first = book === 1 ? `${child}'s placement test showed where to start in ${levelLabel(levelName)}.` : `This book follows Book ${book - 1} of ${levelLabel(levelName)}.`;
  return `${first} This workbook includes the following:`;
}

export const coverName = (name: string): string => name.normalize("NFC").trim().split(/\s+/u)[0] ?? "";

export function pageRuns(pages: readonly number[]): string {
  const runs: [number, number][] = [];
  for (const page of pages) {
    const last = runs.at(-1);
    if (last && page === last[1] + 1) last[1] = page;
    else runs.push([page, page]);
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ");
}

export const coverBullets = (days: CoverInput["days"]): string[] =>
  [...new Set(days.flatMap((day) => day.topics.map((topic) => topic.title)))].slice(0, MAX_BULLETS);

export const planRows = (days: CoverInput["days"]): CoverPlanRow[] =>
  days.map((day) => {
    const [first, ...more] = day.topics;
    return {
      day: `Day ${day.day}`,
      topic: day.topics.map((t) => `${t.code} · ${t.title}`).join(", "),
      short: [`${first.code} · ${first.title}`, ...more.map((t) => t.code)].join(", "),
      pages: pageRuns(day.pages),
    };
  });

function headline(levelName: string): CoverModel["front"]["headline"] {
  const label = levelLabel(levelName);
  const cut = label.lastIndexOf(" ") + 1;
  return { lead: label.slice(0, cut), mark: label.slice(cut) };
}

export function coverModel(input: CoverInput): CoverModel {
  const child = coverName(input.child);
  if (!child) throw new Error("The cover needs the child's first name.");
  if (!Number.isSafeInteger(input.book) || input.book < 1) throw new Error("The cover needs the book number.");
  if (input.days.length === 0) throw new Error("The cover needs the days of the book.");
  if (input.days.some((day) => day.topics.length === 0 || day.pages.length === 0)) throw new Error("The cover needs the topics and pages of each day.");
  const title = input.levelTitle?.trim();
  return {
    child,
    front: {
      brand: "Unica Learning",
      headline: headline(input.levelName),
      book: `Book ${input.book}`,
      topic: title || LEVEL_TITLES[input.levelName] || levelLabel(input.levelName),
      label: madeFromLabel(child, input.book),
      paragraph: madeFromParagraph(child, input.book, input.levelName),
      bullets: coverBullets(input.days),
    },
    plan: {
      title: `${input.days.length}-day workbook plan`,
      continued: `${input.days.length}-day workbook plan, continued`,
      head: { day: "Day", topic: "Topic", pages: "Pages" },
      rows: planRows(input.days),
      howTitle: "How each day works",
      steps: STEPS.map((step) => ({ ...step })),
      note: { ...NOTE },
    },
  };
}

export interface TestBookletCoverInput {
  child: string;
  levelName: string;
  levelTitle?: string;
  items: number;
  groups: readonly { topic: { code: string; title: string }; pages: readonly number[] }[];
}

const TEST_STEPS = [
  { title: "1. Time log", body: "Write your start & finish time at the top of page 1." },
  { title: "2. Work in order", body: "Show your work in the space on each page. There is no time limit." },
  { title: "3. Scan pages", body: "Scan every page in the Unica app when you finish." },
];
const TEST_NOTE = { lead: "Note:", body: "Work on your own, without help. Your results come after you scan the pages." };

export function testBookletCoverModel(input: TestBookletCoverInput): CoverModel {
  const child = coverName(input.child);
  if (!child) throw new Error("The cover needs the child's first name.");
  if (input.groups.length === 0 || input.groups.some((g) => g.pages.length === 0)) throw new Error("The cover needs the parts of the test and their pages.");
  const label = levelLabel(input.levelName);
  const parts = input.groups.length;
  return {
    child,
    front: {
      brand: "Unica Learning",
      headline: headline(input.levelName),
      book: "Level test",
      topic: input.levelTitle?.trim() || LEVEL_TITLES[input.levelName] || label,
      label: `${child}'s level test`,
      paragraph: `${child} is ready for the ${label} level test. This test checks each of its topics:`,
      bullets: [`${parts} parts, one for each topic`, `${input.items} questions in all`, "Start and finish time on page 1", "No time limit and no score on the page"],
    },
    plan: {
      title: `${parts}-part level test`,
      continued: `${parts}-part level test, continued`,
      head: { day: "Part", topic: "Topic", pages: "Pages" },
      rows: input.groups.map(({ topic, pages }, i) => ({ day: `${i + 1}`, topic: `${topic.code} · ${topic.title}`, short: `${topic.code} · ${topic.title}`, pages: pageRuns(pages) })),
      howTitle: "How the test works",
      steps: TEST_STEPS.map((step) => ({ ...step })),
      note: { ...TEST_NOTE },
    },
  };
}

type StoredSheets =
  | { ok: true; snapshot: { level: { name: string }; sheets: ReadonlyMap<string, Pick<SealedSheet, "topic">> }; sheets: readonly { sheet: Pick<SealedSheet, "id" | "firstPage">; attempt: number; startsDay: boolean; practice?: boolean }[]; printedPages?: readonly number[]; defaultRegion?: string }
  | { ok: false; reason: string };

function storedSheets(saved: SavedInput, book: StoredBook): StoredSheets {
  if (saved.approval?.composition) {
    const sealed = readSealedBook(saved, book);
    return sealed.ok ? { ok: true, snapshot: sealed.book.snapshot, sheets: sealed.book.sheets } : sealed;
  }
  const plan = planStoredBook(saved);
  if (!plan.ok) return { ok: false, reason: `The saved input of this book does not plan a book: ${plan.problems.slice(0, 3).join(" ")}` };
  if (plan.snapshot.id !== book.snapshotId || plan.snapshot.hash !== book.snapshotHash) return { ok: false, reason: SEALED_SNAPSHOT_MISMATCH };
  if (plan.inputHash !== book.inputHash) return { ok: false, reason: SEALED_INPUT_MISMATCH };
  const printedPages = saved.book.pageLayout === LEVEL_5_PAGE_LAYOUT && !saved.approval ? plan.pages.map(page => page.page) : undefined;
  return { ok: true, snapshot: plan.source.snapshot, sheets: plan.source.sheets, printedPages, defaultRegion: plan.source.snapshot.stories?.defaultRegion };
}

export interface StoredBook { snapshotId: string; snapshotHash: string; inputHash: string; pagesPerDay: number }

export type StoredCoverFacts = { ok: true; facts: CoverFacts; days: CoverDay[]; levelName: string } | { ok: false; reason: string };

export function storedCoverFacts(raw: unknown, book: StoredBook): StoredCoverFacts {
  const saved = readSavedInput(raw);
  if (typeof saved === "string") return { ok: false, reason: `The saved input of this book cannot be read: ${saved}.` };
  const read = storedSheets(saved, book);
  if (!read.ok) return read;
  let day = 0;
  const printed: number[][] = [];
  const sheets = read.sheets.map((s, i) => {
    if (i === 0 || s.startsDay === true) {
      day += 1;
      printed.push([]);
    }
    const pages = read.printedPages?.slice(2 * i, 2 * i + 2) ?? [s.sheet.firstPage, s.sheet.firstPage + 1];
    printed[day - 1].push(...pages);
    return { sheetId: s.sheet.id, attempt: s.attempt, day, ...(s.practice ? { reason: "practice" as const } : {}) };
  });
  const levelName = read.snapshot.level.name;
  const minutesPerPage = WORKBOOK_1_PACES.find((pace) => pace.names.includes(levelName))?.config.minutesPerPage ?? 0;
  const facts = coverFactsOf(sheets, read.snapshot, { pagesPerDay: book.pagesPerDay, minutesPerPage },
    saved.book.region ?? read.defaultRegion);
  return { ok: true, facts, days: facts.days.map((d, i) => ({ day: d.day, topics: d.topics, pages: printed[i] })), levelName };
}
