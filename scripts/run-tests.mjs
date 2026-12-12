#!/usr/bin/env node
/**
 * Cross-platform Vitest runner separating pure unit tests (no Chromium spawns)
 * from Chromium-backed print/scan suites. Works on macOS, Linux, and Windows cmd.exe.
 */
import { localBudgetDir, withLocalBudget } from "./local-budget.mjs";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const CHROMIUM_TEST_RE = /\b(findChromium|sharedChromiumPrintEngine|describeMatrixPart)\b/;
const SKIP_DIRS = new Set(["node_modules", ".next", "dist", "out", "build"]);

export function findChromiumTestFiles(rootDir) {
  const found = [];
  function walk(relDir) {
    for (const entry of readdirSync(join(rootDir, relDir), { withFileTypes: true })) {
      const rel = `${relDir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(rel);
      } else if (entry.name.endsWith(".test.ts")) {
        if (entry.name.endsWith("-chromium.test.ts")) {
          found.push(rel);
        } else {
          const text = readFileSync(join(rootDir, rel), "utf8");
          if (CHROMIUM_TEST_RE.test(text)) found.push(rel);
        }
      }
    }
  }
  walk("src");
  return found.sort();
}

function main() {
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const args = process.argv.slice(2);
  const mode = args[0];
  const rest = args.slice(1);
  const vitestBin = resolve(rootDir, "node_modules/vitest/vitest.mjs");

  if (mode === "--list-chromium") {
    for (const f of findChromiumTestFiles(rootDir)) process.stdout.write(`${f}\n`);
    return;
  }

  if (mode === "--unit" || mode === "--run") {
    const res = spawnSync(process.execPath, [vitestBin, "run", ...rest], {
      cwd: rootDir,
      stdio: "inherit",
      env: mode === "--unit" ? { ...process.env, SKIP_CHROMIUM_TESTS: "1" } : process.env,
    });
    process.exitCode = res.status ?? 1;
    return;
  }

  if (mode === "--chromium") {
    const files = findChromiumTestFiles(rootDir);
    if (files.length === 0) {
      process.stderr.write("[run-tests] no Chromium test files found.\n");
      process.exit(1);
    }
    const env = { ...process.env };
    delete env.SKIP_CHROMIUM_TESTS;
    const res = spawnSync(process.execPath, [vitestBin, "run", ...files, ...rest], {
      cwd: rootDir,
      stdio: "inherit",
      env,
    });
    process.exitCode = res.status ?? 1;
    return;
  }

  process.stderr.write("Usage: node scripts/run-tests.mjs <--run|--unit|--chromium|--list-chromium> [vitest args...]\n");
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv[2] === "--list-chromium") main();
  else await withLocalBudget(localBudgetDir(process.cwd()), main);
}
