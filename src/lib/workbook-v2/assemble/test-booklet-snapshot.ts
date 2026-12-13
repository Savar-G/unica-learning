// The snapshot of the level test booklet (UNI-254, UNI-168 decision 2A): code takes the hardest approved rows of each
// topic's frozen sheets, so no new content is written. The booklet is a snapshot of its own, made from the level's: one
// item group a topic, each on a side of its own, in the order of the level. Its sheets have their own ids, so the same
// pure build gives its questions new numbers and its pages their own page ids and QR texts, and the three checks of each
// book judge it as they judge any book. Pure, with no decision on a level: the snapshot and the config's numbers decide.
import { plainCopy } from "../bank/plain";
import { validateSnapshot, validateSnapshotSide, type Snapshot, type SnapshotSheet, type SnapshotSide, type SnapshotTopic, type TemplateLibrary } from "../bank/snapshot";
import type { Side } from "../contract";
import { TEMPLATES } from "../layout/templates";
import { SHAPES, type ShapeLibrary } from "../shapes";
import type { TestBookletConfig } from "./level-config";

/**
 * The item group of one topic: the topic as the level has it, the booklet sheet it is on, its sides, the page numbers those
 * sides print (from 1) and its questions.
 */
export interface TestBookletGroup { topic: Pick<SnapshotTopic, "id" | "code" | "title">; sheetId: string; sides: Side[]; pages: number[]; items: number }

export type TestBookletSnapshot =
  | { ok: true; snapshot: unknown; sheetIds: string[]; groups: TestBookletGroup[] }
  | { ok: false; problems: string[] };

type RawSide = Record<string, unknown> & { rows: (Record<string, unknown> & { items: number })[] };
type RawSheet = Record<string, unknown> & { id: string; front: RawSide; back: RawSide };
type RawSnapshot = Record<string, unknown> & { id: string; level: Record<string, unknown>; sheets: RawSheet[] };
interface Source { sheet: SnapshotSheet; side: Side; items: number }
interface ChosenSide { source: Source; raw: RawSide }

const SIDES: readonly Side[] = ["front", "back"];
/** The fields of a side that teach or attach extra practice faces, which a test side leaves out. */
const DROPPED_SIDE_FIELDS = ["exampleSource", "authoredExample", "method", "note", "proofOnly", "presentationRecipeId", "supplementalFaces"];
const itemsOf = (side: { rows: readonly { items: number }[] }) => side.rows.reduce((n, row) => n + row.items, 0);

/** A side that tests with no help on the page: no worked example (its own or composed) and no reviewed proof. */
const tests = (side: SnapshotSide, name: Side) => !side.exampleSource && !side.authoredExample && !side.proofOnly && !side.template.sides[name].example;

/**
 * The sides of a topic to test from, hardest first: its sheets from the last, the back of each before its front. The bank
 * makes rows rise within a topic, so the later a side, the harder its rows.
 */
function sourcesOf(snapshot: Snapshot, topicId: string): Source[] {
  return [...snapshot.sheets.values()].filter((sheet) => sheet.topic.id === topicId).reverse()
    .flatMap((sheet) => [...SIDES].reverse().filter((side) => tests(sheet[side], side)).map((side) => ({ sheet, side, items: itemsOf(sheet[side]) })));
}

/**
 * A copy of a raw side that tests, for the `side` of a booklet sheet: its template and instruction, with only its last
 * (hardest) `wanted` questions. Its rows are named after the booklet side, so two sides of a sheet never share a row id.
 */
function testSide(raw: RawSide, wanted: number, side: Side): RawSide {
  const copy = Object.fromEntries(Object.entries(structuredClone(raw)).filter(([key]) => !DROPPED_SIDE_FIELDS.includes(key))) as RawSide;
  let left = wanted;
  const rows = [...copy.rows].reverse().flatMap((row) => {
    if (left <= 0) return [];
    const items = Math.min(row.items, left);
    left -= items;
    return [{ ...row, id: `${side}-${String(row.id).slice(0, 58)}`, items }];
  });
  return { ...copy, rows: rows.reverse() };
}

/**
 * Picks one valid test side for `targetSide`: first the hardest source that validly shortens to `wanted` items, then the
 * fullest shorter source that validates, then the hardest unshortened source for fixed-count templates (such as paired
 * division reviews or mixed rewrites) that cannot be shortened without breaking their template rules.
 */
function pickValidSide(
  sources: readonly Source[],
  level: RawSnapshot,
  wanted: number,
  targetSide: Side,
  libs: { shapes: ShapeLibrary; templates: TemplateLibrary; stories: Snapshot["stories"] },
): ChosenSide | null {
  const eligible = sources.filter((source) => !source.sheet[source.side].template.sides[targetSide].example);
  const rawOf = (source: Source) => level.sheets.find((s) => s.id === source.sheet.id)![source.side];
  const tryMake = (source: Source, items: number): ChosenSide | null => {
    const made = testSide(rawOf(source), items, targetSide);
    return validateSnapshotSide(made, targetSide, libs).length === 0 ? { source, raw: made } : null;
  };
  for (const source of eligible) {
    if (source.items < wanted) continue;
    const made = tryMake(source, wanted);
    if (made) return made;
  }
  const shorter = eligible.filter((s) => s.items < wanted).sort((a, b) => b.items - a.items);
  for (const source of shorter) {
    const made = tryMake(source, source.items);
    if (made) return made;
  }
  for (const source of eligible) {
    if (source.items <= wanted) continue;
    const made = tryMake(source, source.items);
    if (made) return made;
  }
  return null;
}

