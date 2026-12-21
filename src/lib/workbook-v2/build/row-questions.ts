import { compareRank, type ExposureRank } from "./book-history";
import { canonicalJson, pick } from "../hash";
import type { Shape } from "../shapes";
import { questionKey } from "../shapes/shape";
import { selectRuns, type SelectionWork } from "./ordered-selection";

export interface AskedRow {
  id: string;
  shape: Shape;
  limits: unknown;
  items: number;
  seedOf(place: number, attempt: number): string;
  fixed?: ReadonlyMap<number, unknown>;
  allows?(question: unknown): boolean;
}

export interface Question { key: string; question: unknown }
export interface Row extends AskedRow { list: Question[]; runs: Question[][] | null; front: boolean }
type Keys = ReadonlySet<string>;
type Chosen = Map<AskedRow, Question[]>;

const NONE: Keys = new Set();

export interface SeenBefore { recency: ReadonlyMap<string, ExposureRank>; lastOfRow: ReadonlyMap<string, readonly string[]>; priorKeys?: Keys; repeat?: boolean; bookWide?: boolean; selection?: 2 }
export const NOTHING_SEEN: SeenBefore = { recency: new Map(), lastOfRow: new Map() };

const sameKeys = (a: Keys, b: Keys): boolean => a.size === b.size && [...a].every((key) => b.has(key));

function bansOf(stale: Keys, { recency }: SeenBefore): Keys[] {
  const since = [...new Set(recency.values())].sort(compareRank).map((oldest) => new Set([...recency].filter(([, r]) => r >= oldest).map(([key]) => key)));
  const all = [...since.map((seen) => new Set([...stale, ...seen])), stale, ...since, NONE];
  return all.filter((keys, i) => !all.slice(0, i).some((before) => sameKeys(before, keys)));
}

function freshest(questions: readonly Question[], { recency }: SeenBefore): Question[] {
  const unseen = questions.filter((q) => !recency.has(q.key));
  if (unseen.length > 0 || questions.length === 0) return unseen;
  const oldest = questions.map((q) => recency.get(q.key)!).sort(compareRank)[0];
  return questions.filter((q) => recency.get(q.key) === oldest);
}
const MOST_TRIES = 20_000;

const asked = (shape: Shape) => (question: unknown): Question => ({ key: questionKey(shape, question), question });
const keysOf = (chosen: ReadonlyMap<AskedRow, Question[]>): string[] => [...chosen.values()].flat().map((q) => q.key);
const count = (questions: readonly Question[], keys: Keys): number => questions.filter((q) => keys.has(q.key)).length;

function prepared(row: AskedRow, front: boolean): Row {
  const legal = row.shape.orderedRuns?.(row.limits, row.items) ?? null;
  const fixed = row.fixed && [...row.fixed].map(([place, question]) => [place, canonicalJson(question)] as const);
  const matching = legal?.filter(run => (!fixed || fixed.every(([place, form]) => canonicalJson(run[place]) === form)) &&
    (!row.allows || (run.every(row.allows) && new Set(run.map(question => questionKey(row.shape, question))).size === run.length)));
  const runs = matching?.map(run => run.map(asked(row.shape))) ?? null;
  const wrong = runs?.find((run) => run.length !== row.items);
  if (wrong) throw new Error(`the row "${row.id}" in order has ${wrong.length} questions and must have ${row.items}`);
  if (runs?.length === 0) throw new Error(`the row "${row.id}" in order has no ${row.items} questions`);
  const listed = row.shape.list?.(row.limits)?.filter(question => !row.allows || row.allows(question)).map(asked(row.shape));
  if (!runs && row.allows && !listed?.length) throw new Error(`the row "${row.id}" has no eligible questions`);
  const fromRuns = () => [...new Map(runs?.flat().map(question => [question.key, question] as const)).values()];
  return { ...row, list: listed ?? fromRuns(), runs, front };
}

function canAllDiffer(rows: readonly Row[], taken: Keys): boolean {
  const owner = new Map<string, Row>();
  const give = (row: Row, seen: Set<string>): boolean => row.list.some(({ key }) => {
    if (taken.has(key) || seen.has(key)) return false;
    seen.add(key);
    const has = owner.get(key);
    if (has && !give(has, seen)) return false;
    owner.set(key, row);
    return true;
  });
  return rows.every((row) => Array.from({ length: row.items }).every(() => give(row, new Set())));
}

