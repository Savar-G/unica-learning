// The words of a v2 book's cover (UNI-252), from data the server already has: the child's first name, the book number, the
// level, and the cover facts of the book. The cover facts are made again from the book's saved input: the sheets and days
// as its publisher sealed them (readSealedBook), or for an input with no approval as planBook planned them, then
// coverFactsOf. Never planned again with new choices. Pure.
import { WORKBOOK_1_PACES } from "@/lib/workbook-v2/assemble/level-config";
import { LEVEL_5_PAGE_LAYOUT } from "@/lib/workbook-v2/build/book-input";
import { coverFactsOf, type CoverFacts } from "@/lib/workbook-v2/assemble/workbook-plan";
import type { CoverModel, CoverPlanRow } from "@/lib/workbook-v2/render/cover";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import type { SealedSheet } from "@/lib/workbook-v2/bank/sealed-snapshot";
import type { SavedInput } from "@/lib/workbook-v2-publish/input";
import { planStoredBook, readSavedInput } from "@/lib/workbook-v2-publish/replay";
import { readSealedBook, SEALED_INPUT_MISMATCH, SEALED_SNAPSHOT_MISMATCH } from "@/lib/workbook-v2-publish/stored-book";

/** The most bullets of the white box: the first topics of the book, in book order. */
export const MAX_BULLETS = 5;

/**
 * One day of a book as its cover prints it: its number, its topics in book order, and the page numbers printed on its
 * pages, in book order. A sheet prints its bank pages (its first page and the next), so a repeat or a book that starts
 * late in the level prints numbers that are not the places of the pages in the booklet.
 */
export interface CoverDay extends Pick<CoverFacts["days"][number], "day" | "topics"> {
  pages: readonly number[];
}

export interface CoverInput {
  /** The child's first name, as the family typed it: the cover writes it with each run of spaces as one space. */
  child: string;
  /** `workbooks.number`. */
  book: number;
  /** The level name of the snapshot, such as "3" or "Calc 1". */
  levelName: string;
  /**
   * The words under the level on the front cover, such as "Multiplication and division". No v2 snapshot or level holds a
   * title yet, so the cover takes LEVEL_TITLES, and prints the level as the dashboard names it ("Level 4") for a level
   * with no title there.
   */
  levelTitle?: string;
  days: readonly CoverDay[];
}

/**
 * The words under the level on the front cover, by snapshot level name, until a level holds its own title. Level 3 is the
 * title of the approved front cover (FigJam "UNI-178 · 10 Final cover"); its 20 topics are multiplication and division.
 * Level 5 prints "Fractions" under the book number, not the level again (founder decision, 2026-12-12).
 */
export const LEVEL_TITLES: Readonly<Record<string, string>> = { "3": "Multiplication and division", "5": "Fractions" };

/** The steps of "How each day works" and the note of the plan page (FigJam "Plan-final"). */
const STEPS = [
  { title: "1. Time log", body: "Write start & finish time at the top of each day's first page." },
  { title: "2. Work in order", body: "Read the example first, show work clearly, write answers cleanly." },
  { title: "3. Scan pages", body: "Scan finished pages in the Unica app after each day." },
];
// Maya is named as docs/facts.md ("Maya, the AI Teaching Assistant") and DESIGN.md section 54 name her: never a "tutor".
const NOTE = { lead: "Note:", body: "Stuck on a question? Maya, Unica's AI Teaching Assistant, helps you work it out, one step at a time." };

/** "Made from Ava's placement test" for Book 1, "Made from Ava's last workbook" after it. */
export const madeFromLabel = (child: string, book: number): string =>
  book === 1 ? `Made from ${child}'s placement test` : `Made from ${child}'s last workbook`;

/**
 * One plain sentence on where the book comes from, then the lead-in to the bullets (founder rule, 2026-12-01). A later book
 * says only that it follows the book before it: the cover does not know that the child finished that book.
 */
export function madeFromParagraph(child: string, book: number, levelName: string): string {
  const first = book === 1 ? `${child}'s placement test showed where to start in ${levelLabel(levelName)}.` : `This book follows Book ${book - 1} of ${levelLabel(levelName)}.`;
  return `${first} This workbook includes the following:`;
}

/**
 * The child's name as the cover prints it: composed letters (NFC) and only the first word, split at any space, tab or new
 * line. The first name field can hold a full name, and a workbook prints no last names (.design/workbooks/CONTEXT.md).
 */
export const coverName = (name: string): string => name.normalize("NFC").trim().split(/\s+/u)[0] ?? "";

/**
 * The printed page numbers of a day as runs: "1–12" for pages that follow each other, and the runs joined with ", " when
 * the day jumps, as a day with a repeat does ("41–48, 13–14").
 */
