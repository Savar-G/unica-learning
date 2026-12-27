import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { extname, join } from "node:path";

const CODE = /^\.(?:[cm]?[jt]s|[jt]sx|json)$/;

export async function relatedTests(changed, root = process.cwd()) {
  const { build } = await import("esbuild");
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate", "src"],
    { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 }).split("\0");
  const tests = files.filter(file => file.endsWith(".test.ts") && existsSync(join(root, file)));
  const assets = files.map(extname).filter(ext => ext && !CODE.test(ext));
  const { metafile } = await build({
    stdin: { contents: tests.map(file => `import ${JSON.stringify("./" + file)};`).join("\n"), resolveDir: root },
    absWorkingDir: root, bundle: true, metafile: true, write: false, outdir: "unused", logLevel: "silent",
    packages: "external", platform: "node", format: "esm", jsx: "automatic",
    loader: Object.fromEntries(assets.map(ext => [ext, "empty"])),
  });
  const importers = new Map();
  for (const [file, { imports }] of Object.entries(metafile.inputs)) {
    for (const { path } of imports) importers.set(path, [...importers.get(path) ?? [], file]);
  }
  const reached = new Set(changed);
  for (const file of reached) for (const importer of importers.get(file) ?? []) reached.add(importer);
  return tests.filter(file => reached.has(file));
}
