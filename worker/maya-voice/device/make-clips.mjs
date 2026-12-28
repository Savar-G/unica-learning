import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const out = join(root, "traces/maya-live/device-clips");
const dir = await mkdtemp(join(root, "node_modules/.cache-maya-device-"));
try {
  await build({ entryPoints: { clips: join(here, "clips.ts"), speech: join(here, "../src/rehearsal-speech.ts") }, outdir: dir, outExtension: { ".js": ".mjs" }, bundle: true, platform: "node", target: "node22", format: "esm", logLevel: "warning" });
  const load = (name) => import(pathToFileURL(join(dir, `${name}.mjs`)).href);
  const [{ writeClips }, { spokenLine }] = await Promise.all([load("clips"), load("speech")]);
  console.log((await writeClips(out, spokenLine)).join("\n"));
  console.log(`\nSaved in ${out}`);
} finally { await rm(dir, { recursive: true, force: true }); }
