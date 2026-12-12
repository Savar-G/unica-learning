import { canonicalJson, pick } from "../hash";
import { questionKey } from "../shapes/shape";
import type { AskedRow, Question, Row, SeenBefore } from "./row-questions";
import { ageOf, compareRank } from "./book-history";
import { groupsBySharedKeys, matchPools } from "./ordered-pools";
import { add, again, compare, match, ZERO, type Cost, type Demand } from "./selection-matching";

type Choice = Map<AskedRow, Question[]>;
type Mask = readonly [bigint, bigint];
type Fact = { question: Question; key: number; bit: bigint; cost: Cost };
type Run = { facts: Fact[]; cost: Cost; mask: bigint; pool: number };
type Ordered = { row: Row; side: number; runs: Run[]; facts: Demand<Fact> };
export interface SelectionWork { states: number }
const EMPTY = BigInt(0), ONE = BigInt(1);

function rotate<T>(values: readonly T[], at: number): T[] {
  return [...values.slice(at), ...values.slice(0, at)];
}

function demand(row: Row, facts: Fact[]): Demand<Fact> {
  return { side: Number(!row.front), count: row.items, options: facts.map((fact) => ({ ...fact, value: fact })) };
}

function optionsOf(rows: readonly Row[], seen: SeenBefore) {
  const keys = new Map<string, number>();
  const fact = (question: Question): Fact => {
    const prior = keys.get(question.key);
    const key = prior ?? keys.size;
    if (prior === undefined) keys.set(question.key, key);
    const rank = seen.recency.get(question.key);
    return { question, key, bit: ONE << BigInt(key), cost: [0, 0, Number(rank !== undefined), 0, ageOf(rank)] };
  };
  const ordered: Ordered[] = [];
  const mixed: { row: Row; facts: Demand<Fact> }[] = [];
  for (const row of rows) {
    if (!row.runs) {
      const first = questionKey(row.shape, row.shape.generate(row.limits, row.seedOf(0, 0)).question);
      const options = rotate(row.list, pick(row.seedOf(0, 1), row.list.length));
      options.sort((a, b) => Number(b.key === first) - Number(a.key === first));
      const facts = options.map(fact);
      if (!row.fixed) {
        mixed.push({ row, facts: demand(row, facts) });
        continue;
      }
      const fixed = new Set([...row.fixed.values()].map(canonicalJson));
      const kept = facts.filter(({ question }) => fixed.has(canonicalJson(question.question)));
      if (kept.length !== row.fixed.size || kept.length > row.items) throw new Error(`the row "${row.id}" cannot hold its fixed questions`);
      for (const one of kept) mixed.push({ row, facts: { ...demand(row, [one]), count: 1 } });
      const remaining = row.items - kept.length;
      if (remaining > 0) {
        const available = facts.filter(({ question }) => !fixed.has(canonicalJson(question.question)));
        mixed.push({ row, facts: { ...demand(row, available), count: remaining } });
      }
      continue;
    }
    const last = seen.lastOfRow.get(row.id)?.join("\n");
    const options = rotate(row.runs, pick(row.seedOf(0, 0), row.runs.length));
    const unique = new Map<bigint, Run>();
    for (const questions of options) {
      const facts = questions.map(fact);
      const mask = facts.reduce((bits, { bit }) => bits | bit, EMPTY);
      const exposure = facts.reduce((sum, f) => add(sum, f.cost), ZERO);
      const run: Run = { facts, mask, cost: [0, 0, exposure[2], Number(last === questions.map((q) => q.key).join("\n")), exposure[4]], pool: -1 };
      const previous = unique.get(mask);
      if (!previous || compare(run.cost, previous.cost) < 0) unique.set(mask, run);
    }
    const runs = [...unique.values()].sort((a, b) => compare(a.cost, b.cost));
    const eligible = new Map(runs.flatMap((run) => run.facts.map((f) => [f.key, f] as const)));
    ordered.push({ row, side: Number(!row.front), runs, facts: demand(row, [...eligible.values()]) });
  }
  ordered.sort((a, b) => a.runs.length - b.runs.length);
  return { ordered, mixed };
}

const usedOn = (used: Mask, side?: number): bigint => side === undefined ? used[0] | used[1] : used[side];
const has = (mask: bigint, bit: bigint): boolean => (mask & bit) !== EMPTY;

function take(used: Mask, cost: Cost, side: number, run: Run) {
  const sheet = usedOn(used);
  const repeats = (mask: bigint) => run.facts.reduce((sum, fact) => sum + Number(has(mask, fact.bit)), 0);
  const next: Mask = side === 0 ? [used[0] | run.mask, used[1]] : [used[0], used[1] | run.mask];
  return { used: next, cost: add(cost, add(run.cost, again(repeats(used[side]), repeats(sheet)))) };
}

