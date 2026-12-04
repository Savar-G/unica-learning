import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { keysOf, ownQuestions, sharedKeys } from "./own-questions";

const q = (key: string, id = key) => ({ id, key });
const keyLists = fc.array(fc.array(fc.constantFrom("a", "b", "c", "d", "e", "f").map((key) => q(key)), { maxLength: 6 }), { maxLength: 5 });

describe("own questions", () => {
  it.each([
    ["keeps a key one topic gives, once", [[q("a"), q("a", "a2"), q("b")]], [], [["a", "b"]]],
    ["drops a key two topics give from both", [[q("a"), q("b")], [q("b"), q("c")]], [], [["a"], ["c"]]],
    ["drops a key another level gives", [[q("a"), q("b")]], ["b"], [["a"]]],
  ] as const)("%s", (_, topics, taken, own) => {
    expect(ownQuestions(topics, new Set(taken)).map((one) => one.map((x) => x.key))).toEqual(own);
  });

  it("gives each key to at most one topic of all the levels, and every key one topic alone gives to that topic", () => {
    fc.assert(fc.property(keyLists, keyLists, (level, other) => {
      const shared = sharedKeys([keysOf(level), keysOf(other)]);
      const [mine, theirs] = [ownQuestions(level, shared), ownQuestions(other, shared)];
      const kept = [...mine, ...theirs].flatMap((one) => one.map((x) => x.key));
      expect(new Set(kept).size).toBe(kept.length);
      for (const [i, topic] of level.entries()) {
        for (const { key } of topic) {
          const alone = level.every((one, j) => j === i || !one.some((x) => x.key === key)) && !keysOf(other).has(key);
          expect(mine[i].some((x) => x.key === key)).toBe(alone);
        }
      }
    }));
  });

  it("finds the keys that two or more levels give", () => {
    expect([...sharedKeys([new Set(["a", "b"]), new Set(["b", "c"]), new Set(["c", "d"])])].sort()).toEqual(["b", "c"]);
  });
});
