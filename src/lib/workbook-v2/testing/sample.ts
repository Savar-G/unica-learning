import { validateSnapshot, type Snapshot } from "../bank/snapshot";
import { planBook, type BuildInput } from "../build/build-book";
import { sheetItems } from "../build/items";
import type { BookItem, ColumnFace, Face, PageModel, Region } from "../contract";
import rawBook from "../fixtures/book.json";
import divisionRequest from "../fixtures/book-division.json";
import factsRequest from "../fixtures/book-facts.json";
import placesRequest from "../fixtures/book-place-value.json";
import inventedRequest from "../fixtures/book-invented-topic.json";
import inventedDraftFile from "../fixtures/draft-invented-topic.json";
import inventedSnapshot from "../fixtures/snapshot-invented-topic.json";
import divisionSnapshot from "../fixtures/snapshot-division.json";
import factsSnapshot from "../fixtures/snapshot-facts.json";
import placesSnapshot from "../fixtures/snapshot-place-value.json";
import rawSnapshot from "../fixtures/snapshot.json";
import { buildPages } from "../layout/build-pages";
import { SHAPES, type ShapeLibrary } from "../shapes";

export interface GoodBook { pages: PageModel[]; items: BookItem[] }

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
  const plan = planBook(input);
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return { pages: plan.pages, items: plan.items };
}

export const factsBook = (): GoodBook => plannedBook({ snapshot: factsSnapshot, book: factsRequest });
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
export const shortFactsBook = (template: string, count = 2): GoodBook => plannedBook(shortFactsInput(template, count));
export const divisionBook = (): GoodBook => plannedBook({ snapshot: divisionSnapshot, book: divisionRequest });
export const placesBook = (): GoodBook => plannedBook({ snapshot: placesSnapshot, book: placesRequest });
export const inventedBook = (): GoodBook => plannedBook({ snapshot: inventedSnapshot, book: inventedRequest });

export const inventedSnapshotFile = () => structuredClone(inventedSnapshot);
export const factsSnapshotFile = () => structuredClone(factsSnapshot);

export function inventedTopicSnapshot(): Snapshot {
  const result = validateSnapshot(inventedSnapshotFile());
  if (!result.ok) throw new Error(result.problems.join("\n"));
  return result.snapshot;
}

export const inventedDraft = (): Record<string, unknown> => structuredClone(inventedDraftFile);

export const goodBook = (): GoodBook => bookOf();

export function exampleSheetInput(template = "example-columns-2x3"): BuildInput {
  const snapshot = structuredClone(rawSnapshot);
  const [sheet] = snapshot.sheets;
  sheet.front.template = template;
  sheet.front.rows[1].items = 2;
  return { snapshot, book: rawBook };
}
export const exampleSheetBook = (template = "example-columns-2x3"): GoodBook => plannedBook(exampleSheetInput(template));
export const goodPages = (): PageModel[] => goodBook().pages;

export function stackOf({ face }: { face: Face }): ColumnFace {
  if (face.kind !== "column") throw new Error("not a stack");
  return face;
}

const moved = (region: Region, dx: number, dy: number): Region =>
  ({ ...region, rect: { ...region.rect, x: region.rect.x + dx, y: region.rect.y + dy }, ink: region.ink.map((ink) => ({ ...ink, rect: { ...ink.rect, x: ink.rect.x + dx, y: ink.rect.y + dy } })) });

export function smallPages(): PageModel[] {
  return goodPages().map((page) => {
    const named = (name: string): Region => {
      const found = page.regions.find((r) => r.id.endsWith(`/${name}`));
      if (!found) throw new Error(`no ${name}`);
      return found;
    };
    const qr = named("qr");
    const heading = named("heading");
    const end = heading.rect.x + 300;
    const rect = { ...heading.rect, w: 300 };
    return {
      ...page, size: { w: 434, h: 394 },
      regions: [{ ...heading, rect, ink: heading.ink.map((ink) => ({ ...ink, rect: { ...ink.rect, w: Math.min(ink.rect.w, end - ink.rect.x) } })) }, ...["label-1", "question-1", "answer-1"].map(named), moved(qr, 340 - qr.rect.x, 300 - qr.rect.y)],
    };
  });
}
