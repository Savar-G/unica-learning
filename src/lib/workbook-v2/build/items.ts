import type { BookItem, Side } from "../contract";
import { canonicalJson, pick, seedFrom } from "../hash";
import { practicePrompt, similarPracticePrompts } from "../checks/practice-quality";
import { practiceCopiesSolution, practiceVariety, varietyPrompt } from "../checks/practice-variety";
import type { SnapshotRow, SnapshotSheet, SnapshotSide } from "../bank/snapshot";
import type { Item, Shape } from "../shapes";
import { skipCount } from "../shapes/skip-count";
import { questionKey, type ShapeSpace } from "../shapes/shape";
import { compareRank, historyKey, type ExposureRank, phrasingOf, type LastAttempt, type SheetHistory } from "./book-history";
import { chooseQuestions, NOTHING_SEEN, type AskedRow, type SeenBefore } from "./row-questions";

const SIDES: readonly Side[] = ["front", "back"];

const TRIES = 500;
const EXHAUSTIVE_LIMIT = 20_000;

export const itemSeed = (sheetSeed: string, side: Side, rowId: string, place: number, attempt: number): string => seedFrom(sheetSeed, side, rowId, place, attempt);

type RowItem = Omit<BookItem, "number" | "id">;

type Used = readonly [sheet: Set<string>, side: Set<string>, row: Set<string>];

const keyOf = (shape: Shape, question: unknown): string => `${shape.id} ${questionKey(shape, question)}`;

interface Met { keys: Set<string>; count: number | null }

interface Penalty { of(key: string): number; weight: number }
const NO_PENALTY: Penalty = { of: () => 0, weight: 1 };

function penaltyOf(history: SheetHistory | null): Penalty {
  if (!history || history.recency.size === 0) return NO_PENALTY;
  const ranks = new Map([...new Set(history.recency.values())].sort(compareRank).map((r, i) => [r, i + 1]));
  return { of: (key) => ranks.get(history.recency.get(key) ?? -1) ?? 0, weight: ranks.size + 1 };
}

