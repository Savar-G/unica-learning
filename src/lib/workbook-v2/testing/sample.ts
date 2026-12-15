// The example book of the fixtures, for tests.
import { validateSnapshot, type Snapshot } from "../bank/snapshot";
import { planBook, type BuildInput } from "../build/build-book";
import { sheetItems } from "../build/items";
import { EXAMPLE_WORKING_STORIES, type BookItem, type ColumnFace, type Face, type PageModel, type Region } from "../contract";
import rawBook from "../fixtures/book.json";
import divisionRequest from "../fixtures/book-division.json";
import factsRequest from "../fixtures/book-facts.json";
import placesRequest from "../fixtures/book-place-value.json";
import inventedRequest from "../fixtures/book-invented-topic.json";
import inventedDraftFile from "../fixtures/draft-invented-topic.json";
import inventedSnapshot from "../fixtures/snapshot-invented-topic.json";
import divisionSnapshot from "../fixtures/snapshot-division.json";
import factsSnapshot from "../fixtures/snapshot-facts.json";
import { currentFactsSnapshot } from "./current-facts-snapshot";
import placesSnapshot from "../fixtures/snapshot-place-value.json";
import rawSnapshot from "../fixtures/snapshot.json";
import { buildPages } from "../layout/build-pages";
import { SHAPES, type ShapeLibrary } from "../shapes";

export interface GoodBook { pages: PageModel[]; items: BookItem[] }

/** The pages and items of the example book, with no check of them, when it has other shapes or another child. */
export function bookOf({ shapes = SHAPES, childId = rawBook.childId }: { shapes?: ShapeLibrary; childId?: string } = {}): GoodBook {
  const result = validateSnapshot(structuredClone(rawSnapshot), shapes);
  if (!result.ok) throw new Error(result.problems.join("\n"));
  const [request] = rawBook.sheets;
  const sheet = result.snapshot.sheets.get(request.sheetId);
  if (!sheet) throw new Error("no sheet");
  const items = sheetItems(sheet, childId, request.attempt);
  const built = buildPages([{ sheet, levelName: result.snapshot.level.name, attempt: request.attempt, qr: request.qr, items }]);
  if (!built.ok) throw new Error(built.problems.join("\n"));
  return { pages: built.pages, items };
}

function plannedBook(input: BuildInput): GoodBook {
  const plan = planBook(input, undefined, undefined, { legacyContent: true });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return { pages: plan.pages, items: plan.items };
}

/** The example book of facts, equations with a blank inside and sequences. */
export const factsBook = (): GoodBook => plannedBook({ snapshot: factsSnapshot, book: factsRequest });
/** The input of the first sheet of the example book of facts with `count` mixed facts on each side, in `template`. */
export function shortFactsInput(template: string, count = 2): BuildInput {
  const snapshot = structuredClone(factsSnapshot);
  const [sheet] = snapshot.sheets;
  for (const side of [sheet.front, sheet.back]) {
    side.template = template;
    side.rows.shift();
    side.rows.length = 1;
    side.rows[0].items = count;
  }
  return { snapshot, book: { ...factsRequest, sheets: [factsRequest.sheets[0]] } };
}
/** The first sheet of the example book of facts with `count` mixed facts on each side, in `template`: a short page. */
export const shortFactsBook = (template: string, count = 2): GoodBook => plannedBook(shortFactsInput(template, count));
/** The example book of divisions, in lines and in brackets. */
export const divisionBook = (): GoodBook => plannedBook({ snapshot: divisionSnapshot, book: divisionRequest });
/** The example book of place value, with both templates of fields. */
export const placesBook = (): GoodBook => plannedBook({ snapshot: placesSnapshot, book: placesRequest });
/** The example book of the invented topic: a sheet of stacks that starts a day, with the time log, and a sheet of bar models. */
export const inventedBook = (): GoodBook => plannedBook({ snapshot: inventedSnapshot, book: inventedRequest });