function runsInOrder({ id, runs, seedOf }: Row, stale: Keys, seen: SeenBefore): Question[][] {
  if (!runs) return [];
  const start = pick(seedOf(0, 0), runs.length);
  const turned = [...runs.slice(start), ...runs.slice(0, start)];
  const last = seen.lastOfRow.get(id)?.join("\n");
  if (stale.size === 0 && seen.recency.size === 0 && last === undefined) return turned;
  const scoreOf = (run: Question[]) => {
    const age = run.reduce((sum, q) => sum + Number(seen.recency.get(q.key) ?? -1) + 1, 0);
    const same = last !== undefined && run.map((q) => q.key).join("\n") === last ? 1 : 0;
    return [count(run, stale), run.filter((q) => seen.recency.has(q.key)).length, ...(seen.bookWide ? [age, same] : [same, age])];
  };
  const before = (a: number[], b: number[]) => a.findIndex((n, i) => n !== b[i]);
  return turned.map((run) => ({ run, score: scoreOf(run) })).sort((a, b) => { const i = before(a.score, b.score); return i < 0 ? 0 : a.score[i] - b.score[i]; }).map(({ run }) => run);
}

function chooseRuns(ordered: readonly Row[], mixed: readonly Row[], taken: Keys, stale: Keys, seen: SeenBefore, ban: Keys, avoidLast: boolean): Map<Row, Question[]> | null {
  const blocked = ban.size === 0 ? taken : new Set([...taken, ...ban]);
  const isLast = (row: Row, run: readonly Question[]) => {
    const last = seen.lastOfRow.get(row.id)?.join("\n");
    return last !== undefined && run.map((q) => q.key).join("\n") === last;
  };
  const candidates = ordered.map((row) => runsInOrder(row, stale, seen).filter((run) => (!avoidLast || !isLast(row, run)) && count(run, blocked) === 0));
  if (candidates.some((runs) => runs.length === 0)) return null;
  if (!canAllDiffer([...ordered, ...mixed], blocked)) return null;
  const failed = new Set<string>();
  let tries = 0;
  const search = (index: number, used: Keys): Map<Row, Question[]> | null => {
    if (index === ordered.length) return new Map();
    const state = `${index} ${[...used].sort().join()}`;
    if (failed.has(state)) return null;
    for (const run of candidates[index]) {
      if (++tries > MOST_TRIES) return null;
      if (count(run, used) > 0) continue;
      const next = new Set([...used, ...run.map((q) => q.key)]);
      const rest = candidates.slice(index + 1);
      if (!rest.every((runs) => runs.some((other) => count(other, next) === 0)) || !canAllDiffer([...ordered.slice(index + 1), ...mixed], next)) continue;
      const found = search(index + 1, next);
      if (found) return found.set(ordered[index], run);
    }
    failed.add(state);
    return null;
  };
  return search(0, blocked);
}

interface RunCost { twice: number; seen: number; age: number; last: number }
const RUN_COSTS = ["twice", "seen", "age", "last"] as const;
function beats(a: RunCost, b: RunCost, bookWide?: boolean): boolean {
  if (!bookWide) return RUN_COSTS.every((c) => a[c] <= b[c]) && RUN_COSTS.some((c) => a[c] < b[c]);
  const exposure = (a.seen - b.seen) || (a.age - b.age) || (a.last - b.last);
  return a.twice <= b.twice && exposure <= 0 && (a.twice < b.twice || exposure < 0);
}
const lessThan = (a: RunCost, b: RunCost): boolean => { const c = RUN_COSTS.find((k) => a[k] !== b[k]); return c !== undefined && a[c] < b[c]; };
const MOST_CHANGES = 1_000;

function runCost(row: Row, run: readonly Question[], others: Keys, seen: SeenBefore): RunCost {
  const repeat = seen.repeat !== false;
  const last = repeat ? seen.lastOfRow.get(row.id)?.join("\n") : undefined;
  return {
    twice: count(run, others),
    seen: repeat ? run.filter((q) => seen.recency.has(q.key)).length : 0,
    age: seen.bookWide ? run.reduce((sum, q) => sum + Number(seen.recency.get(q.key) ?? -1) + 1, 0) : 0,
    last: last !== undefined && last !== "" && run.map((q) => q.key).join("\n") === last ? 1 : 0,
  };
}

