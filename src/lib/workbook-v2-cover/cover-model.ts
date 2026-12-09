// The words of a v2 book's cover (UNI-252), from data the server already has: the child's first name, the book number, the
// level, and the cover facts of the book. The cover facts are made again from the book's saved input with the code that
// planned it (planBook, then coverFactsOf), never planned again with new choices. Pure.
import { WORKBOOK_1_PACES } from "@/lib/workbook-v2/assemble/level-config";
import { coverFactsOf, type CoverFacts } from "@/lib/workbook-v2/assemble/workbook-plan";
import { planBook } from "@/lib/workbook-v2/build/build-book";
import type { CoverModel } from "@/lib/workbook-v2/render/cover";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import { readSavedInput } from "@/lib/workbook-v2-publish/replay";

/** The most bullets of the white box: the first topics of the book, in book order. */
export const MAX_BULLETS = 5;

export interface CoverInput {
  /** The child's first name, as the family typed it. */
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
  days: readonly CoverFacts["days"][number][];
}

/**
 * The words under the level on the front cover, by snapshot level name, until a level holds its own title. Level 3 is the
 * title of the approved front cover (FigJam "UNI-178 · 10 Final cover"); its 20 topics are multiplication and division.
 */
export const LEVEL_TITLES: Readonly<Record<string, string>> = { "3": "Multiplication and division" };

/** The steps of "How each day works" and the note of the plan page (FigJam "Plan-final"). */
const STEPS = [
  { title: "1. Time log", body: "Write start & finish time at top of Day 1's page." },
  { title: "2. Work in order", body: "Read the example first, show work clearly, write answers cleanly." },
  { title: "3. Scan pages", body: "Scan finished pages in the Unica app after each day." },
];
const NOTE = { lead: "Note:", body: "Stuck on a question? Get help from your personal AI tutor, Maya, anytime from your parent dashboard." };

/** "Made from Ava's placement test" for Book 1, "Made from Ava's last workbook" after it. */
export const madeFromLabel = (child: string, book: number): string =>
  book === 1 ? `Made from ${child}'s placement test` : `Made from ${child}'s last workbook`;

/** One plain sentence on where the book comes from, then the lead-in to the bullets (founder rule, 2026-12-01). */
export function madeFromParagraph(child: string, book: number, levelName: string): string {
  const first = book === 1 ? `${child}'s placement test showed where to start in ${levelLabel(levelName)}.` : `${child} finished Book ${book - 1} of ${levelLabel(levelName)}.`;
  return `${first} This workbook includes the following:`;
}

/** The distinct topic titles of the book, as stored, in book order: at most MAX_BULLETS. */
export const coverBullets = (days: CoverInput["days"]): string[] =>
  [...new Set(days.flatMap((day) => day.topics.map((topic) => topic.title)))].slice(0, MAX_BULLETS);

/** One row a day: "Day 1", each topic as "3-4 · Title" (several joined with commas), and the pages with an en dash. */
export const planRows = (days: CoverInput["days"]): CoverModel["plan"]["rows"] =>
  days.map((day) => ({ day: `Day ${day.day}`, topic: day.topics.map((t) => `${t.code} · ${t.title}`).join(", "), pages: `${day.startPage}–${day.endPage}` }));

/** "Level 3" as its lead and its digits, "Calc 1" as "Calc " and "1": the yellow line is under the digits. */
function headline(levelName: string): CoverModel["front"]["headline"] {
  const label = levelLabel(levelName);
  const cut = label.lastIndexOf(" ") + 1;
  return { lead: label.slice(0, cut), mark: label.slice(cut) };
}

/** Every word of the 4 cover pages. Throws on input that no stored book has: no name, no book number or no day. */
export function coverModel(input: CoverInput): CoverModel {
  const child = input.child.trim();
  if (!child) throw new Error("The cover needs the child's first name.");
  if (!Number.isSafeInteger(input.book) || input.book < 1) throw new Error("The cover needs the book number.");
  if (input.days.length === 0) throw new Error("The cover needs the days of the book.");
  const title = input.levelTitle?.trim();
  return {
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
      head: { day: "Day", topic: "Topic", pages: "Pages" },
      rows: planRows(input.days),
      howTitle: "How each day works",
      steps: STEPS.map((step) => ({ ...step })),
      note: { ...NOTE },
    },
  };
}

/** What the stored book says made it: `workbooks.bank_snapshot_id`, `bank_snapshot_hash`, `input_hash` and `pages_per_day`. */
export interface StoredBook { snapshotId: string; snapshotHash: string; inputHash: string; pagesPerDay: number }

export type StoredCoverFacts = { ok: true; facts: CoverFacts; levelName: string } | { ok: false; reason: string };

/**
 * The cover facts of a stored book, from its saved input (`workbooks.input_path`): the same plan of the same snapshot that
 * made the book, checked against the snapshot and input hash that the book row holds. The days follow the saved sheets:
 * each sheet that starts a day starts the next one, from Day 1.
 */
export function storedCoverFacts(raw: unknown, book: StoredBook): StoredCoverFacts {
  const saved = readSavedInput(raw);
  if (typeof saved === "string") return { ok: false, reason: `The saved input of this book cannot be read: ${saved}.` };
  const plan = planBook({ snapshot: saved.snapshot, book: saved.book });
  if (!plan.ok) return { ok: false, reason: `The saved input of this book does not plan a book: ${plan.problems.slice(0, 3).join(" ")}` };
  if (plan.snapshot.id !== book.snapshotId || plan.snapshot.hash !== book.snapshotHash) return { ok: false, reason: "The saved input of this book names another snapshot than the book row." };
  if (plan.inputHash !== book.inputHash) return { ok: false, reason: "The saved input of this book is not the input the book was made from (its hash differs)." };
  let day = 0;
  const sheets = plan.source.sheets.map((s, i) => {
    if (i === 0 || s.startsDay === true) day += 1;
    return { sheetId: s.sheet.id, attempt: s.attempt, day };
  });
  const levelName = plan.source.snapshot.level.name;
  // Minutes a page are part of the cover facts and are not printed on this cover.
  const minutesPerPage = WORKBOOK_1_PACES.find((pace) => pace.names.includes(levelName))?.config.minutesPerPage ?? 0;
  return { ok: true, facts: coverFactsOf(sheets, plan.source.snapshot, { pagesPerDay: book.pagesPerDay, minutesPerPage }), levelName };
}