function nextItem({ shape, limits }: SnapshotRow, seedOf: (attempt: number) => string, used: Used, met: Met, penalty: Penalty): Item<unknown> {
  const uses = (key: string) => used.filter((on) => on.has(key)).length * penalty.weight + penalty.of(key);
  const ask = (attempt: number) => {
    const item = shape.generate(limits, seedOf(attempt));
    const key = keyOf(shape, item.question);
    met.keys.add(key);
    return { item, uses: uses(key) };
  };
  const least = () => {
    met.count ??= shape.count(limits);
    return met.keys.size < met.count ? 0 : Math.min(...[...met.keys].map(uses));
  };
  let best = ask(0);
  for (let attempt = 1; best.uses > 0 && attempt < TRIES && best.uses > least(); attempt++) {
    const next = ask(attempt);
    if (next.uses < best.uses) best = next;
  }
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

function nextSpaceItem(
  shape: Shape,
  space: ShapeSpace<unknown>,
  seed: string,
  used: Used,
  penalty: Penalty,
  historySize: number,
): Item<unknown> {
  const uses = (key: string) => used.filter((on) => on.has(key)).length * penalty.weight + penalty.of(key);
  const total = space.count;
  const start = pick(seed, total);
  const stride = coprimeStride(seed, total);
  const limit = total <= EXHAUSTIVE_LIMIT ? total : Math.min(total, historySize + used[0].size + 1);
  let index = start;
  let best: { item: Item<unknown>; uses: number } | null = null;
  for (let k = 0; k < limit; k++) {
    const item = space.at(index, seed);
    const score = uses(keyOf(shape, item.question));
    if (score === 0) return item;
    if (!best || score < best.uses) best = { item, uses: score };
    index = (index + stride) % total;
  }
  return best!.item;
}

function triedItems(row: SnapshotRow, seedOf: AskedRow["seedOf"], sheetUsed: Set<string>, sideUsed: Set<string>, met: Met, penalty: Penalty, history: SheetHistory | null, phrasings?: string[]): Item<unknown>[] {
  const used: Used = [sheetUsed, sideUsed, new Set()];
  const hasIndex = row.shape.id !== skipCount.id || history?.selection === 2;
  const space = hasIndex && (history?.bookWide || penalty !== NO_PENALTY) ? row.shape.space?.(row.limits) : undefined;
  return Array.from({ length: row.items }, (_, place) => {
    const { question, answer } = space
      ? nextSpaceItem(row.shape, space, seedOf(place, 0), used, penalty, history?.recency.size ?? 0)
      : nextItem(row, (attempt) => seedOf(place, attempt), used, met, penalty);
    for (const on of used) on.add(keyOf(row.shape, question));
    const phrasing = phrasings && phrasingOf({ shape: row.shape.id, question });
    if (phrasing && phrasings) {
      const id = `${phrasing.question}/${phrasing.phrasing}`;
      if (!phrasings.includes(id)) phrasings.push(id);
    }
    return { question, answer };
  });
}

interface SideRow { row: SnapshotRow; asked: AskedRow; items: Item<unknown>[] }

function seenOf(sides: readonly SideRow[][], history: SheetHistory | null, attempt: number): SeenBefore {
  if (!history) return NOTHING_SEEN;
  const rows = sides.flat();
  const { shape } = rows[0].row;
  const prefix = historyKey(shape.id, "");
  const recency = new Map<string, ExposureRank>();
  if (history.bookWide && shape.list) {
    for (const { row } of rows) for (const question of row.shape.list?.(row.limits) ?? []) {
      const key = questionKey(shape, question);
      const rank = history.recency.get(historyKey(shape.id, key));
      if (rank !== undefined) recency.set(key, rank);
    }
  } else {
    for (const [key, rank] of history.recency) if (key.startsWith(prefix)) recency.set(key.slice(prefix.length), rank);
  }
  const lastOfRow = new Map<string, string[]>();
  const priorKeys = new Set<string>();
  const sideOf = new Map(sides.flatMap((own, index) => own.map(({ row }) => [row.id, SIDES[index]] as const)));
  for (const item of history.last?.items ?? []) {
    if (item.shape !== shape.id) continue;
    priorKeys.add(item.key);
    if (history.selection === 2 && sideOf.get(item.rowId) !== item.side) continue;
    const prior = lastOfRow.get(item.rowId) ?? [];
    prior.push(item.key);
    lastOfRow.set(item.rowId, prior);
  }
  return { recency, lastOfRow, priorKeys, repeat: history.bookWide || attempt >= 2, bookWide: history.bookWide, selection: history.selection };
}

const isOrdered = ({ shape, limits, items }: SnapshotRow): boolean =>
  shape.alwaysOrdered === true || (shape.orderedRuns?.(limits, items) ?? null) !== null;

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

function askedRows(sheet: SnapshotSheet, seed: string): Record<Side, SideRow[]> {
  const rowsOf = (side: Side): SideRow[] => sheet[side].rows.map((row) => ({
    row, items: [], asked: { id: row.id, shape: row.shape, limits: row.limits, items: row.items, variedPractice: sheet[side].variedPractice, seedOf: (place, attempt) => itemSeed(seed, side, row.id, place, attempt) },
  }));
  return { front: rowsOf("front"), back: rowsOf("back") };
}

const usesTable = (row: SnapshotRow): boolean => Boolean(row.shape.list) || isOrdered(row);

function chooseTableQuestions(rows: Record<Side, SideRow[]>, history: SheetHistory | null, attempt: number): void {
  const all = SIDES.flatMap((side) => rows[side]);
  const listed = [...new Map(all.filter(({ row }) => usesTable(row)).map(({ row }) => [row.shape.id, row.shape])).values()];
  for (const shape of listed) {
    const own = SIDES.map((side) => rows[side].filter(({ row }) => row.shape.id === shape.id && usesTable(row)));
    const chosen = chooseQuestions(own.map((side) => side.map(({ asked }) => asked)), seenOf(own, history, attempt));
    for (const one of own.flat()) one.items = (chosen.get(one.asked) ?? []).map((question) => ({ question, answer: shape.answer(question) }));
  }
}

export interface FixedTableQuestion { side: Side; rowId: string; place: number; question: unknown }

export function listedQuestions(sheet: SnapshotSheet, childId: string, attempt: number, history: SheetHistory,
  fixed: readonly FixedTableQuestion[] = []) {
  const rows = askedRows(sheet, seedFrom(childId, sheet.id, attempt));
  if (fixed.length) for (const side of SIDES) for (const { asked } of rows[side]) {
    const own = fixed.filter(question => question.side === side && question.rowId === asked.id);
    if (own.length) asked.fixed = new Map(own.map(({ place, question }) => [place, question]));
  }
  chooseTableQuestions(rows, history, attempt);
  return SIDES.flatMap((side) => rows[side].filter(({ row }) => usesTable(row)).map(({ row, items }) => ({
    side, row, keys: items.map(({ question }) => keyOf(row.shape, question)),
  })));
}

function sheetRows(sheet: SnapshotSheet, seed: string, attempt: number, history: SheetHistory | null, phrasings?: string[]): Record<Side, SideRow[]> {
  const rows = askedRows(sheet, seed);
  chooseTableQuestions(rows, history, attempt);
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
      one.items = triedItems(one.row, one.asked.seedOf, sheetUsed, sideUsed, met, penalty, history, phrasings);
    }
  }
  if (history?.last) swapRepeats(rows, history.last, history.bookWide ? history.recency : undefined);
  return rows;
}

