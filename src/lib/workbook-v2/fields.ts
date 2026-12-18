export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function wholeFields<K extends string>(given: unknown, names: readonly K[]): Record<K, number> | null {
  if (!isRecord(given)) return null;
  const out = {} as Record<K, number>;
  for (const name of names) {
    const value = given[name];
    if (typeof value !== "number" || !Number.isSafeInteger(value)) return null;
    out[name] = value;
  }
  return out;
}
