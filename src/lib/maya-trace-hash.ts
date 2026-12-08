// The question package hash of Maya's trace, split out of src/lib/maya-trace.ts: canonical JSON with sorted keys and its
// sha256. Uses node:crypto (server and scripts only).
import { createHash } from "node:crypto";

/** JSON with sorted keys, so the same package always gives the same hash. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** The question package hash: "sha256:" and the hex digest of its canonical JSON. */
export function packageHash(pkg: unknown): string {
  return `sha256:${createHash("sha256").update(canonical(pkg)).digest("hex")}`;
}
