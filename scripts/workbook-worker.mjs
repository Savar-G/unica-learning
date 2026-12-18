import { build } from "esbuild";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// External (Next.js server-only): throws outside React Server Components; alias to its empty module for plain Node CLI bundles.
await build({
  absWorkingDir: root, entryPoints: ["scripts/workbook-worker.ts"], outfile: ".workbook-worker/worker.mjs",
  bundle: true, platform: "node", target: "node22", format: "esm", packages: "external",
  alias: { "server-only": resolve(root, "node_modules/server-only/empty.js") },
});
// External (Node.js / macOS launchd): spawn asynchronously instead of execFileSync so the event loop forwards SIGTERM from launchd.
const child = spawn(process.execPath, [resolve(root, ".workbook-worker/worker.mjs"), ...process.argv.slice(2)], { stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
