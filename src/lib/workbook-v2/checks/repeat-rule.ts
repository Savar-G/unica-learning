// The repeat rule of architecture 9.3, read back from a finished book: a sheet repeats a question only when its row has no
// other; on a repeat with the child's history, a question the child has not seen comes before a seen one, a question of the
// last attempt prints in its swapped form when its limits allow it, and a side does not print the last attempt's order.
// A row in order prints one whole run of its table. It decides from the items, the rows and the history alone, with no code
// of the original choice for legacy inputs. Selection 2 also compares complete assignments.
import type { SnapshotRow } from "../bank/snapshot";
import { listedQuestions } from "../build/items";
import { ZERO, type Cost } from "../build/selection-matching";
import { ageOf, bookExposure, historyKey, type HistoryItem, type LastAttempt, type SheetHistory } from "../build/book-history";
import type { BookItem, Side } from "../contract";
import { canonicalJson } from "../hash";
import type { Shape } from "../shapes";
import { skipCount } from "../shapes/skip-count";
import { questionKey } from "../shapes/shape";
import type { BookCheckData, CheckedSheet } from "./book-input";
import { attemptOf, BOOK_PLACE, finder, type BookFinding, type Place } from "./findings";
import { firstBookRepeatHistory, printedRepeatDigest } from "./earlier-sheet-repeats";
import type { RowHas } from "./membership";

const SIDES: readonly Side[] = ["front", "back"];
/** The largest space of questions that the check reads whole. The build reads spaces up to this size whole too (build/items.ts). */
const MOST_QUESTIONS = 20_000;
/** A fixed seed: the identity of a question of a space does not depend on it. */
const SEED = "repeat-check";

const keyOf = (shape: Shape, question: unknown): string => historyKey(shape.id, questionKey(shape, question));

interface Printed { item: BookItem; row: SnapshotRow; key: string; form: string; identity: HistoryItem }

/** The legal runs of a row in order, each as its question keys and its printed forms, or null for a row that mixes its questions. */
interface Run { keys: string[]; forms: string }
const RUNS = new WeakMap<SnapshotRow, Run[] | null>();
function runsOf(row: SnapshotRow): Run[] | null {
  if (RUNS.has(row)) return RUNS.get(row) ?? null;
  const { shape, limits, items } = row;
  const runs = shape.orderedRuns?.(limits, items)?.map((run) => ({ keys: run.map((q) => keyOf(shape, q)), forms: run.map((q) => canonicalJson(q)).join("\n") })) ?? null;
  RUNS.set(row, runs);
  return runs;
}

/**
 * The questions of a row that mixes them: every key when the space is small enough to read whole, or else how many there
 * are and a way to know whether a key is one of them. A key of a shape with no identity is its question as JSON.
 */
type Pool = { keys: ReadonlySet<string> } | { count: number; holds: (key: string) => boolean | null };

function poolOf(row: SnapshotRow, cache: Map<string, Pool | null>, has: RowHas, selection?: 2): Pool | null {
  if (row.shape.id === skipCount.id && selection !== 2) return null;
  const id = `${row.shape.id} ${canonicalJson(row.limits)}`;
  if (cache.has(id)) return cache.get(id) ?? null;
  const { shape, limits } = row;
  let pool: Pool | null = null;
  if (runsOf(row) === null && shape.list) pool = { keys: new Set(shape.list(limits).map((q) => keyOf(shape, q))) };
  else if (runsOf(row) === null && shape.space) {
    const space = shape.space(limits);
    if (space.count <= MOST_QUESTIONS) pool = { keys: new Set(Array.from({ length: space.count }, (_, i) => keyOf(shape, space.at(i, SEED).question))) };
    else if (!shape.identity) {
      const prefix = historyKey(shape.id, "");
      const holds = (key: string): boolean | null => {
        if (!key.startsWith(prefix)) return false;
        try {
          return has(row, JSON.parse(key.slice(prefix.length)));
        } catch {
          return null;
        }
      };
      pool = { count: space.count, holds };
    }
  }
  cache.set(id, pool);
  return pool;
}

