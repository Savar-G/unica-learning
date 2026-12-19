// External (LiveKit / Next.js server-only): LiveKit loads native modules that must stay external to esbuild, and Node requires --conditions=react-server so server-only resolves to its empty export.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
await build({
  absWorkingDir: root,
  entryPoints: [resolve(here, "src/main.ts")],
  outfile: resolve(here, "dist/main.mjs"),
  bundle: true, platform: "node", target: "node22", format: "esm", packages: "external",
  alias: { "@": resolve(root, "src") }, conditions: ["react-server"], logLevel: "warning",
});
console.log("voice worker built: worker/maya-voice/dist/main.mjs");
