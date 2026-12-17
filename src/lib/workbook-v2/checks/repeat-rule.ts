// The repeat rule of architecture 9.3, read back from a finished book: a sheet repeats a question only when its row has no
// other; on a repeat with the child's history, a question the child has not seen comes before a seen one, a question of the
// last attempt prints in its swapped form when its limits allow it, and a side does not print the last attempt's order.
// A row in order prints one whole run of its table. It decides from the items, the rows and the history alone, with no code
// of the original choice for legacy inputs. Selection 2 also compares complete assignments.
// A book on the content rules of new books may ask only what they allow, and no exercise twice. There a question is "other"
// only when its row may ask it and the rest of the book does not print it, as the plan of the book decides (`mayAsk`).
import type { SnapshotRow } from "../bank/snapshot";
import { authoredExampleKeys } from "../build/content-examples";
import { isRewrite, listedQuestions, mayAsk, printedHistory, printedKey, type FixedTableQuestion, type RowAllows } from "../build/items";
import { ZERO, type Cost } from "../build/selection-matching";
import { ageOf, bookExposure, compareRank, historyKey, type HistoryItem, type LastAttempt, type SheetHistory } from "../build/book-history";
import { MIXED_REWRITE_TEMPLATE, type BookItem, type Side } from "../contract";
import { canonicalJson } from "../hash";
import type { Shape } from "../shapes";
import { skipCount } from "../shapes/skip-count";
import { questionKey } from "../shapes/shape";
import type { BookCheckData, CheckedSheet } from "./book-input";
import { printedExerciseKeys, rewritePairKey, WORKBOOK_CONTENT_RULES } from "./content-rules";
import { attemptOf, BOOK_PLACE, finder, type BookFinding, type Place } from "./findings";
import { firstBookRepeatHistory, matchesEarlierSheetRepeat } from "./earlier-sheet-repeats";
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
function orderedRunFindings(rows: ReadonlyMap<string, Printed[]>, own: SheetHistory | null, placeOf: (item: BookItem) => Place, allows?: RowAllows): BookFinding[] {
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
    const costs = runs.filter((r) => fits(r.keys) && (!allows || r.forms.split("\n").every(form => allows(side, first.row, JSON.parse(form))))).map((r) => costOf(r.keys));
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

/** What the rows of a book on the content rules of new books could have asked in place of its printed questions. */
interface Choices {
  /** Whether a table row may ask a question when every row of its shape on the sheet chooses again. What they print now counts. */
  together: RowAllows;
  /** Whether the row of one printed question may ask another instead of it, of those whose key is `free`. */
  instead(one: Printed, free: (key: string) => boolean): boolean;
}

/**
 * The questions that a row may still ask when the rest of the finished book stays: those that the book's rules allow there
 * and that no other question or authored Solution prints. The plan chose each sheet with at least these to choose from.
 */
function choicesOf({ sheets, items, held }: Pick<BookCheckData, "sheets" | "items" | "held">): (checked: CheckedSheet, printed: readonly Printed[]) => Choices {
  const { keys: solutions } = authoredExampleKeys(sheets.map(({ sheet }) => sheet));
  const owners = new Map<string, BookItem[]>();
  for (const item of items) for (const key of printedExerciseKeys(item.face, item.shape, item.question)) owners.set(key, [...(owners.get(key) ?? []), item]);
  const usedBeside = (isOwn: (item: BookItem) => boolean) => (key: string) => solutions.has(key) || (owners.get(key) ?? []).some(item => !isOwn(item));
  return ({ sheet, attempt }, printed) => {
    const known = new Map<string, boolean>();
    const own = (shapeId: string) => printed.filter(({ row }) => row.shape.id === shapeId);
    return {
      together(side, row, question) {
        const form = canonicalJson(question), id = `${side}/${row.id}/${form}`;
        const answer = known.get(id) ?? (own(row.shape.id).some(one => one.form === form)
          || mayAsk({ sheet, attempt, side, row }, question, usedBeside(item => own(row.shape.id).some(one => one.item === item)), held));
        known.set(id, answer);
        return answer;
      },
      instead({ item, row }, free) {
        const { shape, limits } = row, { side } = item;
        const isUsed = usedBeside(other => other === item);
        // A rewrite that goes with an LCM question keeps its pair of denominators.
        const pair = isRewrite(row) && sheet[side].template.id === MIXED_REWRITE_TEMPLATE ? rewritePairKey(item.face) : undefined;
        const fits = (question: unknown) => free(keyOf(shape, question)) && (pair === undefined || pair === rewritePairKey(shape.face(question)))
          && mayAsk({ sheet, attempt, side, row }, question, isUsed, held);
        if (shape.list) return shape.list(limits).some(fits);
        const space = shape.space?.(limits);
        for (let i = 0; space && i < space.count; i++) if (fits(space.at(i, SEED).question)) return true;
        return false;
      },
    };
  };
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

const sameRepeatCost = (a: Cost, b: Cost): boolean => a[0] === b[0] && a[1] === b[1];

function listedComparison(checked: CheckedSheet, allRows: ReadonlyMap<string, Printed[]>, childId: string, bookHistory: SheetHistory,
  placeOf: (item: BookItem) => Place, offered: (one: Printed) => boolean, choices?: Choices) {
  const assignment = (fixed: readonly FixedTableQuestion[] = []) =>
    listedQuestions(checked.sheet, childId, checked.attempt, bookHistory, fixed, choices?.together);
  const original = new Map([...allRows.values()].flat().map(one => [one.item, one]));
  const rows = choices ? new Map([...allRows].map(([id, row]) =>
    [id, row.map(one => ({ ...one, key: printedKey(one.row.shape, one.item.question) }))])) : allRows;
  const ordinary = assignment();
  const needed = new Set<string>();
  const groups = [...new Set(ordinary.map(({ row }) => row.shape.id))].flatMap(shapeId => {
    const history = choices ? printedHistory(checked.sheet, shapeId, checked.attempt, bookHistory) : bookHistory;
    const reference = (fixed: readonly FixedTableQuestion[] = []) =>
      listedCost((fixed.length ? assignment(fixed) : ordinary).filter(({ row }) => row.shape.id === shapeId), history);
    const printed = [...rows.values()].filter(([p]) => p.row.shape.id === shapeId);
    if (!printed.length) return [];
    const actual = listedCost(printed.map(([first, ...rest]) => ({
      side: first.item.side, row: first.row, keys: [first.key, ...rest.map((item) => item.key)],
    })), history);
    const wanted = reference();
    const seen = printed.flatMap(row => {
      const runs = runsOf(row[0].row);
      // A grant cannot make a malformed run legal.
      if (runs && !runs.some(run => run.forms === row.map(one => one.form).join("\n"))) return [];
      return row.flatMap((one, place) => history.recency.has(one.key) ? [{
        one, fixed: { side: one.item.side, rowId: one.row.id, place, question: one.item.question },
      }] : []);
    });
    if (sameRepeatCost(actual, wanted) && actual[2] > wanted[2]) {
      for (const { one, fixed } of seen) {
        // A grant names the question by its own key, also where the rows are compared by printed exercise.
        if (!offered(original.get(one.item)!)) continue;
        const forced = reference([fixed]);
        // If ordinary selection can keep this exact occurrence at its minimum seen count,
        // no exception is needed. Its grant must remain unconsumed.
        if (sameRepeatCost(forced, wanted) && forced[2] > wanted[2]) needed.add(one.item.id);
      }
    }
    return [{ shapeId, printed, actual, wanted, reference, seen }];
  });

  function findings(granted: ReadonlySet<string>): BookFinding[] {
    const found: BookFinding[] = [];
    const tell = finder("source", found);
    for (const { shapeId, printed, actual, wanted, reference, seen } of groups) {
      const fixed = seen.filter(({ one }) => granted.has(one.item.id)).map(entry => entry.fixed);
      const expected = fixed.length ? reference(fixed) : wanted;
      const rule = ["no-repeat", "no-repeat", "unseen-first", "new-order", "oldest-first"];
      const first = actual.findIndex((cost, i) => cost !== expected[i]);
      const worse = first >= 0 && actual[first] > expected[first];
      // Fixing one question in a run can force other exposures. All ungranted exposures
      // must still fit an ordinary minimum-seen assignment by themselves.
      const ungranted = fixed.length ? reference(seen.filter(({ one }) => !granted.has(one.item.id)).map(entry => entry.fixed)) : wanted;
      const excess = !sameRepeatCost(ungranted, wanted) || ungranted[2] > wanted[2];
      if (worse || excess) {
        tell(worse ? rule[first] : "unseen-first", placeOf(printed[0][0].item),
          `the "${shapeId}" rows have a better complete question assignment`);
      }
    }
    return found;
  }

  return { needed, findings };
}

/** What the repeat rule finds wrong with the sheets of a book. */
export function repeatFindings({ sheets, items, history, contentRules, held, earlierSheetRepeats = [], strictEarlierSheetRepeats }:
  Pick<BookCheckData, "sheets" | "items" | "history" | "contentRules" | "held" | "earlierSheetRepeats" | "strictEarlierSheetRepeats">,
  placeOf: (item: BookItem) => Place, has: RowHas): BookFinding[] {
  const found: BookFinding[] = [];
  const tell = finder("source", found);
  const cache = new Map<string, Pool | null>();
  const choicesFor = contentRules === WORKBOOK_CONTENT_RULES ? choicesOf({ sheets, items, held }) : undefined;
  const exposure = history && bookExposure(history);
  const mayGrant = earlierSheetRepeats.length > 0 && firstBookRepeatHistory(history) && sheets.every(({ attempt }) => attempt === 1);
  const earlier = new Map<string, BookItem>();
  let previousPrints: Printed[] = [];
  let consumed = 0;
  const offers = new Map(mayGrant ? earlierSheetRepeats.map(grant => [grant.itemId, grant] as const) : []);
  const matches = ({ item, key }: Printed, grant: (typeof earlierSheetRepeats)[number] | undefined) =>
    matchesEarlierSheetRepeat(grant, item, key, earlier.get(key));
  const claim = (one: Printed) => {
    if (!mayGrant || !matches(one, earlierSheetRepeats[consumed])) return false;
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
    const choices = choicesFor?.(checked, printed);
    /** Whether the row of a question has another that the sheet does not print and that `free` allows. */
    const other = (one: Printed, pool: Pool, free: (key: string) => boolean, taken: Iterable<string>) =>
      choices ? choices.instead(one, key => !onSheet.has(key) && free(key)) : hasOther(pool, onSheet, free, taken);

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
    const listed = listedChild && own
      ? listedComparison(checked, rows, listedChild, own, placeOf, one => matches(one, offers.get(one.item.id)), choices)
      : undefined;
    if (!listed) found.push(...orderedRunFindings(rows, own?.bookWide || checked.attempt >= 2 ? own : null, placeOf, choices?.together));

    // A question twice on a sheet only when its row has no question that the sheet does not print.
    const met = new Set<string>();
    for (const one of printed) {
      const twice = met.has(one.key);
      met.add(one.key);
      const pool = selection === 2 && one.row.shape.list ? null : poolOf(one.row, cache, has, selection);
      if (twice && pool && other(one, pool, () => true, [])) tell("no-repeat", placeOf(one.item), `question ${one.item.number} is on the sheet more than once, and its row "${one.row.id}" has questions that the sheet does not print`);
    }

    const historyApplies = own && (own.bookWide || checked.attempt >= 2) ? own : null;
    const before = historyApplies?.last ? keysOf(historyApplies.last) : new Set<string>();
    if (historyApplies) {
      const seen = (key: string) => historyApplies.recency.has(key);
      // Read grants in physical order across listed assignments and independently checked pools.
      for (const one of printed) {
        if (!seen(one.key)) continue;
        const granted = strictEarlierSheetRepeats && claim(one);
        // The plan of a book on the new content rules chooses each rewrite by itself, so each is compared by itself.
        if (selection === 2 && choices && isRewrite(one.row)) {
          const rank = historyApplies.recency.get(one.key)!;
          if (choices.instead(one, key => !seen(key))) {
            if (!granted && (strictEarlierSheetRepeats || !claim(one))) tell("unseen-first", placeOf(one.item), `question ${one.item.number} was in an earlier book, and its row "${one.row.id}" has a rewrite that the child has not seen`);
          } else if (!granted && choices.instead(one, key => compareRank(historyApplies.recency.get(key) ?? -1, rank) < 0)) {
            tell("oldest-first", placeOf(one.item), `question ${one.item.number} was printed more recently than another rewrite that its row "${one.row.id}" may ask`);
          }
          continue;
        }
        if (selection === 2 && (one.row.shape.list || runsOf(one.row))) {
          if (listed?.needed.has(one.item.id) && (granted || (!strictEarlierSheetRepeats && claim(one)))) approvedListed.add(one.item.id);
          continue;
        }
        const pool = poolOf(one.row, cache, has, selection);
        if (!pool) continue;
        // A swap of the last attempt does not count as an unseen choice.
        const swappedFrom = turnedKey(one);
        if (swappedFrom !== null && before.has(swappedFrom)) continue;
        if (other(one, pool, (key) => !seen(key), historyApplies.recency.keys())) {
          if (!granted && (strictEarlierSheetRepeats || !claim(one))) tell("unseen-first", placeOf(one.item), `question ${one.item.number} was in an earlier book, and its row "${one.row.id}" has questions that the child has not seen`);
        } else if (selection === 2 && one.row.shape.id === skipCount.id) {
          const rank = historyApplies.recency.get(one.key)!;
          const older = choices ? choices.instead(one, key => !onSheet.has(key) && compareRank(historyApplies.recency.get(key) ?? -1, rank) < 0)
            : [...historyApplies.recency].some(([key, previous]) => previous < rank && !onSheet.has(key) && ("keys" in pool ? pool.keys.has(key) : pool.holds(key) === true));
          if (older) tell("oldest-first", placeOf(one.item), `question ${one.item.number} was printed more recently than another eligible question`);
        }
      }
    }
    if (listed) found.splice(listedPosition, 0, ...listed.findings(approvedListed));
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