/**
 * Whether a row that mixes its questions has one that the sheet does not print and that `free` allows. A large space is
 * not read: it has one when it has more questions than the keys that the sheet prints or `free` refuses (`taken`). A key
 * that cannot be read back counts as one of the row's, so the rule is never broken by a doubt.
 */
function hasOther(pool: Pool, onSheet: ReadonlyMap<string, number>, free: (key: string) => boolean, taken: Iterable<string>): boolean {
  if ("keys" in pool) {
    for (const key of pool.keys) if (!onSheet.has(key) && free(key)) return true;
    return false;
  }
  let inPool = 0;
  for (const key of new Set([...onSheet.keys(), ...taken])) if (pool.holds(key) !== false) inPool++;
  return pool.count > inPool;
}

/** The printed questions of one sheet and attempt, each with its row, in printed order. */
function printedOf({ sheet, attempt }: CheckedSheet, items: readonly BookItem[]): Printed[] {
  const rows = new Map(SIDES.flatMap((side) => sheet[side].rows.map((row) => [`${side}/${row.id}`, row] as const)));
  return items.flatMap((item) => {
    const row = item.sheetId === sheet.id && attemptOf(item) === attempt ? rows.get(`${item.side}/${item.rowId}`) : undefined;
    if (!row) return [];
    const identity = { shape: row.shape.id, key: questionKey(row.shape, item.question) };
    return [{ item, row, key: historyKey(identity.shape, identity.key), form: canonicalJson(item.question), identity }];
  });
}

const keysOf = (last: LastAttempt): Set<string> => new Set(last.items.map((i) => historyKey(i.shape, i.key)));

/** The swapped form of a printed question, when its limits allow one. */
function turnedKey({ item, row }: Printed): string | null {
  const turned = row.shape.swapped?.(item.question, row.limits);
  return turned?.inLimits ? keyOf(row.shape, turned.question) : null;
}

/** The printed questions of each row in order, by side and row id. */
function byRow(printed: readonly Printed[]): Map<string, Printed[]> {
  const rows = new Map<string, Printed[]>();
  for (const one of printed) {
    const id = `${one.item.side}/${one.row.id}`;
    rows.set(id, [...(rows.get(id) ?? []), one]);
  }
  return rows;
}

/** How a run of a row in order compares with the other legal runs of its table: each number is better when it is less. */
interface RunCost { twice: number; seen: number; age: number; last: number }
const RUN_RULES: readonly { cost: keyof RunCost; rule: string; says: string }[] = [
  { cost: "twice", rule: "no-repeat", says: "prints questions that another row in order of the sheet prints, and its table has a run with fewer of them" },
  { cost: "seen", rule: "unseen-first", says: "prints questions from an earlier book, and its table has a run with fewer of them" },
  { cost: "age", rule: "oldest-first", says: "prints recent questions, and its table has a run with older ones" },
  { cost: "last", rule: "new-order", says: "prints the run of the last attempt, and its table has another run" },
];

/**
 * A row in order prints a whole legal run of its table (`runsOf`), and none that another legal run beats: one that is
 * no worse on every count and better on one. The counts are the questions that the other rows in order of its side (and
 * of the front, for a row of the back) print too; on a repeat with the child's history, the questions that the child
 * has seen; and whether the run is the one that the row printed in the last attempt. The rest of the sheet stays as it
 * is printed, so a run beats only when it fits the sheet as well as the printed one: it has no more questions that the
 * other rows of its side print, and no more that the other rows of the sheet print (rows that mix their questions too).
 * The rules of repeats come before a seen question, so a run that would repeat one more question does not beat.
 */
