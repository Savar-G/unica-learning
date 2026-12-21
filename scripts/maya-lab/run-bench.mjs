import { build } from "esbuild";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    "credits-checked": { type: "boolean" },
    offline: { type: "boolean" },
    from: { type: "string", default: "." },
    label: { type: "string", default: "candidate" },
    only: { type: "string" },
    out: { type: "string", default: "traces/maya-lab" },
  },
});
if (!values.offline && !values["credits-checked"])
  throw Error("Live calls spend LiveKit credits. Check the balance and overage setting, then pass --credits-checked.");
if (!/^[\w-]+$/.test(values.label)) throw Error("Use letters, numbers, dashes or underscores in --label.");

const source = resolve(values.from);
const dir = await mkdtemp(join(process.cwd(), "node_modules/.cache-maya-bench-"));
const servers = [];
try {
  const bundle = (entry, root) =>
    build({
      bundle: true,
      format: "esm",
      target: "es2022",
      logLevel: "warning",
      platform: "node",
      packages: "external",
      entryPoints: [join(root, "scripts/maya-lab", entry + ".ts")],
      outfile: join(dir, entry + ".mjs"),
      alias: { "@": join(root, "src"), "server-only": join(process.cwd(), "node_modules/server-only/empty.js") },
    });
  await Promise.all([bundle("server", source), bundle("bench", process.cwd())]);
  const load = (entry) => import(pathToFileURL(join(dir, entry + ".mjs")).href);
  const [{ start }, { bench }] = await Promise.all([load("server"), load("bench")]);
  for (let i = 0; i < 3; i++) servers.push(start(!!values.offline, "", 0));
  await Promise.all(servers.map((server) => once(server, "listening")));
  const ports = servers.map((server) => server.address().port);
  console.log(JSON.stringify(await bench(ports, values.label, values.out, values.only), null, 2));
  console.log("Replies to grade: " + join(values.out, values.label + ".md"));
} finally {
  for (const server of servers) server.close();
  await rm(dir, { recursive: true, force: true });
}