function sideItems(sheetId: string, side: Side, rows: readonly SideRow[], lastForms: readonly string[] | null, rowOrder: SnapshotSide["rowOrder"]): RowItem[] {
  const runs: { items: RowItem[]; ordered: boolean }[] = [];
  for (const { row, items: questions } of rows) {
    const { shape } = row;
    const ordered = isOrdered(row);
    const items = questions.map(({ question, answer }): RowItem => ({
      sheetId, side, rowId: row.id, shape: shape.id, shapeVersion: shape.version, question, answer,
      face: shape.face(question), steps: shape.steps(question), difficulty: shape.difficulty(question),
    }));
    const run = runs.at(-1);
    if (!rowOrder && run && !run.ordered && !ordered && run.items[0].shape === shape.id) run.items.push(...items);
    else runs.push({ items, ordered });
  }
  const sorted = runs.map(({ items, ordered }) => ({ ordered, items: ordered ? items : items.sort((a, b) => a.difficulty - b.difficulty) }));
  return lastForms ? newOrder(sorted, lastForms) : sorted.flatMap(({ items }) => items);
}

const formsOf = (items: readonly RowItem[]): string[] => items.map((item) => canonicalJson(item.question));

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

function variedTableSide(sheet: SnapshotSheet, side: Side, items: readonly BookItem[],
  history: SheetHistory | null, last: readonly string[] | null, seed: string): RowItem[] | null {
  const rows = askedRows(sheet, seed)[side];
  if (rows.some(({ row }) => !row.shape.list || isOrdered(row))) return null;
  const shapes = new Map(rows.map(({ row }) => [row.shape.id, row.shape]));
  const used = new Set<string>();
  let past = 0;
  for (const item of items) {
    const shape = shapes.get(item.shape);
    if (!shape) continue;
    const key = keyOf(shape, item.question);
    if (item.side !== side) used.add(key);
    else if (history?.recency.has(key)) past++;
  }
  const slots = rows.flatMap(({ row, asked, items: output }) => {
    const { shape, limits } = row;
    const available = shape.list!(limits).flatMap(question => {
      const key = keyOf(shape, question);
      if (used.has(key)) return [];
      const face = shape.face(question);
      return practiceCopiesSolution(face, sheet[side].authoredExample) ? [] : [{ question, key, prompt: varietyPrompt(face) }];
    });
    const start = available.length ? pick(asked.seedOf(0, 3), available.length) : 0;
    const choices = [...available.slice(start), ...available.slice(0, start)];
    const recency = (key: string) => history?.recency.get(key);
    choices.sort((a, b) => compareRank(recency(a.key) ?? -1, recency(b.key) ?? -1));
    return Array.from({ length: row.items }, () => ({ shape, choices, output }));
  });
  const prompts: (string | string[])[] = [];
  let remaining = 12_000;
  function fill(index: number, repeatsLeft: number): RowItem[] | null {
    if (index === slots.length) {
      const sideRows = sideItems(sheet.id, side, rows, last, sheet[side].rowOrder);
      return practiceVariety(sideRows.map(({ face }) => varietyPrompt(face))).length === 0 ? sideRows : null;
    }
    const { shape, choices, output } = slots[index];
    for (const { question, key, prompt } of choices) {
      if (--remaining < 0) return null;
      const seen = Number(history?.recency.has(key) ?? false);
      if (used.has(key) || seen > repeatsLeft) continue;
      prompts.push(prompt);
      const compatible = practiceVariety(prompts).every(({ rule }) => rule === "counting-pattern");
      if (compatible) {
        used.add(key);
        output.push({ question, answer: shape.answer(question) });
        const found = fill(index + 1, repeatsLeft - seen);
        if (found) return found;
        used.delete(key);
        output.pop();
      }
      prompts.pop();
    }
    return null;
  }
  return fill(0, past);
}