export function pageRuns(pages: readonly number[]): string {
  const runs: [number, number][] = [];
  for (const page of pages) {
    const last = runs.at(-1);
    if (last && page === last[1] + 1) last[1] = page;
    else runs.push([page, page]);
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ");
}

/** The distinct topic titles of the book, as stored, in book order: at most MAX_BULLETS. */
export const coverBullets = (days: CoverInput["days"]): string[] =>
  [...new Set(days.flatMap((day) => day.topics.map((topic) => topic.title)))].slice(0, MAX_BULLETS);

/**
 * One row a day: "Day 1", each topic as "3-4 · Title" (several joined with commas), and the printed pages as runs. `short`
 * is the same topics as their codes and the first title ("3-1 · Review up to B, 3-2, 3-3"), for a plan that needs the room.
 */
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

/** "Level 3" as its lead and its digits, "Calc 1" as "Calc " and "1": the yellow line is under the digits. */
function headline(levelName: string): CoverModel["front"]["headline"] {
  const label = levelLabel(levelName);
  const cut = label.lastIndexOf(" ") + 1;
  return { lead: label.slice(0, cut), mark: label.slice(cut) };
}

/** Every word of the 4 cover pages. Throws on input that no stored book has: no name, no book number or no day. */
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

/** The cover of a level test booklet: the child, the level, its questions and one part for each topic, with its pages. */
export interface TestBookletCoverInput {
  child: string;
  levelName: string;
  levelTitle?: string;
  /** The questions of the whole booklet. */
  items: number;
  /** The item group of each topic in booklet order: its code, title and the page numbers it prints. */
  groups: readonly { topic: { code: string; title: string }; pages: readonly number[] }[];
}

/** "How the test works" (UNI-254): one sitting with a start and finish time, no time limit and no score on the page. */
const TEST_STEPS = [
  { title: "1. Time log", body: "Write your start & finish time at the top of page 1." },
  { title: "2. Work in order", body: "Show your work in the space on each page. There is no time limit." },
  { title: "3. Scan pages", body: "Scan every page in the Unica app when you finish." },
];
const TEST_NOTE = { lead: "Note:", body: "Work on your own, without help. Your results come after you scan the pages." };

/**
 * Every word of the 4 cover pages of a level test booklet (UNI-254): the front cover is titled for the level test, and the
 * plan page lists one part for each topic, with the pages it prints. The drawing is the cover's (render/cover.ts), so each
 * text keeps its type role. Throws on input that no booklet has: no name or no part.
 */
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
  | { ok: true; snapshot: { level: { name: string }; sheets: ReadonlyMap<string, Pick<SealedSheet, "topic">> }; sheets: readonly { sheet: Pick<SealedSheet, "id" | "firstPage">; attempt: number; startsDay: boolean; practice?: boolean }[]; printedPages?: readonly number[] }
  | { ok: false; reason: string };

/**
 * The sheets of a stored book in book order, and its snapshot. A saved input with an approval was sealed by its publisher:
 * it is read as it was made, with no print rule run again, only when its snapshot, input hash and approval match the book
 * row (readSealedBook). A saved input with no approval, or an approval with no composition (no exact faces), is planned
 * again with every rule (`planStoredBook`), as before.
 */
function storedSheets(saved: SavedInput, book: StoredBook): StoredSheets {
  // An approval with a composition was checked face by face before allocation; one without (no exact faces) is planned again.
  if (saved.approval?.composition) {
    const sealed = readSealedBook(saved, book);
    return sealed.ok ? { ok: true, snapshot: sealed.book.snapshot, sheets: sealed.book.sheets } : sealed;
  }
  const plan = planStoredBook(saved);
  if (!plan.ok) return { ok: false, reason: `The saved input of this book does not plan a book: ${plan.problems.slice(0, 3).join(" ")}` };
  if (plan.snapshot.id !== book.snapshotId || plan.snapshot.hash !== book.snapshotHash) return { ok: false, reason: SEALED_SNAPSHOT_MISMATCH };
  if (plan.inputHash !== book.inputHash) return { ok: false, reason: SEALED_INPUT_MISMATCH };
  const printedPages = saved.book.pageLayout === LEVEL_5_PAGE_LAYOUT && !saved.approval ? plan.pages.map(page => page.page) : undefined;
  return { ok: true, snapshot: plan.source.snapshot, sheets: plan.source.sheets, printedPages };
}

/** What the stored book says made it: `workbooks.bank_snapshot_id`, `bank_snapshot_hash`, `input_hash` and `pages_per_day`. */
export interface StoredBook { snapshotId: string; snapshotHash: string; inputHash: string; pagesPerDay: number }

export type StoredCoverFacts = { ok: true; facts: CoverFacts; days: CoverDay[]; levelName: string } | { ok: false; reason: string };

/**
 * The cover facts of a stored book, from its saved input (`workbooks.input_path`): the same plan of the same snapshot that
 * made the book, checked against the snapshot and input hash that the book row holds. The days follow the saved sheets:
 * each sheet that starts a day starts the next one, from Day 1. `days` adds the page numbers that each day's sheets print.
 */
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
  // Minutes a page are part of the cover facts and are not printed on this cover.
  const minutesPerPage = WORKBOOK_1_PACES.find((pace) => pace.names.includes(levelName))?.config.minutesPerPage ?? 0;
  const facts = coverFactsOf(sheets, read.snapshot, { pagesPerDay: book.pagesPerDay, minutesPerPage });
  return { ok: true, facts, days: facts.days.map((d, i) => ({ day: d.day, topics: d.topics, pages: printed[i] })), levelName };
}
