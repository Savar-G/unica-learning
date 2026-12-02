import { add, again, compare, matchDistinct, ZERO, type Cost, type Demand } from "./selection-matching";

/** Split rows (or runs) whose eligible question keys do not intersect. */
export function groupsBySharedKeys<T, K>(values: readonly T[], keysOf: (value: T) => Iterable<K>): T[][] {
  const parents = values.map((_, i) => i);
  const root = (i: number): number => {
    while (parents[i] !== i) i = parents[i] = parents[parents[i]];
    return i;
  };
  const owner = new Map<K, number>();
  values.forEach((value, i) => {
    for (const key of keysOf(value)) {
      const previous = owner.get(key);
      if (previous === undefined) owner.set(key, i);
      else parents[root(i)] = root(previous);
    }
  });
  const components = new Map<number, T[]>();
  values.forEach((value, i) => {
    const id = root(i);
    const group = components.get(id) ?? [];
    group.push(value);
    components.set(id, group);
  });
  return [...components.values()];
}

type Run = { mask: bigint; facts: readonly { bit: bigint }[]; cost: Cost; pool: number };
type Choice<T> = { cost: Cost; runs: T[] };
type Row<T> = { side: number; runs: readonly T[] };

function bestByCoverage<T extends Run>(runs: readonly T[], count: number, sideLimit: number, used: bigint) {
  const levels = [new Map<bigint, Choice<T>>([[used, { cost: ZERO, runs: [] }]])];
  for (let n = 0; n < count; n++) {
    const next = new Map<bigint, Choice<T>>();
    for (const [taken, previous] of levels[n]) for (const run of runs) {
      const repeats = run.facts.filter(({ bit }) => (taken & bit) !== EMPTY).length;
      const cost = add(previous.cost, add(run.cost, again(repeats, repeats)));
      if (cost[0] > sideLimit) continue;
      const mask = taken | run.mask;
      const before = next.get(mask);
      if (!before || compare(cost, before.cost) < 0) next.set(mask, { cost, runs: [...previous.runs, run] });
    }
    if (next.size === 0) break;
    levels.push(next);
  }
  return levels;
}

type Fact = { bit: bigint; cost: Cost };
interface Counted<T, F> { runs: T[][]; mixed: F[][]; cost: Cost }

const EMPTY = BigInt(0);
const withKeys = (masks: readonly bigint[], side: number, mask: bigint) =>
  side === 0 ? [masks[0] | mask, masks[1]] : [masks[0], masks[1] | mask];

function subsets<F extends Fact>(facts: readonly F[], limit: number) {
  const options: { facts: F[]; mask: bigint; cost: Cost }[] = [{ facts: [], mask: EMPTY, cost: ZERO }];
  for (const fact of facts) {
    const before = options.filter((choice) => choice.facts.length < limit);
    for (const choice of before) options.push({
      facts: [...choice.facts, fact], mask: choice.mask | fact.bit, cost: add(choice.cost, fact.cost),
    });
  }
  return options;
}

function poolDomains<T extends Run>(rows: readonly Row<T>[]) {
  const bySize = new Map<string, Row<T>[]>();
  for (const row of rows) {
    const key = `${row.side}/${row.runs[0].facts.length}`;
    const same = bySize.get(key) ?? [];
    same.push(row);
    bySize.set(key, same);
  }
  return [...bySize.values()].flatMap((own) => groupsBySharedKeys(own, (row) => row.runs.map(({ mask }) => mask)));
}

/**
 * Pool scores add because their keys are disjoint. For each side and length, rows that
 * share run masks can use the union of their domains, priced at the cheapest eligible row.
 * The chosen masks still need a legal assignment to the original rows.
 */
