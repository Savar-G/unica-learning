import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: {
  "credits-checked": { type: "boolean" }, openai: { type: "boolean" }, only: { type: "string" }, room: { type: "boolean" }, out: { type: "string", default: "traces/maya-live" },
  load: { type: "boolean" }, levels: { type: "string" }, rounds: { type: "string" }, plan: { type: "boolean" },
} });
if (values.load && values.only) throw new Error("--load has its own script, so --only cannot be used with it.");
if (!values.load && (values.levels || values.rounds || values.plan)) throw new Error("--levels, --rounds and --plan need --load.");
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const dir = await mkdtemp(join(root, "node_modules/.cache-maya-rehearsal-"));
const asked = { openai: !!values.openai, livekitCredits: !!values["credits-checked"] };
let failed = false;

async function load({ loadPlan, planText, rehearseLoad }) {
  const plan = loadPlan(values.levels, values.rounds);
  console.log(planText(plan));
  if (values.plan) return;
  const { clean, text, file } = await rehearseLoad(resolve(root, values.out), plan, !!values.room, asked, console.log);
  console.log(`\n${text}\nSaved: ${file}.md and .json`);
  failed = !clean;
}

async function script({ rehearseAll }) {
  const { on, results, waits } = await rehearseAll(resolve(root, values.out), values.only, !!values.room, asked);
  for (const { log, ...result } of results) {
    console.log(`\n== ${result.name}\n${(log ?? []).join("\n")}`);
    console.log(JSON.stringify(result, null, 1));
  }
  const missed = results.filter((x) => !x.passedEnd).map((x) => x.name);
  failed = missed.length > 0;
  console.log(JSON.stringify({ on, waits, missed }));
}

try {
  await build({
    absWorkingDir: root, entryPoints: [resolve(here, "src/rehearsal.ts")], outfile: join(dir, "rehearsal.mjs"),
    bundle: true, platform: "node", target: "node22", format: "esm", packages: "external", logLevel: "warning",
    alias: { "@": resolve(root, "src"), "server-only": resolve(root, "node_modules/server-only/empty.js") },
  });
  await (values.load ? load : script)(await import(pathToFileURL(join(dir, "rehearsal.mjs")).href));
} finally { await rm(dir, { recursive: true, force: true }); }
process.exit(failed ? 1 : 0);
