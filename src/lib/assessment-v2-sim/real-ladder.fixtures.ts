// Manifest levels for the tests of the real ladder (UNI-331): structure only, as real-ladder.json holds it.
import type { RealLevel } from "./real-ladder";

/** A valid level: `topics` topics in 3 groups ending at `keys`, the `untested` topic numbers, and links by topic number. */
export function realLevel(name: string, options: { topics?: number; keys?: number[]; untested?: number[]; links?: Record<number, string[]> } = {}): RealLevel {
  const { topics = 20, keys = [7, 13, 20], untested = [], links = {} } = options;
  return {
    name,
    groups: keys.map((keyTopic) => ({ keyTopic })),
    topics: Array.from({ length: topics }, (_, i) => ({ code: `${name}-${i + 1}`, tested: !untested.includes(i + 1), buildsOn: links[i + 1] ?? [] })),
  };
}
