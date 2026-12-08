// Synthetic full levels for the freeze tests: 20 invented topics of 10 invented sheets (200 sheets), built from the
// invented topic. Every sheet is a column-multiplication sheet with one row a side; one sheet is a sheet of word
// problems, so that the questions, scenarios and region packs travel through the freeze too. Every topic has test rows
// (TEST_ROWS) with enough distinct checked questions to be tested. All content is invented.
import { FieldReader } from "@/lib/workbook-v2/bank/fields";
import { checkedRow, readTestRows } from "@/lib/workbook-v2/bank/test-rows";
import { TEMPLATES, type PageTemplate } from "@/lib/workbook-v2/layout/templates";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { inventedDraft } from "@/lib/workbook-v2/testing/sample";
import { FULL_LEVEL } from "@/lib/workbook-v2/build/freeze-bank";
import { liveItems } from "./reviews";
import type { BankStore, SheetRow } from "./types";

type Rec = Record<string, unknown>;
const recs = (value: unknown) => value as Rec[];

/** The topic and the place in it of the sheet of word problems. */
export const STORY_AT = { topic: 2, sheet: 1 };
/** The topic and the place in it of the sheet whose back row allows only one attempt without a repeat. */
export const LOW_CAPACITY_AT = { topic: 3, sheet: 2 };
/** Limits of mul.column that allow 3 questions (14 x 2, 23 x 2, 33 x 2... see the test), so 2 places repeat on the next attempt. */
export const LOW_CAPACITY_LIMITS = {
  digits: { min: 2, max: 2 }, a: { min: 11, max: 13 }, b: { min: 2, max: 2 }, carries: { min: 0, max: 0 }, carryIntoTens: { min: 0, max: 0 },
  carryIntoHundreds: { min: 0, max: 0 }, carryIntoThousands: { min: 0, max: 0 }, product: { min: 10, max: 99 }, zeroInProduct: "never", wholeTens: "allowed",
};

export const sheetIdOf = (tag: string, topic: number, sheet: number) => `${tag}-t${topic}-s${sheet}`;

/** Templates with two places on each side: each place costs three drawings in the bank check. */
export const SMALL_TEMPLATES: ReadonlyMap<string, PageTemplate> = new Map([...TEMPLATES].map(([id, t]) => [id, {
  ...t, sides: { front: { ...t.sides.front, places: t.sides.front.places.slice(0, 2) }, back: { ...t.sides.back, places: t.sides.back.places.slice(0, 2) } },
}]));
/** The quickest freeze that still runs every check of a level once. */
export const QUICK_FREEZE = { seeds: 1, figureSamples: 0, templates: SMALL_TEMPLATES };

/** The builds-on links of the full level: topic 2 builds on topic 1, topic 8 on topic 7 and on the last topic of Level 2. */
export const LINKS: Readonly<Record<number, readonly string[]>> = { 2: ["3-1"], 8: ["3-7", "2-20"] };

const fact = (shape: string, tables: number[], second: number, result: number) => ({ shape, limits: { tables, second: { min: 0, max: second }, result: { min: 0, max: result }, order: "mixed" }, form: "number" });
const add = (table: number) => fact("fact.add", [table], 20 - table, 20);
const sub = (table: number) => fact("fact.sub", [table], table, 20);
const mul = (...tables: number[]) => fact("fact.mul", tables, 10, 100);
/**
 * The test rows of each topic of the full level (UNI-313): fact rows that no two topics share, each topic with at least 15
 * distinct checked questions, so every topic is tested whichever topics are key topics. Topic 20 has two rows.
 */
export const TEST_ROWS: Readonly<Record<number, readonly Rec[]>> = Object.fromEntries(Array.from({ length: 20 }, (_, i) => {
  const t = i + 1;
  const rows = t <= 7 ? [add(t - 1)] : t <= 14 ? [sub(t + 6)] : t <= 19 ? [mul(2 * (t - 15), 2 * (t - 15) + 1)] : [add(7), mul(10)];
  return [t, rows.map((row, r) => ({ id: `test-${t}-${r + 1}`, ...row }))];
}));

