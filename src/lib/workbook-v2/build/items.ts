// Turns the rows of a sheet into the questions of one child. The seed is the child, the sheet and the attempt. With the
// history of the child, a question that the child has not seen comes first, then one seen longest ago; a question of the
// last attempt prints in its swapped form when its limits allow it, and a side does not print in the order of last time.
import { MIXED_REWRITE_TEMPLATE, type BookItem, type Side } from "../contract";
import { identityExerciseProblem, lcmPairKey, printedExerciseKey, printedExerciseKeys, rewritePairKey } from "../checks/content-rules";
import { canonicalJson, pick, seedFrom } from "../hash";
import { MIXED_REWRITE_ROWS } from "../layout/mixed-rewrite-review";
import type { SnapshotRow, SnapshotSheet, SnapshotSide } from "../bank/snapshot";
import type { Item, Shape } from "../shapes";
import { skipCount } from "../shapes/skip-count";
import { questionKey, type ShapeSpace } from "../shapes/shape";
import { compareRank, historyKey, type ExposureRank, phrasingOf, type LastAttempt, type SheetHistory } from "./book-history";
import { exercisesOnSide, isHeldFrom, NoEligibleQuestion, ShortRow, type HeldQuestions, type RowQuestion } from "./held-questions";
import { chooseQuestions, NOTHING_SEEN, type AskedRow, type SeenBefore } from "./row-questions";

const SIDES: readonly Side[] = ["front", "back"];

/**
 * How often a place asks for a question that the sheet does not have yet. A sheet has few places, so when a row has more
 * questions than that, most tries succeed; a row that has none left uses one again.
 */
const TRIES = 500;
/** Spaces up to this size are scanned exhaustively when history is present so an unseen or oldest-seen item is never missed. */
const EXHAUSTIVE_LIMIT = 20_000;

/** The seed of one place of a row, and of each next try for that place. */
export const itemSeed = (sheetSeed: string, side: Side, rowId: string, place: number, attempt: number): string => seedFrom(sheetSeed, side, rowId, place, attempt);

type RowItem = Omit<BookItem, "number" | "id">;

/** The questions that a sheet, a side of it and a row of the side have. */
type Used = readonly [sheet: Set<string>, side: Set<string>, row: Set<string>];

const keyOf = (shape: Shape, question: unknown): string => `${shape.id} ${questionKey(shape, question)}`;

/** The questions that a sheet has met of some limits so far, to know when there is no other. */
interface Met { keys: Set<string>; count: number | null }

/**
 * How much a question of a shape with no list is avoided for what the child saw: 0 when unseen, and more the more recent
 * its last book. `weight` is more than any penalty, so one more use on the sheet always counts more.
 */
interface Penalty { of(key: string): number; weight: number }
const NO_PENALTY: Penalty = { of: () => 0, weight: 1 };

function penaltyOf(history: SheetHistory | null): Penalty {
  if (!history || history.recency.size === 0) return NO_PENALTY;
  const ranks = new Map([...new Set(history.recency.values())].sort(compareRank).map((r, i) => [r, i + 1]));
  return { of: (key) => ranks.get(history.recency.get(key) ?? -1) ?? 0, weight: ranks.size + 1 };
}

/**
 * One question of a shape with no list: one that the sheet does not have; when the row has none left, one that the side
 * does not have, and then one that the row does not have. It asks again and again. When it has met every question that
 * the limits allow, it knows how little used the best one is, and stops there: more tries would give the same question.
 */
