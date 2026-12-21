import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const offline = process.argv.includes("--offline");
const options = { bundle: true, format: "esm", target: "es2022", logLevel: "warning" };
const dir = await mkdtemp(join(process.cwd(), "node_modules/.cache-maya-lab-"));
try {
  const result = await build({ ...options, entryPoints: ["scripts/maya-lab/client.ts"], write: false });
  const out = join(dir, "server.mjs");
  await build({
    ...options,
    entryPoints: ["scripts/maya-lab/server.ts"],
    outfile: out,
    platform: "node",
    packages: "external",
    alias: { "@": join(process.cwd(), "src"), "server-only": join(process.cwd(), "node_modules/server-only/empty.js") },
  });
  const { start } = await import(pathToFileURL(out).href);
  await start(offline, result.outputFiles[0].text);
} finally {
  await rm(dir, { recursive: true, force: true });
}