function matchFacts(rows: readonly Demand<Fact>[], used: Mask) {
  return match(rows, (key, side) => Number(!has(usedOn(used, side), ONE << BigInt(key))));
}

function runPools(ordered: readonly Ordered[]) {
  const groupsOfRuns = groupsBySharedKeys(ordered.flatMap(({ runs }) => runs), (run) => run.facts.map(({ key }) => key));
  return groupsOfRuns.map((runs, pool) => {
    const keys = new Set<bigint>();
    let shortest = Infinity;
    for (const run of runs) {
      run.pool = pool;
      shortest = Math.min(shortest, run.facts.length);
      for (const { bit } of run.facts) keys.add(bit);
    }
    return { keys: [...keys], shortest };
  });
}

/**
 * Some rows must draw from the same subset of facts even when the pools have space.
 * Count the minimum each row must draw from each mixed domain, then charge any shortfall.
 */
function domainBounds(ordered: readonly Ordered[], mixed: readonly Demand<Fact>[]) {
  const domains = new Map<bigint, bigint[]>();
  const pool = (rows: readonly Demand<Fact>[]) => [...new Set(rows.flatMap(({ options }) => options.map(({ value }) => value.bit)))];
  for (const keys of [...mixed.map((row) => pool([row])), pool(mixed)]) {
    if (keys.length > 0) domains.set(keys.reduce((mask, bit) => mask | bit, EMPTY), keys);
  }
  const bounds = [...domains].map(([mask, keys]) => {
    const needed = [0, 0];
    const outside = (row: Demand<Fact>) => row.options.filter(({ value }) => !has(mask, value.bit)).length;
    for (const row of mixed) needed[row.side] += Math.max(0, row.count - outside(row));
    const suffix = [[...needed]];
    for (const { side, runs } of [...ordered].reverse()) {
      const draws = runs.map((run) => run.facts.filter(({ bit }) => has(mask, bit)).length);
      needed[side] += Math.min(...draws);
      suffix.unshift([...needed]);
    }
    return { keys, suffix };
  });
  return (index: number, used: Mask): Cost => {
    let front = 0, back = 0, sheet = 0;
    for (const { keys, suffix } of bounds) {
      const room = (side?: number) => keys.filter((bit) => !has(usedOn(used, side), bit)).length;
      const [a, b] = suffix[index];
      front = Math.max(front, a - room(0));
      back = Math.max(back, b - room(1));
      sheet = Math.max(sheet, a + b - room());
    }
    return again(front + back, sheet);
  };
}

