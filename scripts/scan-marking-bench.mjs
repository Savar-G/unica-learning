import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
process.env.AI_USAGE_CONTEXT = "evaluation";
const [command, ...rest] = process.argv.slice(2);
if (!["photos", "run", "report"].includes(command)) throw Error("usage: node scripts/scan-marking-bench.mjs photos|run|report ...");
await mkdir(".workbook-sample", { recursive: true });
const dir = await mkdtemp(resolve(".workbook-sample/marking-bench-"));
try {
  await build({ entryPoints: [`scripts/scan-marking-bench-${command}-cli.ts`], outfile: resolve(dir, "bench.mjs"), bundle: true, platform: "node", target: "node22", format: "esm", packages: "external", logLevel: "error" });
  const child = spawnSync(process.execPath, ["--conditions=react-server", "--max-old-space-size=6000", resolve(dir, "bench.mjs"), ...rest], { stdio: "inherit" });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
} finally { await rm(dir, { recursive: true, force: true }); }
