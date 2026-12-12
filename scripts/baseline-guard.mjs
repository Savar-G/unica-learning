import { execFileSync } from "node:child_process";
import { checkDatabaseTests } from "./database-tests.mjs";
import { baseRevision } from "./rpc-compat.mjs";

// Compare to the deployed base, even when the proposed code and its proposed limits agree.
export function checkBaseline(root, next, defaultLimit) {
  const base = baseRevision(root);
  if (!base) return [];
  const file = "scripts/repo-guard-baseline.json";
  let old;
  try {
    old = JSON.parse(execFileSync("git", ["show", base + ":" + file], { cwd: root, encoding: "utf8", stdio: "pipe" }));
  } catch {
    return [{ rule: "baseline-unreadable", file,
      message: "Cannot compare limits. Check that " + file + " exists and contains valid JSON at " + base + "." }];
  }
  const violations = checkDatabaseTests(root, base);
  function reject(name) {
    violations.push({ rule: "baseline-increase", file,
      message: file + " relaxes " + name + ". Keep the previous limit or review a change to the rule." });
  }
  function check(name, value, limit) {
    if (!Number.isSafeInteger(value) || value < 0 || value > limit) reject(name);
  }
  const oldDefault = old.maxLinesDefault ?? defaultLimit;
  check("maxLinesDefault", next.maxLinesDefault ?? defaultLimit, oldDefault);
  for (const field of ["maxLines", "useEffectCounts", "suppressionCounts", "accentContrastCounts", "adhocEmailRegexCounts"]) {
    for (const [path, value] of Object.entries(next[field] ?? {})) {
      check(field + "." + path, value, old[field]?.[path] ?? (field === "maxLines" ? oldDefault : 0));
    }
  }
  for (const field of ["sprawlTests", "legacyMigrations"]) {
    const allowed = new Set(old[field]);
    for (const path of next[field] ?? []) if (!allowed.has(path)) reject(field + "." + path);
  }
  for (const field of ["migrationSqlEnforceAfter", "migrationSqlHistoricThrough"]) {
    const value = next[field];
    if (value !== undefined && (typeof value !== "string" || !/^\d{14}$/.test(value) || value > (old[field] ?? ""))) reject(field);
  }
  return violations;
}
