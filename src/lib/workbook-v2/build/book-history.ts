import type { FieldReader } from "../bank/fields";
import { isId } from "../bank/fields";
import type { BookItem, Side } from "../contract";
import { canonicalJson } from "../hash";
import { SHAPES, type ShapeLibrary } from "../shapes";
import { questionKey } from "../shapes/shape";
import { STORY_SHAPE_ID, storyShape, type StoryQuestion } from "../shapes/story";

export interface HistoryItem { shape: string; key: string }
export interface HistoryBook { bookId: string; items: HistoryItem[] }
export interface LastAttemptItem extends HistoryItem { side: Side; rowId: string; form: string }
export interface LastAttempt { sheetId: string; attempt: number; items: LastAttemptItem[] }
export interface SeenPhrasing { question: string; phrasing: string }

export interface RankedHistoryItem extends HistoryItem { rank: number }

export type ExposureRank = number | bigint;
export const compareRank = (a: ExposureRank, b: ExposureRank): number => Number(a > b) - Number(a < b);
export const ageOf = (rank: ExposureRank | undefined): bigint => BigInt(rank ?? -1) + BigInt(1);
const nextRank = (rank: ExposureRank): ExposureRank =>
  typeof rank === "bigint" || rank === Number.MAX_SAFE_INTEGER ? BigInt(rank) + BigInt(1) : rank + 1;

export interface BookHistory {
  selection?: 2;
  exposures?: RankedHistoryItem[];
  issuedVersion?: string;
  latestIssuedBook?: number;
  childId?: string;
  books: HistoryBook[];
  lastAttempts: LastAttempt[];
  seenPhrasings: SeenPhrasing[];
}

const MOST = { books: 200, items: 10_000, text: 4096 } as const;
const SHAPE_ID = /^[a-z][a-z0-9.-]{0,63}$/;
const isName = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9-]{1,64}$/.test(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.length >= 1 && value.length <= MOST.text;
function isCanonicalJson(value: unknown): value is string {
  if (!isText(value)) return false;
  try {
    return canonicalJson(JSON.parse(value)) === value;
  } catch {
    return false;
  }
}

function listOf(r: FieldReader, place: string, fields: Record<string, unknown>, name: string, most: number): unknown[] {
  const value = fields[name];
  if (!Array.isArray(value)) r.problem(place, `${name} must be a list`);
  else if (value.length > most) r.problem(place, `${name} has ${value.length} entries and the limit is ${most}`);
  else {
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) {
        r.problem(place, `${name} must not have empty slots`);
        return [];
      }
    }
    return value;
  }
  return [];
}

function readItem(r: FieldReader, place: string, raw: unknown, last: boolean): LastAttemptItem | HistoryItem | null {
  const fields = r.object(place, raw, last ? ["shape", "key", "side", "rowId", "form"] : ["shape", "key"]);
  if (!fields) return null;
  const { shape, key, side, rowId, form } = fields;
  const validShape = typeof shape === "string" && SHAPE_ID.test(shape);
  const validKey = isCanonicalJson(key);
  if (!validShape) r.problem(place, "shape must be the id of a shape");
  if (!validKey) r.problem(place, `key must be canonical JSON of 1 to ${MOST.text} characters`);
  if (!last) return validShape && validKey ? { shape, key } : null;
  const validForm = isCanonicalJson(form);
  if (side !== "front" && side !== "back") r.problem(place, "side must be front or back");
  if (!isId(rowId)) r.problem(place, "rowId must use only small letters, digits and dashes");
  if (!validForm) r.problem(place, `form must be canonical JSON of 1 to ${MOST.text} characters`);
  const good = validShape && validKey && (side === "front" || side === "back") && isId(rowId) && validForm;
  return good ? { shape, key, side, rowId, form } : null;
}

function readBook(r: FieldReader, raw: unknown, index: number): HistoryBook | null {
  const place = `The history, book ${index + 1}`;
  const fields = r.object(place, raw, ["bookId", "items"]);
  if (!fields) return null;
  if (!isName(fields.bookId)) r.problem(place, "bookId must use only letters, digits and dashes");
  const items = listOf(r, place, fields, "items", MOST.items).map((item, i) => readItem(r, `${place}, item ${i + 1}`, item, false));
  return isName(fields.bookId) && items.every((i) => i !== null) ? { bookId: fields.bookId, items } : null;
}

