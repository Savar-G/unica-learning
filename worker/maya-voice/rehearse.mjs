import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { "credits-checked": { type: "boolean" }, only: { type: "string" }, room: { type: "boolean" }, out: { type: "string", default: "traces/maya-live" } } });
if (!values["credits-checked"]) throw Error("A rehearsal spends LiveKit credits. Check the balance, then pass --credits-checked.");
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const dir = await mkdtemp(join(root, "node_modules/.cache-maya-rehearsal-"));
let failed = false;
try {
  await build({
    absWorkingDir: root, entryPoints: [resolve(here, "src/rehearsal.ts")], outfile: join(dir, "rehearsal.mjs"),
    bundle: true, platform: "node", target: "node22", format: "esm", packages: "external", logLevel: "warning",
    alias: { "@": resolve(root, "src"), "server-only": resolve(root, "node_modules/server-only/empty.js") },
  });
  const { rehearseAll } = await import(pathToFileURL(join(dir, "rehearsal.mjs")).href);
  const { results, waits } = await rehearseAll(resolve(root, values.out), values.only, !!values.room);
  for (const { log, ...result } of results) {
    console.log(`\n== ${result.name}\n${(log ?? []).join("\n")}`);
    console.log(JSON.stringify(result, null, 1));
  }
  const missed = results.filter((x) => !x.passedEnd).map((x) => x.name);
  failed = missed.length > 0;
  console.log(JSON.stringify({ waits, missed }));
} finally { await rm(dir, { recursive: true, force: true }); }
process.exit(failed ? 1 : 0);