function orderedRunFindings(rows: ReadonlyMap<string, Printed[]>, own: SheetHistory | null, placeOf: (item: BookItem) => Place): BookFinding[] {
  const found: BookFinding[] = [];
  const tell = finder("source", found);
  const seen = (key: string) => own?.recency.has(key) === true;
  for (const run of rows.values()) {
    const [first] = run;
    const runs = runsOf(first.row);
    const printedKeys = run.map((p) => p.key);
    if (!runs || !runs.some((r) => r.keys.join("\n") === printedKeys.join("\n"))) continue;
    const side = first.item.side;
    const others = new Set<string>();
    const onSide = new Set<string>();
    const onSheet = new Set<string>();
    for (const [id, other] of rows) {
      if (id === `${side}/${first.row.id}`) continue;
      const otherSide = other[0].item.side;
      if (runsOf(other[0].row) && (otherSide === side || otherSide === "front")) for (const { key } of other) others.add(key);
      for (const { key } of other) { onSheet.add(key); if (otherSide === side) onSide.add(key); }
    }
    const repeats = (keys: readonly string[]) => [keys.filter((key) => onSide.has(key)).length, keys.filter((key) => onSheet.has(key)).length];
    const [sideNow, sheetNow] = repeats(printedKeys);
    const fits = (keys: readonly string[]) => { const [onItsSide, onTheSheet] = repeats(keys); return onItsSide <= sideNow && onTheSheet <= sheetNow; };
    const lastKeys = own?.last?.items.filter((i) => i.side === side && i.rowId === first.row.id).map((i) => historyKey(i.shape, i.key)).join("\n");
    const costOf = (keys: readonly string[]): RunCost => ({
      twice: keys.filter((key) => others.has(key)).length,
      seen: keys.filter(seen).length,
      age: own?.bookWide ? keys.reduce((sum, key) => sum + Number(own.recency.get(key) ?? -1) + 1, 0) : 0,
      last: lastKeys !== undefined && lastKeys !== "" && keys.join("\n") === lastKeys ? 1 : 0,
    });
    const now = costOf(printedKeys);
    const costs = runs.filter((r) => fits(r.keys)).map((r) => costOf(r.keys));
    const beats = (cost: RunCost) => {
      if (!own?.bookWide) return RUN_RULES.every(({ cost: c }) => cost[c] <= now[c]) && RUN_RULES.some(({ cost: c }) => cost[c] < now[c]);
      const exposure = (cost.seen - now.seen) || (cost.age - now.age) || (cost.last - now.last);
      return cost.twice <= now.twice && exposure <= 0 && (cost.twice < now.twice || exposure < 0);
    };
    const better = costs.filter(beats);
    const broken = RUN_RULES.find(({ cost }) => better.some((b) => b[cost] < now[cost]));
    if (broken) tell(broken.rule, placeOf(first.item), `the row "${first.row.id}" in order ${broken.says}`);
  }
  return found;
}

interface ListedRow { side: Side; row: SnapshotRow; keys: string[] }

function listedCost(rows: ListedRow[], history: SheetHistory): Cost {
  const keys = rows.flatMap((row) => row.keys);
  const repeats = (values: string[]) => values.length - new Set(values).size;
  const sideRepeats = SIDES.reduce((sum, side) => sum + repeats(rows.filter((row) => row.side === side).flatMap((row) => row.keys)), 0);
  const sameRun = rows.filter(({ row, side, keys }) => {
    if (!runsOf(row) || !history.last) return false;
    const prior = history.last.items.filter((item) => item.side === side && item.rowId === row.id).map((item) => historyKey(item.shape, item.key));
    return keys.join("\n") === prior.join("\n");
  }).length;
  return [sideRepeats, repeats(keys), keys.filter((key) => history.recency.has(key)).length, sameRun,
    keys.reduce((sum, key) => sum + ageOf(history.recency.get(key)), ZERO[4])];
}

function adjustedAge(actual: bigint, expected: bigint, approved: readonly Printed[], history: SheetHistory): bigint {
  if (actual <= expected) return actual;
  const credit = approved.reduce((sum, { key }) => sum + ageOf(history.recency.get(key)), ZERO[4]);
  return actual - credit < expected ? expected : actual - credit;
}