function readLastAttempt(r: FieldReader, raw: unknown, index: number): LastAttempt | null {
  const place = `The history, last attempt ${index + 1}`;
  const fields = r.object(place, raw, ["sheetId", "attempt", "items"]);
  if (!fields) return null;
  if (!isId(fields.sheetId)) r.problem(place, "sheetId must use only small letters, digits and dashes");
  const attempt = r.count(place, fields, "attempt");
  const items = listOf(r, place, fields, "items", MOST.items).map((item, i) => readItem(r, `${place}, item ${i + 1}`, item, true) as LastAttemptItem | null);
  return isId(fields.sheetId) && attempt !== null && items.every((i) => i !== null) ? { sheetId: fields.sheetId, attempt, items } : null;
}

function readPhrasing(r: FieldReader, raw: unknown, index: number): SeenPhrasing | null {
  const place = `The history, seen phrasing ${index + 1}`;
  const fields = r.object(place, raw, ["question", "phrasing"]);
  if (!fields) return null;
  const { question, phrasing } = fields;
  for (const [name, value] of [["question", question], ["phrasing", phrasing]] as const) if (!isId(value)) r.problem(place, `${name} must use only small letters, digits and dashes`);
  return isId(question) && isId(phrasing) ? { question, phrasing } : null;
}

export function readHistory(r: FieldReader, raw: unknown): BookHistory | null {
  const before = r.problems.length;
  const fields = r.object("The history", raw, ["books", "lastAttempts", "seenPhrasings"], ["childId", "selection", "exposures", "issuedVersion", "latestIssuedBook"]);
  if (!fields) return null;
  if (Object.hasOwn(fields, "childId") && !isName(fields.childId)) r.problem("The history", "childId must use only letters, digits and dashes");
  const selection = fields.selection === 2 ? 2 : undefined;
  if (Object.hasOwn(fields, "selection") && (selection === undefined || !isName(fields.childId))) r.problem("The history", "selection must be 2 and needs a child id");
  if (selection === undefined && Object.hasOwn(fields, "exposures")) r.problem("The history", "exposures need selection 2");
  const issuedVersion = typeof fields.issuedVersion === "string" && /^[0-9a-f]{64}$/.test(fields.issuedVersion) ? fields.issuedVersion : undefined;
  if (Object.hasOwn(fields, "issuedVersion") && (!issuedVersion || !selection)) r.problem("The history", "issuedVersion needs selection 2 and a SHA-256 hash");
  const { latestIssuedBook } = fields;
  if (Object.hasOwn(fields, "latestIssuedBook") && (!selection || typeof latestIssuedBook !== "number" || !Number.isSafeInteger(latestIssuedBook) || latestIssuedBook < 0)) {
    r.problem("The history", "latestIssuedBook needs selection 2 and a nonnegative safe integer");
  }
  const exposures = Object.hasOwn(fields, "exposures") ? listOf(r, "The history", fields, "exposures", Number.MAX_SAFE_INTEGER).flatMap((raw, i) => {
    const place = `The history, exposure ${i + 1}`;
    const fields = r.object(place, raw, ["shape", "key", "rank"]);
    if (!fields) return [];
    const { shape, key, rank } = fields;
    const item = readItem(r, place, { shape, key }, false);
    if (typeof rank !== "number" || !Number.isSafeInteger(rank) || rank < 0) r.problem(place, "rank must be a nonnegative safe integer");
    return item && typeof rank === "number" ? [{ ...item, rank }] : [];
  }) : undefined;
  if (exposures && Array.isArray(fields.books) && fields.books.length > 0) r.problem("The history", "use exposures or books");
  if (typeof latestIssuedBook === "number" && exposures?.some(({ rank }) => rank > latestIssuedBook)) {
    r.problem("The history", "an exposure is newer than the latest issued book");
  }
  if (exposures) r.unique("exposure", exposures.map((item) => historyKey(item.shape, item.key)), "The history");
  const books = listOf(r, "The history", fields, "books", MOST.books).map((b, i) => readBook(r, b, i));
  const lastAttempts = listOf(r, "The history", fields, "lastAttempts", MOST.items).map((a, i) => readLastAttempt(r, a, i));
  const seenPhrasings = listOf(r, "The history", fields, "seenPhrasings", MOST.items).map((p, i) => readPhrasing(r, p, i));
  r.unique("book", books.map((b) => b?.bookId ?? null), "The history");
  r.unique("sheet of a last attempt", lastAttempts.map((a) => a && (selection === 2 ? `${a.sheetId}/${a.attempt}` : a.sheetId)), "The history");
  r.unique("seen phrasing", seenPhrasings.map((p) => (p ? `${p.question}/${p.phrasing}` : null)), "The history");
  if (r.problems.length > before) return null;
  return {
    ...(isName(fields.childId) ? { childId: fields.childId } : {}),
    ...(selection ? { selection } : {}),
    ...(issuedVersion ? { issuedVersion } : {}),
    ...(typeof latestIssuedBook === "number" ? { latestIssuedBook } : {}),
    ...(exposures ? { exposures } : {}),
    books: books as HistoryBook[], lastAttempts: lastAttempts as LastAttempt[], seenPhrasings: seenPhrasings as SeenPhrasing[],
  };
}

