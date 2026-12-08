// The compare of two frozen versions: only the items whose hash differs, added or removed, by kind and place.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compareSnapshots } from "./snapshot-compare";
import { SNAPSHOT_ITEM_KINDS, type SnapshotManifestEntry } from "./types";

const hashArb = fc.stringMatching(/^[0-9a-f]{64}$/);
/** A manifest: unique kind and key, places from 0 within each kind. */
const manifestArb = fc.uniqueArray(fc.record({ kind: fc.constantFrom(...SNAPSHOT_ITEM_KINDS), key: fc.stringMatching(/^[a-z0-9-]{1,8}$/), hash: hashArb }), {
  selector: (e) => `${e.kind}/${e.key}`, maxLength: 30,
}).map((entries) => {
  const next = new Map<string, number>();
  return entries.map((e): SnapshotManifestEntry => {
    const position = next.get(e.kind) ?? 0;
    next.set(e.kind, position + 1);
    return { ...e, position };
  });
});

describe("compareSnapshots", () => {
  it("lists nothing for a version compared with itself, whatever the order of its manifest", () => {
    fc.assert(fc.property(manifestArb, (m) => {
      expect(compareSnapshots(m, m)).toEqual([]);
      expect(compareSnapshots(m, [...m].reverse())).toEqual([]);
    }));
  });

  it("lists exactly the one item whose hash changed", () => {
    fc.assert(fc.property(manifestArb.filter((m) => m.length > 0), fc.nat(), hashArb, (m, at, hash) => {
      const i = at % m.length;
      fc.pre(m[i].hash !== hash);
      const changed = m.map((e, j) => (j === i ? { ...e, hash } : e));
      expect(compareSnapshots(m, changed)).toEqual([{ kind: m[i].kind, key: m[i].key, change: "changed", from: m[i].hash, to: hash }]);
    }));
  });

  it("is the same list both ways, with added and removed swapped", () => {
    const swap = { added: "removed", removed: "added", changed: "changed" } as const;
    fc.assert(fc.property(manifestArb, manifestArb, (a, b) => {
      const key = (c: { kind: string; key: string }) => `${c.kind}/${c.key}`;
      const there = compareSnapshots(a, b).map((c) => `${key(c)} ${c.change}`).sort();
      const back = compareSnapshots(b, a).map((c) => `${key(c)} ${swap[c.change]}`).sort();
      expect(back).toEqual(there);
    }));
  });

  it("does not list an item that only moved, and sorts by kind, then place", () => {
    const e = (kind: SnapshotManifestEntry["kind"], key: string, position: number, hash: string): SnapshotManifestEntry => ({ kind, key, position, hash });
    const older = [e("sheet", "s1", 0, "a"), e("sheet", "s2", 1, "b"), e("question", "q1", 0, "c"), e("topic", "t1", 0, "d")];
    const newer = [e("sheet", "s2", 0, "b"), e("sheet", "s3", 1, "x"), e("question", "q1", 0, "c2"), e("topic", "t1", 0, "d2")];
    expect(compareSnapshots(older, newer).map((c) => `${c.kind} ${c.key} ${c.change}`)).toEqual([
      "topic t1 changed", "sheet s1 removed", "sheet s3 added", "question q1 changed",
    ]);
  });
});