function listedFindings(checked: CheckedSheet, rows: ReadonlyMap<string, Printed[]>, childId: string, history: SheetHistory,
  placeOf: (item: BookItem) => Place, granted: ReadonlySet<string>): BookFinding[] {
  const expected = listedQuestions(checked.sheet, childId, checked.attempt, history);
  const found: BookFinding[] = [];
  const tell = finder("source", found);
  const shapeIds = new Set(expected.map(({ row }) => row.shape.id));
  for (const shapeId of shapeIds) {
    const reference = expected.filter(({ row }) => row.shape.id === shapeId);
    const actual = [...rows.values()].filter(([p]) => p.row.shape.id === shapeId);
    if (!actual.length) continue;
    const costs = listedCost(actual.map(([first, ...rest]) => ({
      side: first.item.side, row: first.row, keys: [first.key, ...rest.map((item) => item.key)],
    })), history);
    const wanted = listedCost(reference, history);
    const approved = costs[2] > wanted[2] ? actual.flat().filter(({ item }) => granted.has(item.id)) : [];
    // Credit the exact printed occurrences for their exposure cost. A grant cannot improve the seen cost
    // beyond the ordinary assignment or cover its same-sheet repeats or previous-run order.
    const adjusted: Cost = approved.length ? [
      costs[0], costs[1], Math.max(wanted[2], costs[2] - approved.length), costs[3],
      adjustedAge(costs[4], wanted[4], approved, history),
    ] : costs;
    const first = adjusted.findIndex((cost, i) => cost !== wanted[i]);
    if (first >= 0 && adjusted[first] > wanted[first]) {
      const rule = ["no-repeat", "no-repeat", "unseen-first", "new-order", "oldest-first"][first];
      tell(rule, placeOf(actual[0][0].item), `the "${shapeId}" rows have a better complete question assignment`);
    }
  }
  return found;
}

