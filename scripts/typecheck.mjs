#!/usr/bin/env node
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { localBudgetDir, runCheckProcess, withLocalBudget } from "./local-budget.mjs";
import { binPath, spawnSpec } from "./pre-push-check.mjs";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

await withLocalBudget(localBudgetDir(rootDir), async signal => {
  for (const [name, ...args] of [["next", "typegen"], ["tsgo", "--noEmit"], ["tsgo", "-p", "tsconfig.scripts.json"]]) {
    const { command, args: rest } = spawnSpec({ cmd: binPath(rootDir, name), args });
    const { code } = await runCheckProcess(command, rest, { cwd: rootDir, signal });
    if (code !== 0) {
      process.exitCode = code;
      return;
    }
  }
});
