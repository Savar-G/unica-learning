import { pick } from "../hash";
import { questionKey } from "../shapes/shape";
import type { AskedRow, Question, Row, SeenBefore } from "./row-questions";

type Choice = Map<AskedRow, Question[]>;
type Cost = [repeats: number, overlap: number, seen: number, last: number, age: number];
type Keys = ReadonlySet<string>;
type Run = { questions: Question[]; keys: Set<string>; cost: Cost };

export const ORDERED_SEARCH_LIMIT = 20_000;
export interface SelectionWork { states: number }
const compare = (a: Cost, b: Cost): number => {
  const first = a.findIndex((n, i) => n !== b[i]);
  return first === -1 ? 0 : a[first] - b[first];
};
const add = (a: Cost, b: Cost): Cost => [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3], a[4] + b[4]];
const ZERO: Cost = [0, 0, 0, 0, 0];

function rotate<T>(values: readonly T[], at: number): T[] {
  return [...values.slice(at), ...values.slice(0, at)];
}

/** Groups of choices connected by shared questions. Choices in different groups can use no common question. */
function groups<T>(values: readonly T[], keysOf: (value: T) => Iterable<string>): T[][] {
  const parents = values.map((_, i) => i);
  const root = (i: number): number => {
    while (parents[i] !== i) i = parents[i] = parents[parents[i]];
    return i;
  };
  const owner = new Map<string, number>();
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

/** An upper bound on the number of disjoint runs. Moving a run between pools cannot make two intersecting runs fit. */
function runCapacity(options: readonly Run[][]): number {
  const unique = new Map<string, Run>();
  for (const run of options.flat()) unique.set(JSON.stringify([...run.keys].sort()), run);
  return groups([...unique.values()], (run) => run.keys).reduce((sum, pool) => {
    const keys = new Set(pool.flatMap((run) => [...run.keys]));
    const shortest = Math.min(...pool.map((run) => run.keys.size));
    const bySize = Math.floor(keys.size / shortest);
    return sum + Math.min(pool.length, bySize);
  }, 0);
}

interface Edge { to: number; capacity: number; cost: Cost; reverse: Edge }

function mixedRepeats(rows: readonly Row[], choices: ReadonlyMap<string, { cost: Cost }>, taken: Keys): Choice {
  const keys = [...choices.keys()];
  const sink = 1 + rows.length + keys.length;
  const graph: Edge[][] = Array.from({ length: sink + 1 }, () => []);
  function connect(from: number, to: number, capacity: number, cost: Cost): Edge {
    const forward = { to, capacity, cost } as Edge;
    const reverse: Edge = { to: from, capacity: 0, cost: [-cost[0], -cost[1], -cost[2], -cost[3], -cost[4]], reverse: forward };
    forward.reverse = reverse;
    graph[from].push(forward);
    graph[to].push(reverse);
    return forward;
  }
  const keyNode = new Map(keys.map((key, i) => [key, 1 + rows.length + i]));
  for (const key of keys) {
    const node = keyNode.get(key)!;
    if (!taken.has(key)) connect(node, sink, 1, [0, choices.get(key)!.cost[1], 0, 0, 0]);
    connect(node, sink, rows.length, [1, 0, 0, 0, 0]);
  }
  const links = rows.map((row, i) => {
    connect(0, i + 1, row.items, ZERO);
    const options = rotate(row.list, pick(row.seedOf(0, 0), row.list.length));
    return options.map((question) => {
      const { cost } = choices.get(question.key)!;
      return { question, edge: connect(i + 1, keyNode.get(question.key)!, 1, [0, 0, cost[2], 0, cost[4]]) };
    });
  });
  // Augment one question at a time. Residual paths can move earlier questions between rows.
  const items = rows.reduce((sum, row) => sum + row.items, 0);
  for (let count = 0; count < items; count++) {
    const distance: (Cost | undefined)[] = Array(graph.length).fill(undefined);
    const previous: (Edge | undefined)[] = Array(graph.length).fill(undefined);
    const pending = new Set([0]);
    distance[0] = ZERO;
    while (pending.size > 0) {
      const from = pending.values().next().value!;
      pending.delete(from);
      for (const edge of graph[from]) {
        if (edge.capacity === 0) continue;
        const next = add(distance[from]!, edge.cost);
        const current = distance[edge.to];
        if (current && compare(next, current) >= 0) continue;
        distance[edge.to] = next;
        previous[edge.to] = edge;
        pending.add(edge.to);
      }
    }
    if (!previous[sink]) throw new Error("a mixed row has too few questions");
    for (let node = sink; node !== 0;) {
      const edge = previous[node]!;
      edge.capacity--;
      edge.reverse.capacity++;
      node = edge.reverse.to;
    }
  }
  return new Map(rows.map((row, i) => [row, links[i].filter(({ edge }) => edge.capacity === 0).map(({ question }) => question)]));
}

function mixedPicker(rows: readonly Row[], price: (key: string) => Cost) {
  const seats = rows.flatMap((row) => Array.from({ length: row.items }, (_, index) => {
    const seed = row.seedOf(index, 0);
    const first = questionKey(row.shape, row.shape.generate(row.limits, seed).question);
    const choices = rotate(row.list, pick(row.seedOf(index, 1), row.list.length));
    return { row, choices: choices.sort((a, b) => Number(b.key === first) - Number(a.key === first)) };
  }));
  const choices = new Map<string, { seat: number; question: Question; preference: number }[]>();
  seats.forEach(({ choices: options }, seat) => options.forEach((question, preference) => {
    const offered = choices.get(question.key) ?? [];
    offered.push({ seat, question, preference });
    choices.set(question.key, offered);
  }));
  const keys = [...choices].map(([key, offered]) => ({
    key, cost: price(key), offered: offered.sort((a, b) => a.preference - b.preference),
  })).sort((a, b) => compare(a.cost, b.cost) || a.offered[0].preference - b.offered[0].preference);

  // Greedy weighted matching on question keys. An augmenting path keeps all the lower-cost keys already assigned.
  return (taken: Keys, repeats: boolean): Choice | null => {
    const assigned: (Question | undefined)[] = Array(seats.length).fill(undefined);
    const give = (offers: typeof keys[number]["offered"], visited: Set<number>): boolean => offers.some(({ seat, question }) => {
      if (visited.has(seat)) return false;
      visited.add(seat);
      const current = assigned[seat];
      if (current && !give(choices.get(current.key)!, visited)) return false;
      assigned[seat] = question;
      return true;
    });
    let size = 0;
    for (const { key, offered } of keys) {
      if (size === seats.length) break;
      if (!taken.has(key) && give(offered, new Set())) size++;
    }
    if (size < seats.length) {
      return repeats ? mixedRepeats(rows, new Map(keys.map(({ key, cost }) => [key, { cost }])), taken) : null;
    }
    const result: Choice = new Map();
    seats.forEach(({ row }, i) => {
      const own = result.get(row) ?? [];
      own.push(assigned[i]!);
      result.set(row, own);
    });
    return result;
  };
}

function selectGroup(rows: readonly Row[], taken: Keys, stale: Keys, seen: SeenBefore, repeats: boolean, work: SelectionWork, overlap?: (chosen: Choice) => number): Choice | null {
  const price = (key: string): Cost => [0, Number(stale.has(key)), Number(seen.recency.has(key)), 0, (seen.recency.get(key) ?? -1) + 1];
  const ordered = rows.filter((row) => row.runs).map((row) => {
    const last = seen.lastOfRow.get(row.id)?.join("\n");
    const runs = row.runs!;
    const options = rotate(runs, pick(row.seedOf(0, 0), runs.length)).flatMap((questions): Run[] => {
      const keys = new Set(questions.map((q) => q.key));
      if ([...keys].some((key) => taken.has(key))) return [];
      const cost = questions.reduce((sum, q) => add(sum, price(q.key)), ZERO);
      cost[3] = Number(last === questions.map((q) => q.key).join("\n"));
      return [{ questions, keys, cost }];
    }).sort((a, b) => compare(a.cost, b.cost));
    return { row, options };
  }).sort((a, b) => a.options.length - b.options.length);
  if (ordered.some(({ options }) => options.length === 0)) return null;
  const missingRuns = Math.max(0, ordered.length - runCapacity(ordered.map(({ options }) => options)));
  if (!repeats && missingRuns > 0) return null;

  const minimumOverlap = overlap || repeats ? 0 : Math.max(0, ordered.length - runCapacity(ordered.map(({ options }) => options.filter((run) => run.cost[1] === 0))));
  const mixed = rows.filter((row) => !row.runs);
  const assign = mixedPicker(mixed, price);
  // Without ordered runs, the matching is the complete selection.
  if (ordered.length === 0) return assign(taken, repeats);
  const costOf = (choice: Choice) => [...choice.values()].flat().reduce((sum, q) => add(sum, price(q.key)), ZERO);
  const mixedFloor: Cost = [0, 0, 0, 0, 0];
  for (const row of mixed) {
    const costs = row.list.map((q) => price(q.key));
    for (const i of [2, 4] as const) mixedFloor[i] += costs.map((cost) => cost[i]).sort((a, b) => a - b).slice(0, row.items).reduce((sum, value) => sum + value, 0);
  }
  const lower: Cost[] = Array(ordered.length + 1);
  lower[ordered.length] = mixedFloor;
  for (let i = ordered.length - 1; i >= 0; i--) {
    const options = ordered[i].options;
    const floors: Cost = [0, 0, Math.min(...options.map(({ cost }) => cost[2])), Math.min(...options.map(({ cost }) => cost[3])), Math.min(...options.map(({ cost }) => cost[4]))];
    lower[i] = add(lower[i + 1], floors);
  }
  const chosen: Choice = new Map();
  let best: { choice: Choice; cost: Cost } | null = null;
  let limited = false;
  const startWork = work.states;
  const visited = new Map<string, Cost>();
  const search = (index: number, used: Set<string>, cost: Cost) => {
    const floor = add(cost, lower[index]);
    floor[0] = Math.max(floor[0], missingRuns);
    // The printed overlap can change after a legal swap.
    floor[1] = Math.max(minimumOverlap, overlap ? 0 : [...used].filter((key) => stale.has(key)).length);
    if (best && compare(floor, best.cost) >= 0) return;
    if (!overlap && index < ordered.length) {
      const state = JSON.stringify([index, [...used].sort()]);
      const previous = visited.get(state);
      if (previous && compare(previous, cost) <= 0) return;
      visited.set(state, cost);
    }
    if (index === ordered.length) {
      const placed = assign(used, repeats);
      if (!placed) return;
      const choice: Choice = new Map([...chosen, ...placed]);
      const score = add(cost, costOf(placed));
      const keys = [...choice.values()].flat().map((q) => q.key);
      score[0] = keys.length - new Set(keys).size;
      score[1] = overlap ? overlap(choice) : new Set(keys.filter((key) => stale.has(key))).size;
      if (!best || compare(score, best.cost) < 0) best = { choice, cost: score };
      return;
    }
    const { row, options } = ordered[index];
    const ranked = options.map((run) => ({ run, duplicates: [...run.keys].filter((key) => used.has(key)).length }));
    if (repeats) ranked.sort((a, b) => a.duplicates - b.duplicates);
    for (const { run, duplicates } of ranked) {
      if (work.states - startWork >= ORDERED_SEARCH_LIMIT) { limited = true; return; }
      work.states++;
      if (!repeats && duplicates > 0) continue;
      chosen.set(row, run.questions);
      const next = add(cost, run.cost);
      next[0] += duplicates;
      search(index + 1, new Set([...used, ...run.keys]), next);
      if (limited || best && compare(floor, best.cost) >= 0) break;
    }
    chosen.delete(row);
  };
  search(0, new Set(taken), ZERO);
  const result = best as { choice: Choice } | null;
  if (limited && !result) throw new Error("ordered question selection reached its search limit before proving capacity");
  return result?.choice ?? null;
}

export function selectRuns(rows: readonly Row[], taken: Keys, stale: Keys, seen: SeenBefore, repeats: boolean, overlap?: (chosen: Choice) => number, work: SelectionWork = { states: 0 }): Choice | null {
  const components = overlap ? [rows] : groups(rows, (row) => row.runs?.flatMap((run) => run.map((q) => q.key)) ?? row.list.map((q) => q.key));
  const result: Choice = new Map();
  for (const group of components) {
    const chosen = selectGroup(group, taken, stale, seen, repeats, work, overlap);
    if (!chosen) return null;
    for (const [row, questions] of chosen) result.set(row, questions);
  }
  return result;
}
