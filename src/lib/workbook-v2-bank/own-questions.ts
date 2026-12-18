export interface Keyed {
  key: string;
}

export function ownQuestions<T extends Keyed>(topics: readonly (readonly T[])[], taken: ReadonlySet<string> = new Set()): T[][] {
  const owners = new Map<string, number>();
  for (const one of topics) for (const key of new Set(one.map((q) => q.key))) owners.set(key, (owners.get(key) ?? 0) + 1);
  return topics.map((one) => {
    const seen = new Set<string>();
    return one.filter((q) => owners.get(q.key) === 1 && !taken.has(q.key) && !seen.has(q.key) && seen.add(q.key));
  });
}

export const keysOf = (topics: readonly (readonly Keyed[])[]): Set<string> => new Set(topics.flatMap((one) => one.map((q) => q.key)));

export function sharedKeys(levels: readonly ReadonlySet<string>[]): Set<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const level of levels) for (const key of level) (seen.has(key) ? shared : seen).add(key);
  return shared;
}
