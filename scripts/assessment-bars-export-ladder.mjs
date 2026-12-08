// Builds scripts/assessment-bars-export-ladder.ts and runs it (UNI-331). See that file for what it reads and writes.
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outfile = resolve(root, "node_modules/.cache/assessment-bars/export-ladder.mjs");
await build({
  absWorkingDir: root, entryPoints: ["scripts/assessment-bars-export-ladder.ts"], outfile,
  bundle: true, platform: "node", target: "node22", format: "esm", packages: "external", alias: { "@": resolve(root, "src") }, logLevel: "warning",
});
const run = spawnSync(process.execPath, [outfile, ...process.argv.slice(2)], { stdio: "inherit", cwd: root });
process.exit(run.status ?? 1);
