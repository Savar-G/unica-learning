import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

function fail(message) {
  console.error(`maya:incident: ${message}`);
  process.exit(2);
}

function options() {
  try {
    return parseArgs({ allowPositionals: true, options: { hours: { type: "string", default: "24" }, environment: { type: "string", default: "production" } } });
  } catch { return fail("use <rows.json> [--hours 24] [--environment production|preview]."); }
}

const { values, positionals } = options();
const hours = Number(values.hours);
if (!Number.isFinite(hours) || hours <= 0 || hours > 720) fail("--hours must be more than 0 and at most 720.");
if (!["production", "preview"].includes(values.environment)) fail("--environment must be production or preview.");
if (positionals.length !== 1) fail("give one JSON file of maya.live_report rows.");

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outfile = resolve(root, "node_modules/.cache/maya-incident/run.mjs");
await build({
  absWorkingDir: root, entryPoints: ["src/lib/maya-incident.ts"], outfile,
  bundle: true, platform: "node", target: "node22", format: "esm", packages: "external", alias: { "@": resolve(root, "src") }, logLevel: "warning",
});
const { incidentExit, incidentReport, incidentRows, incidentText } = await import(pathToFileURL(outfile).href);

let text = "";
try { text = readFileSync(positionals[0], "utf8"); } catch { fail("the file cannot be read."); }
const rows = incidentRows(text);
if (!rows) fail("the file is not a JSON list of rows.");
const report = incidentReport(rows, { now: Date.now(), hours, environment: values.environment });
console.log(incidentText(report));
process.exitCode = incidentExit(report);