/**
 * The draft with test questions of its own: each shape test row becomes one entered row per question it gives, its
 * prompt on one line, marked with `mark` and with "?" for the box (the fonts print no box), so two levels made from the
 * full level share no test question (no two levels of a ladder may). Questions two topics of the draft share stay shared.
 */
export function withOwnPrompts(draft: Rec, mark: string): Rec {
  const copy = structuredClone(draft);
  for (const topic of recs(copy.topics).filter((one) => Array.isArray(one.test))) {
    const rows = readTestRows(new FieldReader(), "fixture", topic.test, SHAPES) ?? [];
    topic.test = rows.flatMap((row) => {
      const checked = checkedRow(row, SHAPES);
      if (!checked.ok) throw new Error(checked.problem);
      return checked.questions.map((q, k) => ({
        id: `${row.id}-${k + 1}`, prompt: `${mark}: ${q.prompt.replace(/□/g, "?").replace(/\s+/g, " ")}`, form: q.form, ...(q.lowestTerms ? { lowestTerms: true } : {}),
        entries: [{ by: "Test admin A", answer: q.boxes }, { by: "Test admin B", answer: q.boxes }],
      }));
    });
  }
  return copy;
}

/** Three groups of 6 to 8 topics in a row for a level of 18 to 24 topics (7, 13 and 20 for 20 topics); none for fewer. */
export const groupsFor = (topics: number): { keyTopic: number }[] | undefined =>
  (topics < 18 ? undefined : [Math.round(topics / 3), Math.round((2 * topics) / 3), topics].map((keyTopic) => ({ keyTopic })));

/**
 * A full level `synth-test-<tag>`: 20 topics of 10 sheets, with notes (basis) on the level, every topic and sheet, and
 * the rows, questions, scenarios and region packs of the invented draft, its 3 groups and the builds-on links of LINKS.
 * `topics` makes a level with fewer topics.
 */
export function fullLevelDraft(tag: string, { topics = FULL_LEVEL.topics }: { topics?: number } = {}): Rec {
  const base = inventedDraft();
  const [mul, , story] = recs(base.sheets);
  const oneRow = (side: Rec, items: number): Rec => ({ ...side, rows: [{ ...recs(side.rows)[0], items }] });
  const storySide = (side: Rec): Rec => {
    const row = recs(side.rows)[0];
    return { ...side, rows: [{ ...row, items: 1, limits: { questions: (row.limits as { questions: string[] }).questions.slice(0, 1) } }] };
  };
  const draftTopics: Rec[] = [];
  const sheets: Rec[] = [];
  for (let t = 1; t <= topics; t++) {
    const ids: string[] = [];
    for (let s = 1; s <= FULL_LEVEL.sheets; s++) {
      const id = sheetIdOf(tag, t, s);
      ids.push(id);
      const firstPage = 1 + 2 * ((t - 1) * FULL_LEVEL.sheets + (s - 1));
      const isStory = t === STORY_AT.topic && s === STORY_AT.sheet;
      const sheet: Rec = isStory
        ? { ...structuredClone(story), id, firstPage, front: storySide(story.front as Rec), back: storySide(story.back as Rec) }
        : { ...structuredClone(mul), id, firstPage, front: oneRow(mul.front as Rec, 2), back: oneRow(mul.back as Rec, 2), basis: { note: `Invented sheet ${t}.${s}.` } };
      if (t === LOW_CAPACITY_AT.topic && s === LOW_CAPACITY_AT.sheet) {
        const back = sheet.back as Rec;
        back.rows = [{ ...recs(back.rows)[0], id: "few-questions", limits: LOW_CAPACITY_LIMITS }];
      }
      sheets.push(sheet);
    }
    draftTopics.push({
      id: `topic-${t}`, code: `3-${t}`, title: `Invented topic ${t}`, ...(LINKS[t] ? { buildsOn: [...LINKS[t]] } : {}), ...(TEST_ROWS[t] ? { test: structuredClone(TEST_ROWS[t]) } : {}),
      sheets: ids, basis: { note: `Invented topic ${t}.` },
    });
  }
  const regionPacks = recs(base.regionPacks).map((pack) => ({
    ...pack,
    units: { ...(pack.units as Rec), mass: { one: "gram", many: "grams" } },
    clockFormat: "Test clock",
    dateFormat: "Test date",
    gradeNames: Object.fromEntries(["K", ...Array.from({ length: 12 }, (_, i) => String(i + 1))].map((grade) => [grade, `Test grade ${grade}`])),
  }));
  const groups = groupsFor(topics);
  return { ...base, regionPacks, id: `synth-full-${tag}`, level: { id: `synth-test-${tag}`, name: "3", ...(groups ? { groups } : {}) }, topics: draftTopics, sheets };
}