function nextItem({ shape, limits }: SnapshotRow, seedOf: (attempt: number) => string, used: Used, met: Met, penalty: Penalty, allows?: AskedRow["allows"]): Item<unknown> {
  /** How many of the sheet, the side and the row have a question (one that the row has, all three have), then how recently the child saw it. */
  const uses = (key: string) => used.filter((on) => on.has(key)).length * penalty.weight + penalty.of(key);
  const ask = (attempt: number) => {
    const item = shape.generate(limits, seedOf(attempt));
    const key = keyOf(shape, item.question);
    met.keys.add(key);
    return { item, uses: !allows || allows(item.question) ? uses(key) : Infinity };
  };
  /** How little used a question of the row can be: 0 until all of them are met. */
  const least = () => {
    met.count ??= shape.count(limits);
    return met.keys.size < met.count ? 0 : Math.min(...[...met.keys].map(uses));
  };
  let best = ask(0);
  for (let attempt = 1; best.uses > 0 && attempt < TRIES && best.uses > least(); attempt++) {
    const next = ask(attempt);
    if (next.uses < best.uses) best = next;
  }
  if (!Number.isFinite(best.uses)) throw new Error("no eligible question in the generated row");
  return best.item;
}

function gcd(a: number, b: number): number {
  let [x, y] = [a, b];
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

function coprimeStride(seed: string, total: number): number {
  if (total <= 1) return 1;
  let stride = 1 + pick(seedFrom(seed, "stride"), total - 1);
  while (gcd(stride, total) !== 1) stride = stride + 1 < total ? stride + 1 : 1;
  return stride;
}

/**
 * History-aware selection on a non-listed shape with indexed space access: walks distinct indices with a deterministic
 * coprime stride so unseen items (score 0) are found immediately and small spaces always find the exact oldest-seen item.
 */
function nextSpaceItem(
  shape: Shape,
  space: ShapeSpace<unknown>,
  seed: string,
  used: Used,
  penalty: Penalty,
  historySize: number,
  allows?: AskedRow["allows"],
): Item<unknown> {
  const uses = (key: string) => used.filter((on) => on.has(key)).length * penalty.weight + penalty.of(key);
  const total = space.count;
  const start = pick(seed, total);
  const stride = coprimeStride(seed, total);
  const limit = allows || total <= EXHAUSTIVE_LIMIT ? total : Math.min(total, historySize + used[0].size + 1);
  let index = start;
  let best: { item: Item<unknown>; uses: number } | null = null;
  for (let k = 0; k < limit; k++) {
    const item = space.at(index, seed);
    if (!allows || allows(item.question)) {
      const score = uses(keyOf(shape, item.question));
      if (score === 0) return item;
      if (!best || score < best.uses) best = { item, uses: score };
    }
    index = (index + stride) % total;
  }
  if (!best) throw new NoEligibleQuestion("no eligible question in the indexed row");
  return best.item;
}

function triedItems(row: SnapshotRow, seedOf: AskedRow["seedOf"], sheetUsed: Set<string>, sideUsed: Set<string>, met: Met, penalty: Penalty, history: SheetHistory | null, phrasings?: string[], allows?: AskedRow["allows"], take?: (question: unknown) => void): Item<unknown>[] {
  const used: Used = [sheetUsed, sideUsed, new Set()];
  const hasIndex = row.shape.id !== skipCount.id || history?.selection === 2;
  const space = hasIndex && (allows || history?.bookWide || penalty !== NO_PENALTY) ? row.shape.space?.(row.limits) : undefined;
  return Array.from({ length: row.items }, (_, place) => {
    const { question, answer } = space
      ? nextSpaceItem(row.shape, space, seedOf(place, 0), used, penalty, history?.recency.size ?? 0, allows)
      : nextItem(row, (attempt) => seedOf(place, attempt), used, met, penalty, allows);
    take?.(question);
    for (const on of used) on.add(keyOf(row.shape, question));
    const phrasing = phrasings && phrasingOf({ shape: row.shape.id, question });
    if (phrasing && phrasings) {
      const id = `${phrasing.question}/${phrasing.phrasing}`;
      if (!phrasings.includes(id)) phrasings.push(id);
    }
    return { question, answer };
  });
}

/** The questions of the rows of a side, in the order of the bank. */
interface SideRow { row: SnapshotRow; asked: AskedRow; items: Item<unknown>[] }

/**
 * What the rows of a table shape need of a history: the keys of that shape, the last questions of each row, and
 * whether this attempt is a repeat.
 */
function seenOf(sides: readonly SideRow[][], history: SheetHistory | null, attempt: number): SeenBefore {
  if (!history) return NOTHING_SEEN;
  const rows = sides.flat();
  const { shape } = rows[0].row;
  const prefix = historyKey(shape.id, "");
  const recency = new Map<string, ExposureRank>();
  const usesPrintedKeys = rows.some(({ row, asked }) => row.shape !== asked.shape);
  const printedByForm = new Map<string, string>();
  if (usesPrintedKeys || (history.bookWide && shape.list)) {
    for (const { row, asked } of rows) for (const question of shape.list?.(row.limits) ??
      shape.orderedRuns?.(row.limits, row.items)?.flat() ?? []) {
      const key = questionKey(shape, question);
      const printed = questionKey(asked.shape, question);
      if (usesPrintedKeys) printedByForm.set(canonicalJson(question), printed);
      const rank = history.recency.get(historyKey(shape.id, key));
      if (rank !== undefined && compareRank(rank, recency.get(printed) ?? -1) > 0) recency.set(printed, rank);
    }
  } else {
    for (const [key, rank] of history.recency) if (key.startsWith(prefix)) recency.set(key.slice(prefix.length), rank);
  }
  const lastOfRow = new Map<string, string[]>();
  const priorKeys = new Set<string>();
  const sideOf = new Map(sides.flatMap((own, index) => own.map(({ row }) => [row.id, SIDES[index]] as const)));
  for (const item of history.last?.items ?? []) {
    if (item.shape !== shape.id) continue;
    const key = usesPrintedKeys ? printedByForm.get(item.form) : item.key;
    if (key === undefined) continue;
    priorKeys.add(key);
    if (history.selection === 2 && sideOf.get(item.rowId) !== item.side) continue;
    const prior = lastOfRow.get(item.rowId) ?? [];
    prior.push(key);
    lastOfRow.set(item.rowId, prior);
  }
  return { recency, lastOfRow, priorKeys, repeat: history.bookWide || attempt >= 2, bookWide: history.bookWide, selection: history.selection };
}

const isOrdered = ({ shape, limits, items }: SnapshotRow): boolean =>
  shape.alwaysOrdered === true || (shape.orderedRuns?.(limits, items) ?? null) !== null;

/**
 * A question of the last attempt prints in its swapped form (7 × 5 for 5 × 7) when the limits of its row allow that form,
 * the last attempt did not print that form too, and the sheet does not print it yet. A row in order keeps the order of
 * its table. The rows of a shape with a list have their printed forms from `chooseQuestions` already, which chooses the
 * runs of a later side with them.
 */
function swapRepeats(rows: Record<Side, SideRow[]>, last: LastAttempt, recency?: ReadonlyMap<string, ExposureRank>): void {
  const before = new Set(last.items.map((item) => historyKey(item.shape, item.key)));
  const all = SIDES.flatMap((side) => rows[side]);
  const onSheet = new Set(all.flatMap(({ row, items }) => items.map((item) => keyOf(row.shape, item.question))));
  for (const one of all) {
    const { shape, limits } = one.row;
    if (!shape.swapped || shape.list || isOrdered(one.row)) continue;
    one.items = one.items.map((item) => {
      const key = keyOf(shape, item.question);
      const turned = before.has(key) ? shape.swapped?.(item.question, limits) : null;
      if (!turned?.inLimits) return item;
      const swapped = keyOf(shape, turned.question);
      if (before.has(swapped) || onSheet.has(swapped) || (recency?.get(swapped) ?? -1) > (recency?.get(key) ?? -1)) return item;
      onSheet.add(swapped);
      return { question: turned.question, answer: shape.answer(turned.question) };
    });
  }
}

/** A row of one sheet of a book. */
export interface RowPlace { sheet: SnapshotSheet; attempt: number; side: Side; row: SnapshotRow }

/**
 * Whether a row may ask a question under the content rules of new books: `isUsed` says which printed exercises the book
 * has already, and `held` keeps some for other rows. The plan of a book and its repeat check both decide with this.
 */
export function mayAsk({ sheet, attempt, side, row: { id, shape } }: RowPlace, question: unknown, isUsed: (key: string) => boolean, held: readonly HeldQuestions[] = []): boolean {
  const prompts = exercisesOnSide(sheet, side, shape, question);
  return prompts !== null && !prompts.some(isUsed) && !isHeldFrom(held, { id: sheet.id, attempt }, side, id, prompts);
}

/** Under those rules, the table selector knows a question by its printed exercise. The authored row and membership checks stay intact. */
const askedByPrint = (shape: Shape): Shape => ({ ...shape, identity: question => printedExerciseKey(shape.face(question), shape.id, question) });

function askedRows(sheet: SnapshotSheet, seed: string): Record<Side, SideRow[]> {
  const rowsOf = (side: Side): SideRow[] => sheet[side].rows.map((row) => ({
    row, items: [], asked: { id: row.id, shape: row.shape, limits: row.limits, items: row.items, seedOf: (place, attempt) => itemSeed(seed, side, row.id, place, attempt) },
  }));
  return { front: rowsOf("front"), back: rowsOf("back") };
}

export const isRewrite = (row: SnapshotRow) => row.shape.id === "frac.rewrite" || row.shape.id === "frac.rewrite-three";

const usesTable = (row: SnapshotRow): boolean => Boolean(row.shape.list) || isOrdered(row);

function chooseTableQuestions(rows: Record<Side, SideRow[]>, history: SheetHistory | null, attempt: number, take?: (shape: Shape, question: unknown) => void, separateRewrites = false): void {
  const inTable = (one: SideRow) => usesTable(one.row) && (!separateRewrites || !isRewrite(one.row));
  const all = SIDES.flatMap((side) => rows[side]);
  const listed = [...new Map(all.filter(inTable).map(({ row }) => [row.shape.id, row.shape])).values()];
  for (const shape of listed) {
    const own = SIDES.map((side) => rows[side].filter(one => one.row.shape.id === shape.id && inTable(one)));
    const chosen = chooseQuestions(own.map((side) => side.map(({ asked }) => asked)), seenOf(own, history, attempt));
    for (const one of own.flat()) one.items = (chosen.get(one.asked) ?? []).map((question) => {
      take?.(shape, question);
      return { question, answer: shape.answer(question) };
    });
  }
}

export interface FixedTableQuestion { side: Side; rowId: string; place: number; question: unknown }

/** Whether a row of a sheet may ask a question, in a book on the content rules of new books. */
export type RowAllows = (side: Side, row: SnapshotRow, question: unknown) => boolean;

/**
 * The listed or ordered rows under the saved selection rule, before any reordering of equal-difficulty mixed questions.
 * With `allows`, each question is known by its printed exercise, and the rewrites are left out: the plan chooses them apart.
 */
export function listedQuestions(sheet: SnapshotSheet, childId: string, attempt: number, history: SheetHistory,
  fixed: readonly FixedTableQuestion[] = [], allows?: RowAllows) {
  const rows = askedRows(sheet, seedFrom(childId, sheet.id, attempt));
  if (allows) for (const side of SIDES) for (const { row, asked } of rows[side]) {
    asked.allows = question => allows(side, row, question);
    if (usesTable(row)) asked.shape = askedByPrint(row.shape);
  }
  if (fixed.length) for (const side of SIDES) for (const { asked } of rows[side]) {
    const own = fixed.filter(question => question.side === side && question.rowId === asked.id);
    if (own.length) asked.fixed = new Map(own.map(({ place, question }) => [place, question]));
  }
  chooseTableQuestions(rows, history, attempt, undefined, !!allows);
  return SIDES.flatMap((side) => rows[side].filter(({ row }) => usesTable(row) && !(allows && isRewrite(row))).map(({ row, asked, items }) => ({
    side, row, keys: items.map(({ question }) => keyOf(asked.shape, question)),
  })));
}

/** The key and the history of the questions of one table shape as `listedQuestions` with `allows` knows them. */
export const printedKey = (shape: Shape, question: unknown): string => historyKey(shape.id, questionKey(askedByPrint(shape), question));
export function printedHistory(sheet: SnapshotSheet, shapeId: string, attempt: number, history: SheetHistory): SheetHistory {
  const rows = askedRows(sheet, "");
  const own = SIDES.map(side => rows[side].filter(({ row }) => row.shape.id === shapeId && usesTable(row)));
  for (const { row, asked } of own.flat()) asked.shape = askedByPrint(row.shape);
  const { recency } = seenOf(own, history, attempt);
  const forms = new Map(own.flat().flatMap(({ row: { shape, limits, items } }) =>
    (shape.list?.(limits) ?? shape.orderedRuns?.(limits, items)?.flat() ?? []).map(question => [canonicalJson(question), questionKey(askedByPrint(shape), question)] as const)));
  return { ...history, recency: new Map([...recency].map(([key, rank]) => [historyKey(shapeId, key), rank])),
    last: history.last && { ...history.last, items: history.last.items.map(item =>
      item.shape === shapeId ? { ...item, key: forms.get(item.form) ?? item.key } : item) } };
}

/** The choices that the child has not seen, or else those seen longest ago. */
function freshest(shape: Shape, choices: unknown[], history: SheetHistory | null): unknown[] {
  if (!history?.recency.size) return choices;
  const rankOf = (question: unknown): ExposureRank => history.recency.get(keyOf(shape, question)) ?? -1;
  const oldest = choices.map(rankOf).reduce((a, b) => compareRank(b, a) < 0 ? b : a);
  return choices.filter(question => compareRank(rankOf(question), oldest) === 0);
}

/** The questions that the other rows of a sheet have so far. */
const questionsBeside = (rows: Record<Side, SideRow[]>, short: SideRow): RowQuestion[] => SIDES.flatMap(side => rows[side].filter(one => one !== short)
  .flatMap(({ row, items }) => items.map(({ question }) => ({ side, rowId: row.id, shape: row.shape.id, question, face: row.shape.face(question) }))));

function chooseRewrites(sheet: SnapshotSheet, side: Side, rows: SideRow[], take: (shape: Shape, question: unknown) => void, history: SheetHistory | null, beside: (one: SideRow) => RowQuestion[]) {
  const linked = sheet[side].template.id === MIXED_REWRITE_TEMPLATE
    ? rows.filter(one => one.row.shape.id === "lcm.pair").flatMap(({ row, items }) => items.map(item => lcmPairKey(row.shape.face(item.question))))
    : [];
  for (const one of rows.filter(one => isRewrite(one.row))) {
    const { row, asked, items } = one;
    const candidates = row.shape.list!(row.limits);
    for (let index = 0; index < row.items; index++) {
      const required = row.shape.id === "frac.rewrite" ? linked.shift() : undefined;
      const choices = candidates.filter(question => asked.allows?.(question) &&
        (required === undefined || required === rewritePairKey(row.shape.face(question))));
      // A linked rewrite needs the LCM that its own page asks, so questions kept from earlier sheets would not help it.
      if (choices.length === 0 && required) throw new Error(`row "${row.id}" has no distinct rewrite for LCM ${required}`);
      if (choices.length === 0) throw new ShortRow(`row "${row.id}" has no distinct rewrite`, side, row, items.map(({ question }) => question), beside(one));
      const fresh = freshest(row.shape, choices, history);
      const question = fresh[pick(asked.seedOf(index, 0), fresh.length)];
      take(row.shape, question);
      items.push({ question, answer: row.shape.answer(question) });
    }
  }
}

function sheetRows(sheet: SnapshotSheet, seed: string, attempt: number, history: SheetHistory | null, phrasings?: string[], bookKeys?: ReadonlySet<string>, banIdentities = false, held?: readonly HeldQuestions[]): Record<Side, SideRow[]> {
  const rows = askedRows(sheet, seed);
  const local = new Set<string>();
  const take = bookKeys && ((shape: Shape, question: unknown) => {
    for (const key of printedExerciseKeys(shape.face(question), shape.id, question)) local.add(key);
  });
  if (bookKeys || banIdentities) for (const side of SIDES) for (const { row, asked } of rows[side]) {
    asked.allows = bookKeys
      ? question => mayAsk({ sheet, attempt, side, row }, question, key => local.has(key) || bookKeys.has(key), held)
      : question => !identityExerciseProblem(row.shape.face(question), false);
    if (bookKeys && usesTable(row)) asked.shape = askedByPrint(row.shape);
  }
  chooseTableQuestions(rows, history, attempt, take, !!bookKeys);
  if (take) {
    const linkedBack = sheet.back.template.id === MIXED_REWRITE_TEMPLATE;
    const rewriteOrder = linkedBack ? [...SIDES].reverse() : SIDES;
    for (const side of rewriteOrder) chooseRewrites(sheet, side, rows[side], take, history, one => questionsBeside(rows, one));
  }
  const sheetUsed = new Set<string>();
  const metOf = new Map<string, Met>();
  const penalty = penaltyOf(history);
  for (const side of SIDES) {
    const sideUsed = new Set<string>();
    for (const one of rows[side].filter(({ row }) => !usesTable(row))) {
      const { shape, limits } = one.row;
      const key = `${shape.id} ${canonicalJson(limits)}`;
      const met = metOf.get(key) ?? { keys: new Set(), count: null };
      metOf.set(key, met);
      const taken: unknown[] = [];
      try {
        one.items = triedItems(one.row, one.asked.seedOf, sheetUsed, sideUsed, met, penalty, history, phrasings, one.asked.allows,
          take && (question => { taken.push(question); take(shape, question); }));
      } catch (error) {
        if (!bookKeys) throw error;
        const message = `row "${one.row.id}": ${error instanceof Error ? error.message : String(error)}`;
        throw error instanceof NoEligibleQuestion ? new ShortRow(message, side, one.row, taken, questionsBeside(rows, one)) : new Error(message);
      }
    }
  }
  if (!bookKeys && history?.last) swapRepeats(rows, history.last, history.bookWide ? history.recency : undefined);
  return rows;
}

/**
 * Easy to hard down the side: the difficulty decides the order and questions of two rows may mix. Questions of equal
 * difficulty keep the row order of the bank (the sort is stable). Scores compare only inside one shape, so only rows of
 * one shape in sequence mix. Authored row order keeps each row together, sorting mixed questions within it. A split
 * row and its immediately following `-large` half sort together.
 * A row in order keeps its own sequence in either mode. Each item names its row.
 */
function sideItems(sheetId: string, side: Side, rows: readonly SideRow[], lastForms: readonly string[] | null,
  rowOrder: SnapshotSide["rowOrder"], linkedRewrites: boolean): RowItem[] {
  const runs: { items: RowItem[]; ordered: boolean }[] = [];
  for (const { row, items: questions } of rows) {
    const { shape } = row;
    // The first rewrites follow the order of the LCM prompts, even when other rewrites have lower denominators.
    const linked = linkedRewrites && MIXED_REWRITE_ROWS.some(entry => entry.shape === shape.id);
    const ordered = linked || isOrdered(row);
    const items = questions.map(({ question, answer }): RowItem => ({
      sheetId, side, rowId: row.id, shape: shape.id, shapeVersion: shape.version, question, answer,
      face: shape.face(question), steps: shape.steps(question), difficulty: shape.difficulty(question),
    }));
    const run = runs.at(-1);
    if ((!rowOrder || row.id === run?.items[0].rowId + "-large") && run && !run.ordered && !ordered && run.items[0].shape === shape.id) run.items.push(...items);
    else runs.push({ items, ordered });
  }
  const sorted = runs.map(({ items, ordered }) => ({ ordered, items: ordered ? items : items.sort((a, b) => a.difficulty - b.difficulty) }));
  return lastForms ? newOrder(sorted, lastForms) : sorted.flatMap(({ items }) => items);
}

const formsOf = (items: readonly RowItem[]): string[] => items.map((item) => canonicalJson(item.question));

/**
 * A side that would print exactly the questions of the last attempt in the same order changes the order: in the first
 * group of questions of one row with equal difficulty that can change, the first question goes to the end of the group.
 * The order from easy to hard stays. A side whose questions all differ in difficulty keeps its one order.
 */
function newOrder(runs: readonly { items: RowItem[]; ordered: boolean }[], lastForms: readonly string[]): RowItem[] {
  const items = runs.flatMap((run) => run.items);
  const same = (forms: readonly string[]) => forms.length === lastForms.length && forms.every((form, i) => form === lastForms[i]);
  if (items.length < 2 || !same(formsOf(items))) return items;
  for (const [r, run] of runs.entries()) {
    if (run.ordered) continue;
    for (let start = 0; start < run.items.length;) {
      let end = start + 1;
      while (end < run.items.length && run.items[end].rowId === run.items[start].rowId && run.items[end].difficulty === run.items[start].difficulty) end++;
      const group = run.items.slice(start, end);
      const turned = [...group.slice(1), group[0]];
      if (group.length > 1 && formsOf(turned).join("\n") !== formsOf(group).join("\n")) {
        const changed = [...run.items.slice(0, start), ...turned, ...run.items.slice(end)];
        return runs.flatMap((other, i) => (i === r ? changed : other.items));
      }
      start = end;
    }
  }
  return items;
}

/**
 * The questions of one sheet, with the answers of the first computation (checks/printed-answers.ts has the second). With
 * no history, they are the same as before histories were known.
 */
export function sheetItems(sheet: SnapshotSheet, childId: string, attempt: number, history: SheetHistory | null = null, phrasings?: string[], bookKeys?: ReadonlySet<string>, banIdentities = false, held?: readonly HeldQuestions[]): BookItem[] {
  const rows = sheetRows(sheet, seedFrom(childId, sheet.id, attempt), attempt, history, phrasings, bookKeys, banIdentities, held);
  const lastForms = (side: Side) => history?.last?.items.filter((item) => item.side === side).map((item) => item.form) ?? null;
  return SIDES.flatMap((side) =>
    sideItems(sheet.id, side, rows[side], lastForms(side), sheet[side].rowOrder,
      !!bookKeys && sheet[side].template.id === MIXED_REWRITE_TEMPLATE).map((item, i) => ({ ...item, id: `${sheet.id}/${attempt}/${side}/${i + 1}`, number: i + 1 })));
}

/** The rows of a sheet with a question that the row, an earlier row of the side or the front side has too. A book with them is built. */
export function repeatNotices(sheet: SnapshotSheet, items: readonly BookItem[]): string[] {
  const notices: string[] = [];
  const front = new Set<string>();
  for (const side of SIDES) {
    const onSide = new Set<string>();
    for (const row of sheet[side].rows) {
      const keys = items.filter((item) => item.side === side && item.rowId === row.id).map((item) => keyOf(row.shape, item.question));
      const tell = (others: ReadonlySet<string>, what: string, inRow = false) => {
        const twice = keys.filter((key, i) => others.has(key) || (inRow && keys.indexOf(key) < i)).length;
        if (twice > 0) notices.push(`Sheet "${sheet.id}", ${side} side, row "${row.id}": ${twice} ${twice === 1 ? "question is" : "questions are"} ${what}.`);
      };
      tell(onSide, "on this side more than once", true);
      if (side === "back") tell(front, "on the front side too");
      for (const key of keys) (side === "front" ? [onSide, front] : [onSide]).forEach((on) => on.add(key));
    }
  }
  return notices;
}