export function matchPools<T extends Run, F extends Fact>(
  rows: readonly Row<T>[], pools: readonly { keys: readonly bigint[] }[], sideLimit: number, mixed: readonly Demand<F>[],
  used: readonly [bigint, bigint],
) {
  if (sideLimit < 0 || pools.some(({ keys }) => keys.length > 6)) return null;
  const groups = poolDomains(rows);
  const dimensions = [...groups.map((own) => own.length), ...mixed.map(({ count }) => count)];
  // Bound the size of the count table. Larger tables use the general exact search.
  if (dimensions.reduce((size, n) => size * (n + 1), 1) > 8192) return null;
  const runMaps = new Map(rows.map((row) => [row, new Map(row.runs.map((run) => [run.mask, run]))]));
  const domains = groups.map((own) => {
    const options = new Map<bigint, T>();
    for (const { runs } of own) for (const run of runs) {
      const prior = options.get(run.mask);
      if (!prior || compare(run.cost, prior.cost) < 0) options.set(run.mask, run);
    }
    return { side: own[0].side, count: own.length, runs: [...options.values()] };
  });

  const stride = dimensions.map((_, i) => dimensions.slice(i + 1).reduce((prod, n) => prod * (n + 1), 1));
  const keysInRuns = new Set(pools.flatMap(({ keys }) => keys));
  const mixedOptions = mixed.map(({ options }) => new Map(options.map(({ value }) => [value.bit, value])));
  const outsideRuns = new Set(mixedOptions.flatMap((options) => [...options.keys()].filter((bit) => !keysInRuns.has(bit))));
  const partitions = [...pools, ...[...outsideRuns].map((bit) => ({ keys: [bit] }))].map(({ keys }) => ({
    keys, eligible: mixedOptions.map((options) => keys.flatMap((bit) => options.get(bit) ?? [])),
  }));
  if (partitions.some(({ eligible }) => eligible.reduce((sum, facts) => sum + facts.length, 0) > 10)) return null;

  let current = new Map<number, Counted<T, F>>([[0, { runs: groups.map(() => []), mixed: mixed.map(() => []), cost: ZERO }]]);
  let states = 0;
  for (const [pool, { keys, eligible }] of partitions.entries()) {
    const maskOfPool = keys.reduce((mask, bit) => mask | bit, EMPTY);
    const fixed = used.map((mask) => mask & maskOfPool);
    const countKeys = (mask: bigint) => keys.filter((bit) => (mask & bit) === bit).length;
    const fixedOverlap = countKeys(fixed[0] & fixed[1]);
    const coverage = domains.map(({ side, count, runs }) =>
      bestByCoverage(runs.filter((run) => run.pool === pool), count, sideLimit, fixed[side]));
    const selections = eligible.map((facts, i) => subsets(facts, mixed[i].count));
    const local = new Map<number, Counted<T, F>>();
    const chosenRuns: T[][] = [];
    const chosenFacts: F[][] = [];

    function fillMixed(i: number, masks: readonly bigint[], cost: Cost, countKey: number): void {
      if (cost[0] > sideLimit) return;
      if (i === mixed.length) {
        states++;
        const before = local.get(countKey);
        if (!before || compare(cost, before.cost) < 0) local.set(countKey, {
          runs: [...chosenRuns], mixed: [...chosenFacts], cost,
        });
        return;
      }
      const side = mixed[i].side;
      const sheet = masks[0] | masks[1];
      for (const option of selections[i]) {
        const next = add(cost, add(option.cost, again(countKeys(masks[side] & option.mask), countKeys(sheet & option.mask))));
        chosenFacts.push(option.facts);
        fillMixed(i + 1, withKeys(masks, side, option.mask), next, countKey + option.facts.length * stride[domains.length + i]);
        chosenFacts.pop();
      }
    }

    function fillOrdered(i: number, masks: readonly bigint[], cost: Cost, countKey: number): void {
      if (cost[0] > sideLimit) return;
      if (i === domains.length) {
        fillMixed(0, masks, add(cost, again(0, countKeys(masks[0] & masks[1]) - fixedOverlap)), countKey);
        return;
      }
      const { side } = domains[i];
      for (const counts of coverage[i]) for (const [mask, part] of counts) {
        // Coverage already counts repeats inside this domain and against the fixed prefix.
        const repeats = countKeys(mask & masks[side] & ~fixed[side]);
        chosenRuns.push(part.runs);
        fillOrdered(i + 1, withKeys(masks, side, mask), add(cost, add(part.cost, again(repeats, repeats))),
          countKey + part.runs.length * stride[i]);
        chosenRuns.pop();
      }
    }

    fillOrdered(0, fixed, ZERO, 0);

    const next = new Map<number, Counted<T, F>>();
    for (const [allocatedCount, allocated] of current) for (const [added, part] of local) {
      const cost = add(allocated.cost, part.cost);
      if (cost[0] > sideLimit || allocated.runs.some((run, i) => run.length + part.runs[i].length > dimensions[i])
        || allocated.mixed.some((facts, i) => facts.length + part.mixed[i].length > mixed[i].count)) continue;
      states++;
      const key = allocatedCount + added;
      const before = next.get(key);
      if (!before || compare(cost, before.cost) < 0) next.set(key, {
        runs: allocated.runs.map((runs, i) => [...runs, ...part.runs[i]]),
        mixed: allocated.mixed.map((facts, i) => [...facts, ...part.mixed[i]]), cost,
      });
    }
    current = next;
  }

  const selected = current.get(dimensions.reduce((sum, n, i) => sum + n * stride[i], 0));
  if (!selected) return { states }; // Even the relaxed domain cannot meet the side-repeat cap.
  const groupOf = new Map<Row<T>, { options: T[]; offset: number }>();
  let offset = 0;
  groups.forEach((own, i) => {
    const options = selected.runs[i];
    for (const row of own) groupOf.set(row, { options, offset });
    offset += options.length;
  });
  const demands = rows.map((row) => {
    const { options, offset } = groupOf.get(row)!;
    return { side: row.side, count: 1, options: options.flatMap(({ mask }, i) => {
      const run = runMaps.get(row)!.get(mask);
      return run ? [{ key: i + offset, cost: run.cost, value: run }] : [];
    }) };
  });
  const links = matchDistinct(demands);
  if (!links) return { bound: selected.cost, states };

  // Assignment keeps every mask, so only the row-specific unchanged-run score can change.
  const priced = selected.runs.flat().reduce((sum, run) => sum + run.cost[3], 0);
  const [side, sheet, seen, unchanged, age] = selected.cost;
  const cost: Cost = [side, sheet, seen, unchanged - priced + links.cost[3], age];
  return { bound: selected.cost, states, assignment: { cost, runs: links.values.map(([run]) => run), mixed: selected.mixed } };
}