/**
 * A test-only draft (UNI-330) of the level `synth-test-<tag>`: the groups, topics, builds-on links and test rows of
 * fullLevelDraft, with no sheet (every topic's sheets list and the sheets list are empty) and no word problem.
 */
export function testOnlyDraft(tag: string, options: { topics?: number } = {}): Rec {
  const stories = new Set(["defaultRegion", "questions", "scenarios", "regionPacks"]);
  const draft = Object.fromEntries(Object.entries(fullLevelDraft(tag, options)).filter(([key]) => !stories.has(key)));
  return { ...draft, topics: recs(draft.topics).map((topic) => ({ ...topic, sheets: [] })), sheets: [] };
}

/** A made-up source, put in every place a draft may hold a note, so a test can look for it in the snapshot. */
export const SENTINEL = "made-up-source-b1f7: page 99 of an invented book";

/** The draft with the made-up source in the level, a topic, a sheet, a side, a row, a question, a scenario and a region pack. */
export function withSentinelNotes(draft: Rec): Rec {
  const copy = structuredClone(draft);
  const note = (one: Rec) => Object.assign(one, { basis: { source: SENTINEL } });
  note(copy);
  for (const topic of recs(copy.topics)) note(topic);
  for (const sheet of recs(copy.sheets)) {
    note(sheet);
    for (const side of [sheet.front, sheet.back] as Rec[]) {
      note(side);
      for (const row of recs(side.rows)) note(row);
    }
  }
  for (const list of ["questions", "scenarios", "regionPacks"]) for (const one of recs(copy[list])) note(one);
  return copy;
}

/** Approves the current revision of every item of the level that is not retired. */
export async function approveAll(store: BankStore, levelId: string, reviewer = "Test reviewer"): Promise<number> {
  const items = liveItems(await store.readLevel(levelId));
  // The store directly: reviewItem reads the whole level for each review, and its rules have tests of their own.
  for (const item of items) {
    const added = await store.addReview({ level_id: levelId, item_kind: item.kind, item_key: item.key, revision: item.revision, reviewer, decision: "approved", comment: null });
    if (!added.ok) throw new Error(added.problem);
  }
  return items.length;
}

/** Changes one sheet of the working copy directly (as an admin edit would, with no draft checks), as a new revision. */
export async function editSheet(store: BankStore, levelId: string, sheetId: string, change: (content: Rec) => void): Promise<void> {
  const rows = await store.readLevel(levelId);
  const sheet = rows.sheets.find((s) => s.sheet_id === sheetId);
  if (!rows.level || !sheet) throw new Error(`no sheet ${sheetId}`);
  const content = structuredClone(sheet.content) as Rec;
  change(content);
  const written = await store.writeLevel({
    expected: rows.version, level: rows.level, topics: [], questions: [], scenarios: [], regionPacks: [],
    sheets: [{ ...sheet, content: content as SheetRow["content"], revision: sheet.revision + 1, status: "draft" }],
  });
  if (!written.ok) throw new Error(written.problem);
}
