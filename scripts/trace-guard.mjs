import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const MAX_PROJECT_FILES = 300;

const posix = path => path.replaceAll("\\", "/");

export function oversizedTraces(root) {
  const server = join(root, ".next", "server");
  const traces = readdirSync(server, { recursive: true }).map(posix).filter(name => name.endsWith(".nft.json"));
  if (!traces.length) throw Error(`No function traces in ${server}. Run a production build first.`);
  const projectFiles = name => {
    const trace = join(server, name);
    return JSON.parse(readFileSync(trace, "utf8")).files.map(file => posix(relative(root, resolve(dirname(trace), file))))
      .filter(file => !/^(?:\.\.|node_modules|\.next)(?:\/|$)/.test(file));
  };
  // External (Next.js): every function also carries the files of the startup trace.
  const startup = traces.filter(name => name === "instrumentation.js.nft.json").flatMap(projectFiles);
  const found = traces.flatMap(name => {
    const count = new Set([...startup, ...projectFiles(name)]).size;
    return count > MAX_PROJECT_FILES ? [{ name: name.replace(/\.nft\.json$/, ""), count }] : [];
  });
  return { checked: traces.length, found: found.sort((a, b) => b.count - a.count) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { checked, found } = oversizedTraces(process.cwd());
  if (found.length) {
    console.error(`${found.length} of ${checked} server functions would deploy more than ${MAX_PROJECT_FILES} project files:`);
    for (const { name, count } of found.slice(0, 10)) console.error(`  ${name}: ${count}`);
    console.error("A file path the bundler cannot narrow pulls in the whole project. Look for 'tracing of the whole project' in the build log.");
    process.exit(1);
  }
  console.log(`Function traces: ${checked} checked, none over ${MAX_PROJECT_FILES} project files.`);
}