function othersOf(row: Row, runs: ReadonlyMap<Row, Question[]>, front: Keys): Keys {
  const keys = new Set(row.front ? [] : front);
  for (const [other, run] of runs) if (other !== row && (other.front || !row.front)) for (const q of run) keys.add(q.key);
  return keys;
}

type Repeats = (runs: ReadonlyMap<Row, Question[]>) => readonly [side: number, sheet: number];
type MixedOf = (runs: ReadonlyMap<Row, Question[]>, stale: Keys) => readonly Place[];
interface SidePrinting { earlier: Chosen; printed(chosen: Chosen): Chosen }

function repeatsAfter({ earlier, printed }: SidePrinting, own: Chosen) {
  const shown = printed(new Map([...earlier, ...own]));
  const keysOfRows = (rows: Iterable<AskedRow>) => [...rows].flatMap((row) => (shown.get(row) ?? []).map((q) => q.key));
  const keys = keysOfRows(own.keys());
  const earlierPrinted = keysOfRows(earlier.keys());
  const earlierKeys = new Set(earlierPrinted);
  const once = new Set(keys);
  const side = keys.length - once.size;
  const overlap = [...once].filter((key) => earlierKeys.has(key)).length;
  return { earlierKeys, side, overlap, sheet: side + overlap + earlierPrinted.length - earlierKeys.size };
}

function mixedAfter(runs: ReadonlyMap<Row, Question[]>, stale: Keys, assign: MixedOf, printing?: SidePrinting): readonly Place[] {
  let places = assign(runs, stale);
  if (!printing || stale.size === 0 || places.length === 0) return places;
  let avoid = stale;
  let repeats = repeatsAfter(printing, byRow(runs, places));
  while (repeats.overlap > 0 && !sameKeys(avoid, repeats.earlierKeys)) {
    avoid = repeats.earlierKeys;
    const next = assign(runs, avoid);
    const changed = repeatsAfter(printing, byRow(runs, next));
    if (changed.side > repeats.side || changed.sheet > repeats.sheet) break;
    if (changed.side === repeats.side && changed.sheet === repeats.sheet) break;
    places = next;
    repeats = changed;
  }
  return places;
}

const repeatsOf = (printing: SidePrinting, mixedOf: (runs: ReadonlyMap<Row, Question[]>) => readonly Place[]): Repeats => (runs) => {
  const { side, sheet } = repeatsAfter(printing, byRow(runs, mixedOf(runs)));
  return [side, sheet];
};

function settleRuns(runs: Map<Row, Question[]>, stale: Keys, seen: SeenBefore, front: Keys, legal: (row: Row, run: readonly Question[]) => boolean, repeats?: Repeats): Map<Row, Question[]> {
  const rows = [...runs.keys()];
  const options = new Map(rows.map((row) => [row, runsInOrder(row, stale, seen)]));
  for (let changes = 0, changed = true; changed && changes < MOST_CHANGES;) {
    changed = false;
    for (const row of rows) {
      const kept = runs.get(row) ?? [];
      const others = othersOf(row, runs, front);
      const now = runCost(row, kept, others, seen);
      let before: readonly [number, number] | null = null;
      const noMore = (run: Question[]): boolean => {
        if (!repeats) return true;
        before ??= repeats(runs);
        runs.set(row, run);
        const [side, sheet] = repeats(runs);
        runs.set(row, kept);
        return side <= before[0] && sheet <= before[1];
      };
      const better = (options.get(row) ?? []).map((run) => ({ run, cost: runCost(row, run, others, seen) })).filter(({ cost }) => beats(cost, now, seen.bookWide));
      better.sort((a, b) => (lessThan(a.cost, b.cost) ? -1 : lessThan(b.cost, a.cost) ? 1 : 0));
      const best = better.find(({ run }) => legal(row, run) && noMore(run));
      if (best && changes < MOST_CHANGES) { runs.set(row, best.run); changes++; changed = true; }
    }
  }
  return runs;
}

interface Place { row: Row; index: number; question: Question | null }

