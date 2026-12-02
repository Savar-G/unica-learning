/** Compare side repeats, sheet repeats, seen facts, unchanged runs, then age. */
export type Cost = readonly [number, number, number, number, bigint];
export const ZERO: Cost = [0, 0, 0, 0, BigInt(0)];

export function compare(a: Cost, b: Cost): number {
  for (let i = 0 as 0 | 1 | 2 | 3; i < 4; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return Number(a[4] > b[4]) - Number(a[4] < b[4]);
}

export const add = (a: Cost, b: Cost): Cost => [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3], a[4] + b[4]];
export const again = (side: number, sheet: number): Cost => [side, sheet, 0, 0, ZERO[4]];

export interface Demand<T> {
  side: number;
  count: number;
  options: readonly { key: number; cost: Cost; value: T }[];
}

interface Edge { to: number; capacity: number; cost: Cost; reverse: number }

/**
 * Minimum-cost assignment. The first uses of a key have no repeat cost, up to the free capacity
 * for its side and for the sheet. Residual paths can move earlier choices between rows.
 */
function minimumCost<T>(demands: readonly Demand<T>[], free: (key: number, side?: number) => number, repeats: boolean) {
  const source = 0, sink = 1;
  const graph: Edge[][] = [[], []];
  const node = () => graph.push([]) - 1;
  function connect(from: number, to: number, capacity: number, cost: Cost): Edge {
    const forward = { to, capacity, cost, reverse: graph[to].length };
    graph[to].push({ to: from, capacity: 0, cost: [-cost[0], -cost[1], -cost[2], -cost[3], -cost[4]], reverse: graph[from].length });
    graph[from].push(forward);
    return forward;
  }
  const total = demands.reduce((sum, demand) => sum + demand.count, 0);
  const shared = new Map<number, number>();
  const bySide = [new Map<number, number>(), new Map<number, number>()];
  function place(key: number, side: number): number {
    const known = bySide[side].get(key);
    if (known !== undefined) return known;
    let sheet = shared.get(key);
    if (sheet === undefined) {
      sheet = node();
      shared.set(key, sheet);
      connect(sheet, sink, free(key), ZERO);
      if (repeats) connect(sheet, sink, total, again(0, 1));
    }
    const own = node();
    bySide[side].set(key, own);
    connect(own, sheet, free(key, side), ZERO);
    if (repeats) connect(own, sheet, total, again(1, 0));
    return own;
  }

  const links = demands.map(({ side, count, options }) => {
    const row = node();
    connect(source, row, count, ZERO);
    return options.map(({ key, cost, value }) => ({ value, edge: connect(row, place(key, side), 1, cost) }));
  });
  let cost = ZERO;
  for (let sent = 0; sent < total; sent++) {
    const distance: (Cost | undefined)[] = Array(graph.length).fill(undefined);
    const previous = new Int32Array(graph.length);
    const edges: (Edge | undefined)[] = Array(graph.length).fill(undefined);
    const pending = new Set([source]);
    distance[source] = ZERO;
    while (pending.size > 0) {
      const from = pending.values().next().value!;
      pending.delete(from);
      for (const edge of graph[from]) {
        if (edge.capacity === 0) continue;
        const next = add(distance[from]!, edge.cost);
        const current = distance[edge.to];
        if (current && compare(next, current) >= 0) continue;
        distance[edge.to] = next;
        previous[edge.to] = from;
        edges[edge.to] = edge;
        pending.add(edge.to);
      }
    }
    if (!distance[sink]) return null;
    cost = add(cost, distance[sink]);
    for (let at = sink; at !== source; at = previous[at]) {
      const edge = edges[at]!;
      edge.capacity--;
      graph[at][edge.reverse].capacity++;
    }
  }
  return { cost, values: links.map((row) => row.filter(({ edge }) => edge.capacity === 0).map(({ value }) => value)) };
}

export function match<T>(demands: readonly Demand<T>[], free: (key: number, side?: number) => number) {
  const result = minimumCost(demands, free, true);
  if (!result) throw new Error("a listed row has too few questions");
  return result;
}

/** Each key denotes one slot. A full assignment must use each slot at most once. */
export function matchDistinct<T>(demands: readonly Demand<T>[]) {
  return minimumCost(demands, () => 1, false);
}
