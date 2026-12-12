import { spawn } from "node:child_process";
import { constants } from "node:os";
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
    const controller = new AbortController();
    const stop = signal => controller.abort(signal);
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
    for (const signal of signals) process.on(signal, stop);
    try {
      return await work(controller.signal);
    } finally {
      for (const signal of signals) process.off(signal, stop);
      if (controller.signal.aborted) process.exitCode = 128 + constants.signals[controller.signal.reason];
    }
  } finally {
    db.close();
  }
}

// On POSIX give each check its own process group so a targeted cancellation
// reaches workers too. Keep the queue reserved through asynchronous cleanup.
export function runCheckProcess(command, args, { signal, capture = false, ...options } = {}) {
  if (signal?.aborted) return Promise.resolve({ code: 1, output: "Cancelled" });
  const group = Boolean(signal) && process.platform !== "win32";
  const stdio = capture ? ["ignore", "pipe", capture === "stdout" ? "inherit" : "pipe"] : "inherit";
  const child = spawn(command, args, { ...options, detached: group, stdio });
  let output = "", timer, forced = false;
  child.stdout?.setEncoding("utf8").on("data", chunk => { output += chunk; });
  child.stderr?.setEncoding("utf8").on("data", chunk => { output += chunk; });

  function send(name) {
    if (!child.pid) return false;
    try {
      return group ? process.kill(-child.pid, name) : child.kill(name);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
      return false;
    }
  }
  function cancel() {
    send(signal.reason);
    timer = setTimeout(() => { forced = true; send("SIGKILL"); }, 3000);
  }
  signal?.addEventListener("abort", cancel, { once: true });
  return new Promise(resolve => {
    child.on("error", error => { output += error.message; });
    child.on("close", async code => {
      signal?.removeEventListener("abort", cancel);
      // The group leader can exit before its workers. Allow their cleanup
      // until the same deadline, even if they inherited the terminal.
      if (timer && group) {
        while (!forced && send(0)) await delay(25);
      }
      clearTimeout(timer);
      resolve({ code: signal?.aborted ? 1 : code ?? 1, output });
    });
  });
}