function assignMixed(mixed: readonly Row[], taken: Keys, stale: Keys, seen: SeenBefore): Place[] {
  const places = [...mixed].sort((a, b) => a.list.length - b.list.length).flatMap((row) => Array.from({ length: row.items }, (_, index): Place => ({ row, index, question: null })));
  const owner = new Map<string, Place>();
  const own = (place: Place, question: Question): true => {
    owner.set(question.key, place);
    place.question = question;
    return true;
  };
  const move = (place: Place, banned: Keys, seen: Set<string>): boolean => {
    const { list, seedOf } = place.row;
    const start = pick(seedOf(place.index, 2), list.length);
    return [...list.slice(start), ...list.slice(0, start)].some((question) => {
      if (taken.has(question.key) || banned.has(question.key) || seen.has(question.key)) return false;
      seen.add(question.key);
      const has = owner.get(question.key);
      return (!has || move(has, banned, seen)) && own(place, question);
    });
  };
  const give = (place: Place, banned: Keys): boolean => {
    const { shape, limits, list, seedOf } = place.row;
    const isFree = ({ key }: Question) => !taken.has(key) && !banned.has(key) && !owner.has(key);
    const first = asked(shape)(shape.generate(limits, seedOf(place.index, 0)).question);
    if (isFree(first) && (!place.row.allows || place.row.allows(first.question))) return own(place, first);
    const left = list.filter(isFree);
    return left.length > 0 ? own(place, left[pick(seedOf(place.index, 1), left.length)]) : move(place, banned, new Set());
  };
  let without = places;
  for (const banned of bansOf(stale, seen)) if (without.length > 0) without = without.filter((place) => !give(place, banned));
  return places;
}

function byRow(runs: ReadonlyMap<AskedRow, Question[]>, places: readonly Place[]): Chosen {
  const chosen: Chosen = new Map(runs);
  for (const { row, question } of places) if (question) chosen.set(row, [...(chosen.get(row) ?? []), question]);
  return chosen;
}

function firstRuns(ordered: readonly Row[], mixed: readonly Row[], taken: Keys, stale: Keys, seen: SeenBefore): Map<Row, Question[]> | null {
  const hasLast = ordered.some((row) => seen.lastOfRow.has(row.id));
  const passes = hasLast ? [true, false] : [false];
  const bans = bansOf(stale, seen);
  const tiers = seen.bookWide
    ? bans.flatMap((ban) => passes.map((avoidLast) => ({ ban, avoidLast })))
    : passes.flatMap((avoidLast) => bans.map((ban) => ({ ban, avoidLast })));
  for (const { ban, avoidLast } of tiers) {
    const runs = chooseRuns(ordered, mixed, taken, stale, seen, ban, avoidLast);
    if (runs) return runs;
  }
  return null;
}

const keepsDifferent = (runs: ReadonlyMap<Row, Question[]>, mixed: readonly Row[], taken: Keys, barred: Keys) => (row: Row, run: readonly Question[]): boolean => {
  const others = new Set([...runs].flatMap(([other, own]) => (other === row ? [] : own.map((q) => q.key))));
  return count(run, barred) === 0 && count(run, others) === 0 && canAllDiffer(mixed, new Set([...taken, ...others, ...run.map((q) => q.key)]));
};

function chooseDifferent(rows: readonly Row[], taken: Keys, stale: Keys, seen: SeenBefore, front: Keys = NONE, printing?: SidePrinting): Chosen | null {
  const ordered = rows.filter((row) => row.runs);
  const mixed = rows.filter((row) => !row.runs);
  const assign: MixedOf = (runs, avoid) => assignMixed(mixed, new Set([...taken, ...keysOf(runs)]), avoid, seen);
  const mixedOf = (runs: ReadonlyMap<Row, Question[]>) => mixedAfter(runs, stale, assign, printing);
  if (ordered.length === 0) return canAllDiffer(mixed, taken) ? byRow(new Map(), mixedOf(new Map())) : null;
  const runs = firstRuns(ordered, mixed, taken, stale, seen);
  if (!runs) return null;
  const legal = keepsDifferent(runs, mixed, taken, printing ? NONE : taken);
  settleRuns(runs, stale, seen, front, legal, printing ? repeatsOf(printing, mixedOf) : undefined);
  return byRow(runs, mixedOf(runs));
}

