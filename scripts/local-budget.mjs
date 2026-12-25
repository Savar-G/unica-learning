import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { gitCommonDir } from "./worktree-deps.mjs";

export function localBudgetDir(root) {
  return process.env.GITHUB_ACTIONS === "true" ? null : gitCommonDir(root);
}

export function waitingLine(ownerFile, now = Date.now()) {
  let owner = "another worktree";
  try {
    const { dir, since } = JSON.parse(readFileSync(ownerFile, "utf8"));
    owner = `${dir} (running for ${Math.max(1, Math.round((now - since) / 60_000))} min)`;
  } catch { }
  return `Waiting for local checks in ${owner}. This command starts by itself when they finish: leave it running and do not start a second one.`;
}

// External (SQLite): SQLite releases its BEGIN IMMEDIATE lock automatically on process crash.
export async function withLocalBudget(dir, work) {
  if (!dir) return work();
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "local-checks.sqlite"));
  const ownerFile = join(dir, "local-checks-owner.json");
  try {
    let nextLine = 0;
    for (;;) {
      try {
        db.exec("BEGIN IMMEDIATE");
        break;
      } catch (error) {
        if (error.errcode !== 5) throw error;
        if (Date.now() >= nextLine) {
          console.error(waitingLine(ownerFile));
          nextLine = Date.now() + 60_000;
        }
        await delay(250);
      }
    }
    writeFileSync(ownerFile, JSON.stringify({ dir: basename(process.cwd()), since: Date.now() }));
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

// External (POSIX): spawning each check in its own process group (detached: true) lets cancellation signals reach nested worker processes.
export function runCheckProcess(command, args, { signal, capture = false, ...options } = {}) {
  if (signal?.aborted) return Promise.resolve({ code: 1, output: "Cancelled" });
  const group = Boolean(signal) && process.platform !== "win32";
  const stdio = capture ? ["ignore", "pipe", "pipe"] : "inherit";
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
      if (timer && group) {
        while (!forced && send(0)) await delay(25);
      }
      clearTimeout(timer);
      resolve({ code: signal?.aborted ? 1 : code ?? 1, output });
    });
  });
}
