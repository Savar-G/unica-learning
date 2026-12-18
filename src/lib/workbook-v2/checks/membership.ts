import type { SnapshotRow } from "../bank/snapshot";
import { canonicalJson } from "../hash";
import { questionKey } from "../shapes/shape";

const MOST_READ = 20_000;
const SEED = "membership-check";

export type RowHas = (row: Pick<SnapshotRow, "shape" | "limits">, question: unknown) => boolean | null;

export function rowMembership(byIdentity = false): RowHas {
  const forms = new Map<string, ReadonlySet<string> | null>();
  return ({ shape, limits }, question) => {
    const useIdentity = byIdentity && shape.identity !== undefined;
    if (!useIdentity && shape.contains) return shape.contains(question, limits);
    const key = (value: unknown) => useIdentity ? questionKey(shape, value) : canonicalJson(value);
    const id = `${shape.id} ${shape.version} ${canonicalJson(limits)}`;
    let known = forms.get(id);
    if (known === undefined) {
      const space = shape.list ? null : shape.space?.(limits);
      known = shape.list ? new Set(shape.list(limits).map(key))
        : space && space.count <= MOST_READ ? new Set(Array.from({ length: space.count }, (_, i) => key(space.at(i, SEED).question)))
          : null;
      forms.set(id, known);
    }
    return known ? known.has(key(question)) : null;
  };
}