export interface SheetHistory {
  recency: ReadonlyMap<string, ExposureRank>;
  last: LastAttempt | null;
  bookWide?: boolean;
  selection?: 2;
}

export const historyKey = (shape: string, key: string): string => `${shape} ${key}`;

export function historyItems(items: readonly Pick<BookItem, "shape" | "question">[], shapes: ShapeLibrary = SHAPES): HistoryItem[] {
  return items.map(({ shape, question }) => {
    const definition = shape === STORY_SHAPE_ID ? storyShape : shapes.get(shape);
    if (!definition) throw new Error(`a book has a question of the unknown shape "${shape}"`);
    return { shape, key: questionKey(definition, question) };
  });
}

export function phrasingOf(item: Pick<BookItem, "shape" | "question">): SeenPhrasing | null {
  if (item.shape !== STORY_SHAPE_ID) return null;
  const { question, phrasing } = item.question as StoryQuestion;
  return { question, phrasing };
}

export function bookExposure(history: BookHistory) {
  const recency = new Map<string, ExposureRank>();
  const last = new Map<string, LastAttempt[]>();
  for (const attempt of history.lastAttempts) {
    const attempts = last.get(attempt.sheetId) ?? [];
    attempts.push(attempt);
    last.set(attempt.sheetId, attempts);
  }
  for (const attempts of last.values()) attempts.sort((a, b) => b.attempt - a.attempt);
  const bookWide = history.childId !== undefined;
  let place: ExposureRank = 0;
  const record = (items: Iterable<HistoryItem>) => {
    for (const { shape, key } of items) recency.set(historyKey(shape, key), place);
    place = nextRank(place);
  };
  for (const book of history.books) record(book.items);
  for (const { shape, key, rank } of history.exposures ?? []) {
    recency.set(historyKey(shape, key), rank);
    if (rank >= place) place = nextRank(rank);
  }
  if (history.latestIssuedBook && history.latestIssuedBook >= place) place = nextRank(history.latestIssuedBook);
  return {
    forSheet: (sheetId: string, attempt: number): SheetHistory => {
      const prior = last.get(sheetId)?.find((previous) => !bookWide || previous.attempt < attempt);
      return { recency, last: prior ?? null, bookWide, selection: history.selection };
    },
    afterSheet: (items: Iterable<HistoryItem>) => { if (bookWide) record(items); },
  };
}

export const sheetHistory = (history: BookHistory, sheetId: string): SheetHistory => bookExposure(history).forSheet(sheetId, Infinity);

export const seenPhrasingIds = (history: BookHistory | null): string[] => (history ? history.seenPhrasings.map((p) => `${p.question}/${p.phrasing}`) : []);
