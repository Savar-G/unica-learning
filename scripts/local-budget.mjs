import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { gitCommonDir } from "./worktree-deps.mjs";

export function localBudgetDir(root) {
  return process.env.GITHUB_ACTIONS === "true" ? null : gitCommonDir(root);
}

// Each command already limits itself to two workers. Reserve both for its
// lifetime, including discovery. SQLite drops the lock even on abrupt exit.
// The shared Git directory keeps linked worktrees together. No rows are stored.
export async function withLocalBudget(dir, work) {
  if (!dir) return work();
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "local-checks.sqlite"));
  try {
    let waiting = false;
    for (;;) {
      try {
        db.exec("BEGIN IMMEDIATE");
        break;
      } catch (error) {
        if (error.errcode !== 5) throw error; // SQLITE_BUSY
        if (!waiting) console.error("Waiting for local checks in another worktree. Press Ctrl+C to cancel.");
        waiting = true;
        await delay(250);
      }
    }
    return await work();
  } finally {
    db.close();
  }
}
