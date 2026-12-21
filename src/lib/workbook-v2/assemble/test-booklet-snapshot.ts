import { plainCopy } from "../bank/plain";
import { validateSnapshot, validateSnapshotSide, type Snapshot, type SnapshotSheet, type SnapshotSide, type SnapshotTopic, type TemplateLibrary } from "../bank/snapshot";
import type { Side } from "../contract";
import { TEMPLATES } from "../layout/templates";
import { SHAPES, type ShapeLibrary } from "../shapes";
import type { TestBookletConfig } from "./level-config";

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
const DROPPED_SIDE_FIELDS = ["exampleSource", "authoredExample", "method", "note", "proofOnly", "presentationRecipeId", "supplementalFaces", "setQuestions"];
const itemsOf = (side: { rows: readonly { items: number }[] }) => side.rows.reduce((n, row) => n + row.items, 0);

const tests = (side: SnapshotSide, name: Side) => !side.exampleSource && !side.authoredExample && !side.proofOnly && !side.template.sides[name].example;

function sourcesOf(snapshot: Snapshot, topicId: string): Source[] {
  return [...snapshot.sheets.values()].filter((sheet) => sheet.topic.id === topicId).reverse()
    .flatMap((sheet) => [...SIDES].reverse().filter((side) => tests(sheet[side], side)).map((side) => ({ sheet, side, items: itemsOf(sheet[side]) })));
}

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
  const back = pickValidSide(sources, level, shares[1], own[1], libs);
  if (!back) return null;
  const remaining = sources.filter((s) => s !== back.source);
  const front = pickValidSide(remaining, level, shares[0], own[0], libs);
  return front ? [front.raw, back.raw] : null;
}

export function bookletSheets<T>(topics: readonly T[], pages: number): T[][] | null {
  if (pages % 2 !== 0 || pages < topics.length || pages > 2 * topics.length) return null;
  const paired = 2 * topics.length - pages;
  return [
    ...Array.from({ length: paired / 2 }, (_, k) => [topics[2 * k], topics[2 * k + 1]]),
    ...topics.slice(paired).map((topic) => [topic]),
  ];
}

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
    bookletTopics.push({ id, code: first.code, title: `Level test · ${onSheet.map((t) => t.code).join(" and ")}`, sheets: [id] });
    if (sides.length === 2) sheets.push({ id, firstPage: 2 * k + 1, front: sides[0], back: sides[1] });
  });
  if (problems.length > 0) return { ok: false, problems };

  const ownLevel = Object.fromEntries(Object.entries(level.level).filter(([key]) => key !== "groups"));
  const made = { ...level, id: `${level.id.slice(0, 59)}-test`, level: ownLevel, topics: bookletTopics, sheets };
  const check = validateSnapshot(made, shapes, templates);
  if (!check.ok) return { ok: false, problems: check.problems.map((problem) => `The level test booklet: ${problem}`) };
  return { ok: true, snapshot: made, sheetIds: sheets.map((s) => s.id), groups };
}