function mixedWithRepeats(mixed: readonly Row[], runs: ReadonlyMap<Row, Question[]>, stale: Keys, seen: SeenBefore): Place[] {
  const places = assignMixed(mixed, new Set(keysOf(runs)), stale, seen);
  for (const place of places) {
    if (place.question) continue;
    const own = new Set(places.flatMap((p) => (p.row === place.row && p.question ? [p.question.key] : [])));
    const left = freshest(place.row.list.filter((q) => !own.has(q.key)), seen);
    place.question = left[pick(place.row.seedOf(place.index, 3), left.length)];
  }
  return places;
}

function chooseWithRepeats(rows: readonly Row[], stale: Keys, seen: SeenBefore, front: Keys, printing: SidePrinting): Chosen {
  const runs = new Map<Row, Question[]>();
  for (const row of rows.filter((r) => r.runs)) {
    const used = new Set(keysOf(runs));
    runs.set(row, runsInOrder(row, stale, seen).reduce((best, run) => (count(run, used) < count(best, used) ? run : best)));
  }
  const mixed = rows.filter((row) => !row.runs);
  const assign: MixedOf = (chosen, avoid) => mixedWithRepeats(mixed, chosen, avoid, seen);
  const mixedOf = (chosen: ReadonlyMap<Row, Question[]>) => mixedAfter(chosen, stale, assign, printing);
  settleRuns(runs, stale, seen, front, () => true, repeatsOf(printing, mixedOf));
  return byRow(runs, mixedOf(runs));
}

function printedForms(order: readonly Row[], chosen: Chosen, before: Keys, seen: SeenBefore): Chosen {
  if (before.size === 0) return chosen;
  const onSheet = new Set(keysOf(chosen));
  const shown: Chosen = new Map(chosen);
  for (const row of order) {
    const { shape, limits, runs } = row;
    const questions = chosen.get(row);
    if (!questions || runs || !shape.swapped) continue;
    shown.set(row, questions.map((question) => {
      const turned = before.has(question.key) ? shape.swapped?.(question.question, limits) : null;
      if (!turned?.inLimits || (row.allows && !row.allows(turned.question))) return question;
      const swapped = asked(shape)(turned.question);
      if (before.has(swapped.key) || onSheet.has(swapped.key)) return question;
      if (seen.bookWide && (seen.recency.get(swapped.key) ?? -1) > (seen.recency.get(question.key) ?? -1)) return question;
      onSheet.add(swapped.key);
      return swapped;
    }));
  }
  return shown;
}

function chooseLegacy(rows: readonly (readonly Row[])[], seen: SeenBefore, printed: SidePrinting["printed"]): Chosen {
  const whole = chooseDifferent(rows.flat(), NONE, NONE, seen);
  let earlier: Chosen = whole ?? new Map();
  const front = new Set<string>();
  if (!whole) for (const side of rows) {
    const used = new Set(keysOf(printed(earlier)));
    const chosenKeys = new Set(keysOf(earlier));
    const printing = { earlier, printed };
    const chosen = (used.size > 0 && (chooseDifferent(side, used, NONE, seen, front) || (!sameKeys(used, chosenKeys) && chooseDifferent(side, chosenKeys, NONE, seen, front, printing))))
      || chooseDifferent(side, NONE, used, seen, front, printing) || chooseWithRepeats(side, used, seen, front, printing);
    earlier = new Map([...earlier, ...chosen]);
    for (const [row, questions] of chosen) if ((row as Row).runs) for (const q of questions) front.add(q.key);
  }
  return earlier;
}

export function chooseQuestions(sides: readonly (readonly AskedRow[])[], seen: SeenBefore = NOTHING_SEEN, work?: SelectionWork): Map<AskedRow, unknown[]> {
  const rows = sides.map((side, s) => side.map((row) => prepared(row, s === 0)));
  const all = rows.flat();
  const before = seen.priorKeys ?? new Set([...seen.lastOfRow.values()].flat());
  const printed = (chosen: Chosen) => printedForms(all, chosen, before, seen);
  const chosen = seen.selection === 2 ? selectRuns(all, seen, work) : chooseLegacy(rows, seen, printed);
  const asks = new Map(rows.flatMap((side, s) => side.map((row, i) => [row as AskedRow, sides[s][i]] as const)));
  return new Map([...printed(chosen)].map(([row, questions]) => [asks.get(row) ?? row, questions.map((q) => q.question)] as const));
}
