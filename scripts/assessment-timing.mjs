// Builds scripts/assessment-timing.ts and runs it. See that file for what it reads, prints and stores.
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = resolve(root, "node_modules/.cache/assessment-timing");
mkdirSync(cacheDir, { recursive: true });
const runDir = mkdtempSync(join(cacheDir, "run-"));
const outfile = join(runDir, "assessment-timing.mjs");
try {
  await build({
    absWorkingDir: root, entryPoints: ["scripts/assessment-timing.ts"], outfile,
    bundle: true, platform: "node", target: "node22", format: "esm", packages: "external", alias: { "@": resolve(root, "src") }, logLevel: "warning",
  });
  const run = spawnSync(process.execPath, [outfile, ...process.argv.slice(2)], { stdio: "inherit", cwd: root });
  process.exitCode = run.status ?? 1;
} finally {
  rmSync(runDir, { recursive: true, force: true });
}
