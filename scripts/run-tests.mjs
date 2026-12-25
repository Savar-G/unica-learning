#!/usr/bin/env node
import { localBudgetDir, runCheckProcess, withLocalBudget } from "./local-budget.mjs";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseCLI } from "vitest/node";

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

export function runsWholeSuite(args) {
  if (args[0] !== "--run" && args[0] !== "--unit") return false;
  const { filter, options } = parseCLI(["vitest", "run", ...args.slice(1)]);
  return !filter.length && !options.all && !options.changed && !options.shard && !options.config;
}

async function main(signal) {
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const args = process.argv.slice(2);
  const mode = args[0];
  const rest = args.slice(1).filter(arg => arg !== "--all");
  const vitestBin = resolve(rootDir, "node_modules/vitest/vitest.mjs");

  if (mode === "--list-chromium") {
    for (const f of findChromiumTestFiles(rootDir)) process.stdout.write(`${f}\n`);
    return;
  }

  if (mode === "--unit" || mode === "--run") {
    const res = await runCheckProcess(process.execPath, [vitestBin, "run", ...rest], {
      cwd: rootDir,
      signal,
      env: mode === "--unit" ? { ...process.env, SKIP_CHROMIUM_TESTS: "1" } : process.env,
    });
    if (res.output) console.error(res.output);
    process.exitCode = res.code;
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
    const res = await runCheckProcess(process.execPath, [vitestBin, "run", ...files, ...rest], {
      cwd: rootDir,
      signal,
      env,
    });
    if (res.output) console.error(res.output);
    process.exitCode = res.code;
    return;
  }

  process.stderr.write("Usage: node scripts/run-tests.mjs <--run|--unit|--chromium|--list-chromium> [vitest args...]\n");
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv[2] === "--list-chromium") main();
  else if (process.env.GITHUB_ACTIONS !== "true" && runsWholeSuite(process.argv.slice(2))) {
    console.error("The full app suite can hold every worktree's checks for half an hour, and GitHub runs it on each code pull request.");
    console.error("Run npm run test:changed, or name the files: npm test -- path/to/example.test.ts. To run everything here: npm test -- --all");
    process.exitCode = 2;
  } else await withLocalBudget(localBudgetDir(process.cwd()), main);
}
