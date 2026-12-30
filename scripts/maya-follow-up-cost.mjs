import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outfile = resolve(root, "node_modules/.cache/maya-follow-up-cost/run.mjs");
await build({
  absWorkingDir: root, entryPoints: ["src/lib/maya-follow-up-cost.ts"], outfile,
  bundle: true, platform: "node", target: "node22", format: "esm", packages: "external", alias: { "@": resolve(root, "src") }, logLevel: "warning",
});
const { followUpCost, renderFollowUpCost, sampleInput } = await import(pathToFileURL(outfile).href);
const file = process.argv[2] ?? resolve(root, "scripts/maya-follow-up-cost-example.json");
console.log(renderFollowUpCost(followUpCost(sampleInput(JSON.parse(readFileSync(file, "utf8"))))));
