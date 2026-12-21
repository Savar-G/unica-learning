import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const [mode, ...rest] = process.argv.slice(2);
if (mode !== "debug" && mode !== "simulate") throw Error("Use debug or simulate.");
const paid = rest.indexOf("--paid-turns-approved");
if (mode === "simulate" && paid < 0)
  throw Error("Audio simulations bill per turn, outside inference credits. Get approval, then pass --paid-turns-approved.");
if (paid >= 0) rest.splice(paid, 1);

const dir = "node_modules/.cache/maya-lab";
const entry = join(dir, "agent.mjs");
mkdirSync(dir, { recursive: true });
await build({
  bundle: true,
  format: "esm",
  target: "es2022",
  logLevel: "warning",
  platform: "node",
  packages: "external",
  entryPoints: ["scripts/maya-lab/agent.ts"],
  outfile: entry,
  alias: { "@": join(process.cwd(), "src"), "server-only": join(process.cwd(), "node_modules/server-only/empty.js") },
});
const args =
  mode === "debug"
    ? ["agent", "debugger", "start", "--audio", ...rest, entry]
    : ["agent", "simulate", "--scenarios", "scripts/maya-lab/simulations.yaml", ...rest, "audio", entry];
process.exitCode = spawnSync("lk", args, { stdio: "inherit" }).status ?? 1;
