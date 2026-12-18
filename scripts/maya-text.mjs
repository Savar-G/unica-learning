import { randomUUID } from "node:crypto";
process.env.AI_USAGE_CONTEXT = "test";
process.env.AI_USAGE_RUN_ID = randomUUID();
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));
// External (LiveKit / Node ESM): LiveKit loads a native binary addon that esbuild cannot bundle, so the externalized bundle must live inside node_modules/ for ESM resolution.
const outdir = join(root, "node_modules/.cache/maya-text");
mkdirSync(outdir, { recursive: true });
await build({
  entryPoints: { cli: join(root, "scripts/maya-text-cli.ts") },
  outdir, bundle: true, format: "esm", platform: "node", target: "node22", outExtension: { ".js": ".mjs" },
  // External (Next.js server-only): throws outside React Server Components; alias to its empty module in Node CLI bundles.
  alias: { "@": join(root, "src"), "server-only": join(root, "node_modules/server-only/empty.js") }, external: ["@livekit/*"], logLevel: "warning",
});
process.env.MAYA_ROOT ??= root;
await import(pathToFileURL(join(outdir, "cli.mjs")).href);