export function sheetItems(sheet: SnapshotSheet, childId: string, attempt: number, history: SheetHistory | null = null, phrasings?: string[]): BookItem[] {
  const lastForms = (side: Side) => history?.last?.items.filter((item) => item.side === side).map((item) => item.form) ?? null;
  const seed = seedFrom(childId, sheet.id, attempt);
  const draw = (seed: string, seen?: string[]) => {
    const rows = sheetRows(sheet, seed, attempt, history, seen);
    return SIDES.flatMap((side) => sideItems(sheet.id, side, rows[side], lastForms(side), sheet[side].rowOrder)
      .map((item, i) => ({ ...item, id: `${sheet.id}/${attempt}/${side}/${i + 1}`, number: i + 1 })));
  };
  if (!sheet.front.variedPractice && !sheet.back.variedPractice) return draw(seed, phrasings);

  const allPairProblems = (given: readonly BookItem[], side: Side): number => {
    const faces = given.filter(item => item.side === side).map(item => item.face);
    return practiceVariety(faces.map(varietyPrompt)).length +
      faces.filter(face => practiceCopiesSolution(face, sheet[side].authoredExample)).length;
  };
  const repetitions = (items: readonly BookItem[]) => SIDES.reduce((sum, side) => {
    const rule = sheet[side].variedPractice;
    if (!rule) return sum;
    if (rule === "all-pairs") return sum + allPairProblems(items, side);
    const prompts = items.filter(item => item.side === side).map(item => practicePrompt(item.face));
    return sum + prompts.filter((prompt, i) => i > 0 && similarPracticePrompts(prompts[i - 1], prompt)).length;
  }, 0);
  const seen = phrasings && [...phrasings];
  let best = { items: draw(seed, seen), seen };
  let score = repetitions(best.items);
  for (let i = 1; score > 0 && i <= 24; i++) {
    const seen = phrasings && [...phrasings];
    const items = draw(seedFrom(seed, "varied-practice", i), seen);
    const repeated = repetitions(items);
    if (repeated < score) {
      best = { items, seen };
      score = repeated;
    }
  }
  if (score > 0) {
    for (const side of SIDES) {
      if (sheet[side].variedPractice !== "all-pairs" ||
          allPairProblems(best.items, side) === 0) continue;
      const repaired = variedTableSide(sheet, side, best.items, history, lastForms(side), seed);
      if (!repaired) continue;
      const own = repaired.map((item, i) => ({ ...item, id: `${sheet.id}/${attempt}/${side}/${i + 1}`, number: i + 1 }));
      best.items = SIDES.flatMap(s => s === side ? own : best.items.filter(item => item.side === s));
    }
  }
  if (phrasings && best.seen) phrasings.push(...best.seen.slice(phrasings.length));
  return best.items;
}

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