/** Picks the `count` sides (1 or 2) for a topic's item group on its target booklet sides, in book order (front then back). */
function chooseSides(
  sources: readonly Source[],
  level: RawSnapshot,
  own: readonly Side[],
  shares: readonly number[],
  libs: { shapes: ShapeLibrary; templates: TemplateLibrary; stories: Snapshot["stories"] },
): RawSide[] | null {
  if (own.length === 1) {
    const picked = pickValidSide(sources, level, shares[0], own[0], libs);
    return picked ? [picked.raw] : null;
  }
  // Pick the harder back side first, then a distinct front side so book order stays easier-to-harder.
  const back = pickValidSide(sources, level, shares[1], own[1], libs);
  if (!back) return null;
  const remaining = sources.filter((s) => s !== back.source);
  const front = pickValidSide(remaining, level, shares[0], own[0], libs);
  return front ? [front.raw, back.raw] : null;
}

/**
 * How the topics share the pages: each topic has a side of its own, and when the pages are more than the topics, the last
 * topics of the level (the hardest) take a whole sheet. Returns the topics of each sheet, or null when the pages cannot
 * give every topic one or two sides.
 */
export function bookletSheets<T>(topics: readonly T[], pages: number): T[][] | null {
  if (pages % 2 !== 0 || pages < topics.length || pages > 2 * topics.length) return null;
  const paired = 2 * topics.length - pages;
  return [
    ...Array.from({ length: paired / 2 }, (_, k) => [topics[2 * k], topics[2 * k + 1]]),
    ...topics.slice(paired).map((topic) => [topic]),
  ];
}

/**
 * The snapshot of the level test booklet of a level snapshot: `pages` interior pages, and for each topic an item group of
 * about `itemsPerTopic` questions from the hardest side of the topic that tests with no help. A topic alone on its sheet has
 * its questions over two sides (the larger half first). The result is the JSON of a snapshot, validated as every snapshot
 * is, so a book of it is built by `buildBook`; or every problem.
 */
export function testBookletSnapshot(raw: unknown, booklet: Pick<TestBookletConfig, "pages" | "itemsPerTopic">, shapes: ShapeLibrary = SHAPES, templates: TemplateLibrary = TEMPLATES): TestBookletSnapshot {
  const bank = validateSnapshot(raw, shapes, templates);
  if (!bank.ok) return bank;
  const plain = plainCopy("The snapshot", raw);
  if (!plain.ok) return plain;
  const level = plain.value as RawSnapshot;
  const { snapshot } = bank;
  const topics = [...new Map([...snapshot.sheets.values()].map((sheet) => [sheet.topic.id, sheet.topic])).values()];
  const layout = bookletSheets(topics, booklet.pages);
  if (!layout) return { ok: false, problems: [`The level test has ${topics.length} topics and ${booklet.pages} pages: each topic needs a page of its own, and at most two.`] };

  const problems: string[] = [];
  const groups: TestBookletGroup[] = [];
  const sheets: RawSheet[] = [];
  const bookletTopics: unknown[] = [];
  const libs = { shapes, templates, stories: snapshot.stories };
  layout.forEach((onSheet, k) => {
    const id = `test-${k + 1}`;
    const sides: RawSide[] = [];
    for (const topic of onSheet) {
      const count = 3 - onSheet.length;
      const own = SIDES.slice(sides.length, sides.length + count);
      const shares = count === 1 ? [booklet.itemsPerTopic] : [Math.ceil(booklet.itemsPerTopic / 2), Math.floor(booklet.itemsPerTopic / 2)];
      const made = chooseSides(sourcesOf(snapshot, topic.id), level, own, shares, libs);
      if (!made) {
        problems.push(`The level test has no side to test topic ${topic.code} (${JSON.stringify(topic.title)}) from: every side of it teaches with an example, is a proof, or cannot fit the booklet side.`);
        continue;
      }
      groups.push({ topic: { id: topic.id, code: topic.code, title: topic.title }, sheetId: id, sides: own, pages: own.map((side) => 2 * k + (side === "front" ? 1 : 2)), items: made.reduce((n, side) => n + itemsOf(side), 0) });
      sides.push(...made);
    }
    const [first] = onSheet;
    // The heading of both pages names the topics of the sheet; the instruction of each side is its topic's own.
    bookletTopics.push({ id, code: first.code, title: `Level test · ${onSheet.map((t) => t.code).join(" and ")}`, sheets: [id] });
    if (sides.length === 2) sheets.push({ id, firstPage: 2 * k + 1, front: sides[0], back: sides[1] });
  });
  if (problems.length > 0) return { ok: false, problems };

  // The groups of the level name its topics by their places, which the booklet does not keep.
  const ownLevel = Object.fromEntries(Object.entries(level.level).filter(([key]) => key !== "groups"));
  const made = { ...level, id: `${level.id.slice(0, 59)}-test`, level: ownLevel, topics: bookletTopics, sheets };
  const check = validateSnapshot(made, shapes, templates);
  if (!check.ok) return { ok: false, problems: check.problems.map((problem) => `The level test booklet: ${problem}`) };
  return { ok: true, snapshot: made, sheetIds: sheets.map((s) => s.id), groups };
}
