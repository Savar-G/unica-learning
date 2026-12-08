// Which test questions are a topic's own (UNI-313, UNI-314). A question is known by what the child sees (its key), and a
// question that two or more topics give counts for none of them: the test could not tell which topic a right answer
// shows, and it never serves one prompt twice. This holds across the whole ladder, so `taken` holds the keys that another
// level gives. The freeze counts with this, and the ladder reader serves with it.

export interface Keyed {
  key: string;
}

/** Each topic's questions, once each by key, without a key that another topic gives or that `taken` holds. */
export function ownQuestions<T extends Keyed>(topics: readonly (readonly T[])[], taken: ReadonlySet<string> = new Set()): T[][] {
  const owners = new Map<string, number>();
  for (const one of topics) for (const key of new Set(one.map((q) => q.key))) owners.set(key, (owners.get(key) ?? 0) + 1);
  return topics.map((one) => {
    const seen = new Set<string>();
    return one.filter((q) => owners.get(q.key) === 1 && !taken.has(q.key) && !seen.has(q.key) && seen.add(q.key));
  });
}

/** Every key the topics give. */
export const keysOf = (topics: readonly (readonly Keyed[])[]): Set<string> => new Set(topics.flatMap((one) => one.map((q) => q.key)));

/** The keys that two or more of the levels give (each level as the set of its keys). */
export function sharedKeys(levels: readonly ReadonlySet<string>[]): Set<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const level of levels) for (const key of level) (seen.has(key) ? shared : seen).add(key);
  return shared;
}