function selectGroup(rows: readonly Row[], seen: SeenBefore, work: SelectionWork): Choice {
  const { ordered, mixed } = optionsOf(rows, seen);
  const pools = runPools(ordered);
  const mixedDemands = mixed.map(({ facts }) => facts);
  const runDemands = ordered.map(({ side, runs }): Demand<Run> => {
    // At most one run per row. The cheapest run to a pool is enough for the relaxation.
    const first = new Map<number, Run>();
    for (const run of runs) if (!first.has(run.pool)) first.set(run.pool, run);
    return { side, count: 1, options: [...first.values()].map((run) => ({ key: run.pool, cost: run.cost, value: run })) };
  });
  const domainFloor = domainBounds(ordered, mixedDemands);
  const minimum = (options: readonly Cost[], count: number): Cost => {
    const least = (i: 2 | 3) => options.map((cost) => cost[i]).sort((a, b) => a - b).slice(0, count).reduce((sum, n) => sum + n, 0);
    const age = options.map((cost) => cost[4]).sort(compareRank).slice(0, count).reduce((sum, n) => sum + n, ZERO[4]);
    return [0, 0, least(2), least(3), age];
  };
  const exposureFloor = [mixedDemands.reduce((sum, row) => add(sum, minimum(row.options.map(({ cost }) => cost), row.count)), ZERO)];
  for (const { runs } of [...ordered].reverse()) {
    exposureFloor.unshift(add(exposureFloor[0], minimum(runs.map(({ cost }) => cost), 1)));
  }
  const chosen: Run[] = [];
  const visited = new Map<string, Cost>();
  let best: { cost: Cost; runs: Run[]; mixed: Fact[][] } | undefined;

  function search(index: number, used: Mask, cost: Cost): void {
    // At the same row and with the same occupied facts, the cheaper prefix dominates.
    const state = [index, ...used].join("/");
    const previous = visited.get(state);
    if (previous && compare(previous, cost) <= 0) return;
    visited.set(state, cost);
    work.states++;

    // Each run that adds no repeat consumes at least the shortest run's worth of free keys.
    // Any excess run contributes at least one repeat. This holds separately for each side and the sheet.
    const relaxed = match(runDemands.slice(index), (key, side) => {
      const { keys, shortest } = pools[key];
      const available = keys.reduce((sum, bit) => sum + Number(!has(usedOn(used, side), bit)), 0);
      return Math.floor(available / shortest);
    });
    const mixedFloor = matchFacts(mixedDemands, used);
    const poolFloor = add(cost, add(relaxed.cost, mixedFloor.cost));
    if (best && compare(poolFloor, best.cost) >= 0) return;

    // Recheck the relaxed assignment with the actual runs. Complete it by matching mixed facts
    // against the occupied keys. If its score meets the bound, this branch is solved.
    const guide = relaxed.values.map(([run]) => run);
    const trial = guide.reduce((prefix, run, i) => take(prefix.used, prefix.cost, ordered[index + i].side, run), { used, cost });
    const fill = guide.length === 0 ? mixedFloor : matchFacts(mixedDemands, trial.used);
    const score = add(trial.cost, fill.cost);
    if (!best || compare(score, best.cost) < 0) best = { cost: score, runs: [...chosen, ...guide], mixed: fill.values };
    const domain = domainFloor(index, used);
    const independentSides = index === 0 && mixed.length > 0 && ordered.length > 0
      && ordered.every(({ side }) => side === ordered[0].side)
      && mixedDemands.every(({ side }) => side !== ordered[0].side);
    // In separate sides, each relaxation's sheet repeats equal its side repeats. At the
    // minimum side-repeat count the relaxed exposure cost remains a bound for any overlap.
    const sharedFloor: Cost = independentSides
      ? [poolFloor[0], Math.max(poolFloor[1], domain[1]), poolFloor[2], poolFloor[3], poolFloor[4]]
      : add(cost, add(domain, exposureFloor[index]));
    if (compare(poolFloor, best.cost) >= 0 || compare(sharedFloor, best.cost) >= 0) return;

    // A second lower bound matches individual facts across all remaining rows. It ignores the run
    // constraint but counts competing uses of every key, including between mixed and ordered rows.
    const suffix = ordered.slice(index);
    const factsFloor = matchFacts([...suffix.map(({ facts }) => facts), ...mixedDemands], used).cost;
    const floor = add(cost, add(factsFloor, [0, 0, 0, exposureFloor[index][3], ZERO[4]]));
    if (compare(floor, best.cost) >= 0) return;
    const bounds = [poolFloor, sharedFloor, floor];
    const byPool = matchPools(suffix, pools, best.cost[0] - cost[0], mixedDemands, used);
    if (byPool) {
      work.states += byPool.states;
      if (!byPool.bound) return;
      const bound = add(cost, byPool.bound);
      const assigned = byPool.assignment;
      if (assigned) {
        const score = add(cost, assigned.cost);
        if (compare(score, best.cost) < 0) best = { cost: score, runs: [...chosen, ...assigned.runs], mixed: assigned.mixed };
      }
      if (compare(bound, best.cost) >= 0) return;
      bounds.push(bound);
    }

    // A relaxed choice can fail matching or cost more on real rows. Fix one real row
    // at a time, and apply the same bound to the remaining domains and occupied keys.
    const { side, runs } = ordered[index];
    const next = runs.map((run) => ({ run, ...take(used, cost, side, run) }));
    next.sort((a, b) => compare(a.cost, b.cost) || Number(b.run === guide[0]) - Number(a.run === guide[0]));
    for (const option of next) {
      chosen.push(option.run);
      search(index + 1, option.used, option.cost);
      chosen.pop();
      if (bounds.some((bound) => compare(bound, best!.cost) >= 0)) break;
    }
  }

  search(0, [EMPTY, EMPTY], ZERO);
  const result = best!;
  const questions = (facts: Fact[]) => facts.map((f) => f.question);
  const selected: Choice = new Map(ordered.map(({ row }, i) => [row, questions(result.runs[i].facts)]));
  for (const [i, { row }] of mixed.entries()) {
    selected.set(row, [...(selected.get(row) ?? []), ...questions(result.mixed[i])]);
  }
  return selected;
}

export function selectRuns(rows: readonly Row[], seen: SeenBefore, work: SelectionWork = { states: 0 }): Choice {
  const components = groupsBySharedKeys(rows, (row) => row.runs?.flatMap((run) => run.map((q) => q.key)) ?? row.list.map((q) => q.key));
  return new Map(components.flatMap((group) => [...selectGroup(group, seen, work)]));
}
