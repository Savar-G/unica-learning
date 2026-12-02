import { add, again, compare, match, ZERO, type Cost, type Demand } from "./selection-matching";

type Run = { mask: bigint; facts: readonly { bit: bigint }[]; cost: Cost; pool: number };
type Choice<T> = { cost: Cost; runs: T[] };
type Row<T> = { side: number; runs: readonly T[] };

function bestByCoverage<T extends Run>(runs: readonly T[], count: number, sideLimit: number) {
  const empty = BigInt(0);
  const levels = [new Map<bigint, Choice<T>>([[empty, { cost: ZERO, runs: [] }]])];
  for (let n = 0; n < count; n++) {
    const next = new Map<bigint, Choice<T>>();
    for (const [taken, previous] of levels[n]) for (const run of runs) {
      const repeats = run.facts.filter(({ bit }) => (taken & bit) !== empty).length;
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
interface Counted<T, F> { front: T[]; back: T[]; mixed: F[][]; cost: Cost }

const EMPTY = BigInt(0);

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

/**
 * Interchangeable ordered rows share run masks and costs. Choose how many of those rows and
 * how many facts from each mixed row each pool supplies. Pool scores add because their keys
 * are disjoint. Within a pool and side, the cheapest use of a coverage mask dominates.
 */
export function matchPools<T extends Run, F extends Fact>(
  rows: readonly Row<T>[], pools: readonly { keys: readonly bigint[] }[], sideLimit: number, mixed: readonly Demand<F>[],
) {
  const sides = [0, 1].map((side) => rows.filter((row) => row.side === side));
  const [needFront, needBack] = sides.map((own) => own.length);
  const dimensions = [needFront, needBack, ...mixed.map(({ count }) => count)];
  // These conditions bound the size of the tables. Other layouts use the general exact search.
  if (pools.some(({ keys }) => keys.length > 6) || dimensions.reduce((size, n) => size * (n + 1), 1) > 4096) return null;
  const runMaps = new Map(rows.map((row) => [row, new Map(row.runs.map((run) => [run.mask, run]))]));
  const interchangeable = sides.map((own) => {
    const model = own[0]?.runs ?? [];
    return own.every((row) => model.length === row.runs.length && model.every((run) => {
      const other = runMaps.get(row)!.get(run.mask);
      return other && (sideLimit === 0 || compare(run.cost, other.cost) === 0);
    }));
  });
  if (interchangeable.some((same) => !same)) return null;
  // With no repeats within a side, each run mask is used at most once. Each row avoids at
  // most one mask, so any subset of two or more selected masks can match every row. Only a
  // mask that all rows avoid must pay an unchanged-run cost.
  const [front, back] = sides.map((own) => (own[0]?.runs ?? []).map((run) => {
    if (sideLimit > 0) return run;
    const unchanged = Number(own.every((row) => runMaps.get(row)!.get(run.mask)!.cost[3] === 1));
    return { ...run, cost: [0, 0, run.cost[2], unchanged, run.cost[4]] as Cost };
  }));

  const stride = dimensions.map((_, i) => dimensions.slice(i + 1).reduce((prod, n) => prod * (n + 1), 1));
  const keysInRuns = new Set(pools.flatMap(({ keys }) => keys));
  const mixedOptions = mixed.map(({ options }) => new Map(options.map(({ value }) => [value.bit, value])));
  const outsideRuns = new Set(mixedOptions.flatMap((options) => [...options.keys()].filter((bit) => !keysInRuns.has(bit))));
  const partitions = [...pools, ...[...outsideRuns].map((bit) => ({ keys: [bit] }))].map(({ keys }) => ({
    keys, eligible: mixedOptions.map((options) => keys.flatMap((bit) => options.get(bit) ?? [])),
  }));
  if (partitions.some(({ eligible }) => eligible.reduce((sum, facts) => sum + facts.length, 0) > 10)) return null;

  const emptyMixed: F[][] = mixed.map(() => []);
  let current = new Map<number, Counted<T, F>>([[0, { front: [], back: [], mixed: emptyMixed, cost: ZERO }]]);
  let states = 0;
  for (const [pool, { keys, eligible }] of partitions.entries()) {
    const a = bestByCoverage(front.filter((run) => run.pool === pool), needFront, sideLimit);
    const b = bestByCoverage(back.filter((run) => run.pool === pool), needBack, sideLimit);
    const selections = eligible.map((facts, i) => subsets(facts, mixed[i].count));
    const local = new Map<number, Counted<T, F>>();
    for (const frontWays of a) for (const backWays of b) {
      for (const [mask, own] of frontWays) for (const [otherMask, other] of backWays) {
        const overlap = keys.filter((bit) => (mask & otherMask & bit) === bit).length;
        const selected: F[][] = [];
        function fill(i: number, frontKeys: bigint, backKeys: bigint, cost: Cost, countKey: number): void {
          if (cost[0] > sideLimit) return;
          if (i === mixed.length) {
            states++;
            const before = local.get(countKey);
            if (!before || compare(cost, before.cost) < 0) local.set(countKey, {
              front: own.runs, back: other.runs, mixed: [...selected], cost,
            });
            return;
          }
          const frontSide = mixed[i].side === 0;
          const side = frontSide ? frontKeys : backKeys;
          const sheet = frontKeys | backKeys;
          for (const option of selections[i]) {
            const count = (mask: bigint) => option.facts.filter(({ bit }) => (mask & bit) === bit).length;
            const next = add(cost, add(option.cost, again(count(side), count(sheet))));
            selected.push(option.facts);
            fill(i + 1, frontSide ? frontKeys | option.mask : frontKeys, frontSide ? backKeys : backKeys | option.mask,
              next, countKey + option.facts.length * stride[i + 2]);
            selected.pop();
          }
        }
        fill(0, mask, otherMask, add(add(own.cost, other.cost), again(0, overlap)),
          own.runs.length * stride[0] + other.runs.length * stride[1]);
      }
    }
    const next = new Map<number, Counted<T, F>>();
    for (const [allocatedCount, allocated] of current) for (const [added, part] of local) {
      const cost = add(allocated.cost, part.cost);
      if (allocated.front.length + part.front.length > needFront || allocated.back.length + part.back.length > needBack || cost[0] > sideLimit
        || allocated.mixed.some((facts, i) => facts.length + part.mixed[i].length > mixed[i].count)) continue;
      states++;
      const key = allocatedCount + added;
      const before = next.get(key);
      if (!before || compare(cost, before.cost) < 0) next.set(key, {
        front: [...allocated.front, ...part.front], back: [...allocated.back, ...part.back],
        mixed: allocated.mixed.map((facts, i) => [...facts, ...part.mixed[i]]), cost,
      });
    }
    current = next;
  }

  const selected = current.get(dimensions.reduce((sum, n, i) => sum + n * stride[i], 0))!;
  const chosen = [selected.front, selected.back];
  const links = match(rows.map((row) => ({
    side: row.side, count: 1, options: chosen[row.side].map(({ mask }, i) => {
      const run = runMaps.get(row)!.get(mask)!;
      return { key: i + row.side * needFront, cost: run.cost, value: run };
    }),
  })), () => 1);
  return { cost: selected.cost, runs: links.values.map(([run]) => run), mixed: selected.mixed, states };
}
