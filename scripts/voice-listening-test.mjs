import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));
// External (LiveKit / Node ESM): LiveKit loads a native binary addon that esbuild cannot bundle, so the externalized bundle must live inside node_modules/ for ESM resolution.
const cache = join(root, "node_modules/.cache/voice-listening-test");
mkdirSync(cache, { recursive: true });
const outdir = mkdtempSync(join(cache, "run-"));
process.once("exit", () => rmSync(outdir, { recursive: true, force: true }));
await build({
  entryPoints: { cli: join(root, "worker/maya-voice/src/listening-cli.ts") },
  outdir, bundle: true, format: "esm", platform: "node", target: "node22", outExtension: { ".js": ".mjs" },
  alias: { "@": join(root, "src") }, conditions: ["react-server"], packages: "external", logLevel: "warning",
});
await import(pathToFileURL(join(outdir, "cli.mjs")).href);