export const inventedSnapshotFile = () => structuredClone(inventedSnapshot);
/** Shared workbook rules (2026-12-13): the first story page has space for its distinct worked story. */
export function inventedStoryOpener() {
  const snapshot = inventedSnapshotFile();
  const story = snapshot.sheets.find(sheet => sheet.id === "story-problems-1")!;
  story.front.template = EXAMPLE_WORKING_STORIES;
  Object.assign(story.front, { authoredExample: {
    equation: "28 × 1/2 = 14", explanation: "Multiply the whole amount by the fraction.",
  } });
  return snapshot;
}
/**
 * The facts level for a new book. A new book prints each exercise once across the book and skips × 1, so its sheets use
 * the large practice pool of the current facts fixture (rules: .design/decisions.md, "Rules for every workbook, every level").
 */
export const factsSnapshotFile = () => structuredClone(currentFactsSnapshot);

/** The checked snapshot of the invented topic: three invented sheets in one topic, for tests of results and position. */
export function inventedTopicSnapshot(): Snapshot {
  const result = validateSnapshot(inventedSnapshotFile());
  if (!result.ok) throw new Error(result.problems.join("\n"));
  return result.snapshot;
}

/** A copy of the draft of the invented topic, with its notes: what the freeze and the bank import read. */
export const inventedDraft = (): Record<string, unknown> => structuredClone(inventedDraftFile);

export const goodBook = (): GoodBook => bookOf();

/** The input of the example book with an example sheet on its first page: the worked example on top, then 6 stacks. */
export function exampleSheetInput(template = "example-columns-2x3"): BuildInput {
  const snapshot = structuredClone(rawSnapshot);
  const [sheet] = snapshot.sheets;
  sheet.front.template = template;
  sheet.front.rows[1].items = 2;
  return { snapshot, book: rawBook };
}
/** The example book with an example sheet on its first page: the worked example on top, then 6 stacks (product spec 16.3). */
export const exampleSheetBook = (template = "example-columns-2x3"): GoodBook => plannedBook(exampleSheetInput(template));
/** Shared workbook rules (2026-12-13): the opener has a worked Solution. A practice side may carry the note. */
export function notePracticeInput(note?: Record<string, unknown>): BuildInput {
  const snapshot = structuredClone(rawSnapshot);
  const [{ front, back }] = snapshot.sheets;
  for (const side of [front, back]) for (const row of side.rows) row.items = 3;
  if (note) Object.assign(back, { note });
  return { snapshot, book: rawBook };
}
export const goodPages = (): PageModel[] => goodBook().pages;

/** The stack of a question, for tests of a book that prints nothing else. */
export function stackOf({ face }: { face: Face }): ColumnFace {
  if (face.kind !== "column") throw new Error("not a stack");
  return face;
}

const moved = (region: Region, dx: number, dy: number): Region =>
  ({ ...region, rect: { ...region.rect, x: region.rect.x + dx, y: region.rect.y + dy }, ink: region.ink.map((ink) => ({ ...ink, rect: { ...ink.rect, x: ink.rect.x + dx, y: ink.rect.y + dy } })) });

/** A corner of each example page: its heading, one question and its QR code. Drawing takes a fifth of the time. */
export function smallPages(): PageModel[] {
  return goodPages().map((page) => {
    const named = (name: string): Region => {
      const found = page.regions.find((r) => r.id.endsWith(`/${name}`));
      if (!found) throw new Error(`no ${name}`);
      return found;
    };
    const qr = named("qr");
    const heading = named("heading");
    // The heading ends 300 points from its left, and so does its title.
    const end = heading.rect.x + 300;
    const rect = { ...heading.rect, w: 300 };
    return {
      ...page, size: { w: 434, h: 394 },
      regions: [{ ...heading, rect, ink: heading.ink.map((ink) => ({ ...ink, rect: { ...ink.rect, w: Math.min(ink.rect.w, end - ink.rect.x) } })) }, ...["label-1", "question-1", "answer-1"].map(named), moved(qr, 340 - qr.rect.x, 300 - qr.rect.y)],
    };
  });
}
