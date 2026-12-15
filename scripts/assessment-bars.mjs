// Builds scripts/assessment-bars.ts and runs it (UNI-311). See that file for what it simulates and checks.
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = resolve(root, "node_modules/.cache/assessment-bars");
mkdirSync(cacheDir, { recursive: true });
const runDir = mkdtempSync(join(cacheDir, "run-"));
const outfile = join(runDir, "run.mjs");
try {
  await build({
    absWorkingDir: root, entryPoints: ["scripts/assessment-bars.ts"], outfile,
    bundle: true, platform: "node", target: "node22", format: "esm", packages: "external", alias: { "@": resolve(root, "src") }, logLevel: "warning",
  });
  const run = spawnSync(process.execPath, [outfile, ...process.argv.slice(2)], { stdio: "inherit" });
  process.exitCode = run.status ?? 1;
} finally {
  rmSync(runDir, { recursive: true, force: true });
}
