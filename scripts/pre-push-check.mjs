#!/usr/bin/env node
import { localBudgetDir, withLocalBudget } from "./local-budget.mjs";
import { verifiedRun } from "./check-receipt.mjs";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ZERO_OID = /^0{40,64}$/;
export const LOCAL_BUDGET_MS = 9_000;

/**
 * Parses git `pre-push` stdin (`<local ref> <local oid> <remote ref> <remote oid>`).
 * Returns true only when at least one ref line is present and every line is a branch/tag deletion.
 */
export function isDeleteOnlyPush(stdinText) {
  const lines = String(stdinText ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return false;
  return lines.every((line) => {
    const parts = line.split(/\s+/);
    return parts.length >= 2 && ZERO_OID.test(parts[1]);
  });
}

function binPath(rootDir, name) {
  const ext = process.platform === "win32" ? ".cmd" : "";
  const local = resolve(rootDir, "node_modules", ".bin", `${name}${ext}`);
  return existsSync(local) ? local : name;
}

export function buildChecks(rootDir) {
  return [
    {
      name: "repo-guard",
      steps: [{ cmd: process.execPath, args: ["scripts/repo-guard.mjs"] }],
    },
    {
      name: "shape-fingerprints",
      steps: [{ cmd: process.execPath, args: ["scripts/shape-fingerprint-base.mjs"] }],
    },
    {
      name: "oxlint",
      steps: [{ cmd: binPath(rootDir, "oxlint"), args: ["src", "worker/maya-voice/src", "scripts/workbook-worker.ts", "scripts/retention-worker.ts"] }],
    },
    {
      name: "app-typecheck",
      steps: [
        { cmd: binPath(rootDir, "next"), args: ["typegen"] },
        { cmd: binPath(rootDir, "tsgo"), args: ["--noEmit"] },
      ],
    },
    {
      name: "scripts-typecheck",
      steps: [{ cmd: binPath(rootDir, "tsgo"), args: ["-p", "tsconfig.scripts.json"] }],
    },
    {
      name: "voice-typecheck",
      steps: [{ cmd: binPath(rootDir, "tsgo"), args: ["-p", "worker/maya-voice/tsconfig.json"] }],
    },
    {
      name: "voice-packaging",
      steps: [{ cmd: binPath(rootDir, "vitest"), args: ["run", "--config", "worker/maya-voice/vitest.config.mts", "src/packaging.test.ts"] }],
    },
  ];
}

export function spawnSpec({ cmd, args, platform = process.platform, comSpec = process.env.ComSpec || "cmd.exe" }) {
  if (platform === "win32") {
    return { command: comSpec, args: ["/d", "/c", cmd, ...args] };
  }
  return { command: cmd, args };
}

function defaultRunStep({ cmd, args, cwd }) {
  return new Promise((resolveStep) => {
    const spec = spawnSpec({ cmd, args });
    const env = { GOMAXPROCS: "2", RAYON_NUM_THREADS: "2", ...process.env };
    const child = spawn(spec.command, spec.args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout?.on("data", (chunk) => { out += chunk.toString(); });
    child.stderr?.on("data", (chunk) => { out += chunk.toString(); });
    child.on("error", (error) => resolveStep({ code: 1, output: `${out}${error.message}\n` }));
    child.on("close", (code) => resolveStep({ code: code ?? 1, output: out }));
  });
}

// Two pipelines share the machine with the editor. Preserve step order within each pipeline.
export function runPrePushChecks({ budgetDir, stdin, ...options } = {}) {
  return withLocalBudget(budgetDir, () => {
    const run = () => runPipelines(options);
    return budgetDir && !options.runStep && !options.checks
      ? verifiedRun({ root: options.rootDir, stdin, run })
      : run();
  });
}

async function runPipelines({
  rootDir,
  checks = buildChecks(rootDir),
  runStep = defaultRunStep,
  now = () => performance.now(),
} = {}) {
  const startedAt = now();
  async function runCheck(check) {
    const checkStart = now();
    let combinedOutput = "";
    for (const step of check.steps) {
      const res = await runStep({ cmd: step.cmd, args: step.args, cwd: rootDir });
      combinedOutput += res.output ?? "";
      if (res.code !== 0) {
        return {
          name: check.name,
          ok: false,
          code: res.code,
          durationMs: Math.round(now() - checkStart),
          output: combinedOutput.trim(),
        };
      }
    }
    return {
      name: check.name,
      ok: true,
      code: 0,
      durationMs: Math.round(now() - checkStart),
      output: combinedOutput.trim(),
    };
  }
  const results = new Array(checks.length);
  const queue = checks.entries();
  async function worker() {
    for (const [index, check] of queue) results[index] = await runCheck(check);
  }
  await Promise.all([worker(), worker()]);
  const totalMs = Math.round(now() - startedAt);
  return {
    ok: results.every((r) => r.ok),
    totalMs,
    overBudget: totalMs > LOCAL_BUDGET_MS,
    results,
  };
}

function readStdin() {
  if (process.stdin.isTTY) return Promise.resolve("");
  return new Promise((resolveStdin) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { data += chunk; });
    process.stdin.on("end", () => resolveStdin(data));
    process.stdin.on("error", () => resolveStdin(""));
  });
}

async function main() {
  const hookMode = process.argv.includes("--hook");
  const stdinText = hookMode ? await readStdin() : undefined;
  if (hookMode) {
    if (isDeleteOnlyPush(stdinText)) {
      process.stdout.write("[pre-push] remote ref deletion only; skipping local checks.\n");
      return;
    }
  }

  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const summary = await runPrePushChecks({ rootDir, budgetDir: localBudgetDir(rootDir), stdin: stdinText });
  if (!summary) {
    console.log("[pre-push] Reusing recent check:fast success for this clean commit.");
    return;
  }

  for (const r of summary.results) {
    const status = r.ok ? "PASS" : `FAIL (exit ${r.code})`;
    process.stdout.write(`[pre-push] ${r.name}: ${status} (${(r.durationMs / 1000).toFixed(2)}s)\n`);
    if (!r.ok && r.output) {
      process.stderr.write(`\n--- ${r.name} output ---\n${r.output}\n`);
    }
  }

  const wallSec = (summary.totalMs / 1000).toFixed(2);
  const budgetSec = (LOCAL_BUDGET_MS / 1000).toFixed(0);
  if (summary.ok) {
    const budgetNote = summary.overBudget ? ` (exceeded ${budgetSec}s local target)` : ` (within ${budgetSec}s target)`;
    process.stdout.write(`[pre-push] all checks passed in ${wallSec}s${budgetNote}.\n`);
    return;
  }

  process.stderr.write(`[pre-push] failed in ${wallSec}s. Fix the errors above before pushing (or bypass only when necessary with --no-verify).\n`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