/** What the repeat rule finds wrong with the sheets of a book. */
export function repeatFindings({ sheets, items, history, earlierSheetRepeats = [] }: Pick<BookCheckData, "sheets" | "items" | "history" | "earlierSheetRepeats">, placeOf: (item: BookItem) => Place, has: RowHas): BookFinding[] {
  const found: BookFinding[] = [];
  const tell = finder("source", found);
  const cache = new Map<string, Pool | null>();
  const exposure = history && bookExposure(history);
  const mayGrant = earlierSheetRepeats.length > 0 && firstBookRepeatHistory(history) && sheets.every(({ attempt }) => attempt === 1);
  const earlier = new Map<string, BookItem>();
  let previousPrints: Printed[] = [];
  let consumed = 0;
  const claim = ({ item, key }: Printed) => {
    const grant = mayGrant ? earlierSheetRepeats[consumed] : undefined;
    const predecessor = earlier.get(key);
    if (!grant || grant.itemId !== item.id || grant.key !== key || predecessor?.id !== grant.predecessorId
      || printedRepeatDigest(item) !== grant.itemDigest || printedRepeatDigest(predecessor) !== grant.predecessorDigest) return false;
    consumed++;
    return true;
  };
  let previous: HistoryItem[] = [];
  for (const checked of sheets) {
    if (previous.length > 0) exposure?.afterSheet(previous);
    if (mayGrant) for (const { key, item } of previousPrints) earlier.set(key, item);
    const own = exposure?.forSheet(checked.sheet.id, checked.attempt) ?? null;
    const printed = printedOf(checked, items);
    if (own?.bookWide) previous = printed.map(({ identity }) => identity);
    if (mayGrant) previousPrints = printed;
    const onSheet = new Map<string, number>();
    for (const { key } of printed) onSheet.set(key, (onSheet.get(key) ?? 0) + 1);
    const rows = byRow(printed);

    // A row in order prints one whole run of its table, in the order of the table.
    for (const own of rows.values()) {
      const runs = runsOf(own[0].row);
      const forms = own.map((p) => p.form).join("\n");
      if (runs && !runs.some((run) => run.forms === forms)) tell("ordered-run", placeOf(own[0].item), `the row "${own[0].row.id}" is in the order of its table, and it prints no run of the table`);
    }

    const selection = own?.selection;
    const listedChild = selection === 2 ? history?.childId : undefined;
    const listedPosition = found.length;
    const approvedListed = new Set<string>();
    if (!listedChild) found.push(...orderedRunFindings(rows, own?.bookWide || checked.attempt >= 2 ? own : null, placeOf));

    // A question twice on a sheet only when its row has no question that the sheet does not print.
    const met = new Set<string>();
    for (const one of printed) {
      const twice = met.has(one.key);
      met.add(one.key);
      const pool = selection === 2 && one.row.shape.list ? null : poolOf(one.row, cache, has, selection);
      if (twice && pool && hasOther(pool, onSheet, () => true, [])) tell("no-repeat", placeOf(one.item), `question ${one.item.number} is on the sheet more than once, and its row "${one.row.id}" has questions that the sheet does not print`);
    }

    const historyApplies = own && (own.bookWide || checked.attempt >= 2) ? own : null;
    const before = historyApplies?.last ? keysOf(historyApplies.last) : new Set<string>();
    if (historyApplies) {
      const seen = (key: string) => historyApplies.recency.has(key);
      // Read grants in physical order across listed assignments and independently checked pools.
      for (const one of printed) {
        if (!seen(one.key)) continue;
        if (selection === 2 && one.row.shape.list) {
          if (claim(one)) approvedListed.add(one.item.id);
          continue;
        }
        const pool = poolOf(one.row, cache, has, selection);
        if (!pool) continue;
        // A swap of the last attempt does not count as an unseen choice.
        const swappedFrom = turnedKey(one);
        if (swappedFrom !== null && before.has(swappedFrom)) continue;
        if (hasOther(pool, onSheet, (key) => !seen(key), historyApplies.recency.keys())) {
          if (!claim(one)) tell("unseen-first", placeOf(one.item), `question ${one.item.number} was in an earlier book, and its row "${one.row.id}" has questions that the child has not seen`);
        } else if (selection === 2 && one.row.shape.id === skipCount.id) {
          const rank = historyApplies.recency.get(one.key)!;
          const older = [...historyApplies.recency].some(([key, previous]) => previous < rank && !onSheet.has(key) && ("keys" in pool ? pool.keys.has(key) : pool.holds(key) === true));
          if (older) tell("oldest-first", placeOf(one.item), `question ${one.item.number} was printed more recently than another eligible question`);
        }
      }
    }
    if (listedChild && own) found.splice(listedPosition, 0, ...listedFindings(checked, rows, listedChild, own, placeOf, approvedListed));
    if (!own?.last || !historyApplies) continue;

    // A question of the last attempt prints in its swapped form when the limits allow it and the sheet does not print that form.
    for (const one of printed) {
      if (!before.has(one.key) || runsOf(one.row) !== null) continue;
      const turned = turnedKey(one);
      if (turned === null || turned === one.key || before.has(turned) || onSheet.has(turned)) continue;
      if (own.bookWide && (own.recency.get(turned) ?? -1) > (own.recency.get(one.key) ?? -1)) continue;
      tell("swapped-form", placeOf(one.item), `question ${one.item.number} prints as in the last attempt, and its limits allow its swapped form`);
    }

    // A side does not print the last attempt's questions in the same order when two questions of one row and difficulty can change places.
    for (const side of SIDES) {
      const now = printed.filter((p) => p.item.side === side);
      const last = own.last.items.filter((i) => i.side === side).map((i) => i.form);
      if (now.length < 2 || now.length !== last.length || now.some((p, i) => p.form !== last[i])) continue;
      const movable = now.some((p, i) => i > 0 && runsOf(p.row) === null && now[i - 1].item.rowId === p.item.rowId && now[i - 1].item.difficulty === p.item.difficulty && now[i - 1].form !== p.form);
      if (movable) tell("new-order", placeOf(now[0].item), `the ${side} side prints the questions of the last attempt in the same order`);
    }
  }
  if (consumed !== earlierSheetRepeats.length) {
    tell("approved-repeat", BOOK_PLACE, "the repeat grants do not match the ordered occurrences and predecessors of this first book");
  }
  return found;
}
