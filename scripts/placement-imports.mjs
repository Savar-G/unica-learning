import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import ts from "typescript";
import { importsOf } from "./engine-guard.mjs";

const extensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const v1 = "src/lib/assessment/";
const v2 = "src/lib/assessment-v2/";

// Search from the protected entry points only. Keep one shortest path per rule.
function shortest(starts, edges, blocked) {
  const paths = starts.map(file => [file]);
  const seen = new Set(starts);
  for (const path of paths) {
    const from = path.at(-1);
    for (const to of edges(from)) {
      if (blocked(from, to)) return [...path, to];
      if (seen.has(to)) continue;
      seen.add(to);
      paths.push([...path, to]);
    }
  }
}

export function checkPlacementImports(root, files, read = file => readFileSync(join(root, file), "utf8")) {
  const known = new Set(files.filter(file => !/\.test\.[cm]?[jt]sx?$/.test(file)));
  const cache = new Map();
  function edges(file) {
    if (cache.has(file)) return cache.get(file);
    const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest);
    const resolved = [];
    for (const { target } of importsOf(source, { runtimeOnly: true })) {
      if (!target || !(target.startsWith("@/") || target.startsWith("."))) continue;
      const path = target.startsWith("@/") ? posix.join("src", target.slice(2)) : posix.join(posix.dirname(file), target);
      const stem = path.replace(/\.[cm]?jsx?$/, "");
      const next = [path, ...extensions.map(ext => stem + ext), ...extensions.map(ext => stem + "/index" + ext)]
        .find(f => known.has(f));
      if (next) resolved.push(next);
    }
    cache.set(file, resolved);
    return resolved;
  }

  const violations = [];
  for (const entry of [v1 + "adaptive.ts", v1 + "session.ts", "src/lib/decision-client.ts"]) {
    if (!known.has(entry)) continue;
    const cycle = shortest([entry], edges, (_, to) => to === entry);
    const leaf = entry.startsWith(v1) ? "assessment/question-template or assessment/constants" : "decision-contract";
    if (cycle) violations.push({ rule: "runtime-cycle", file: entry,
      message: cycle.join(" -> ") + ". Import shared values from " + leaf + "." });
  }
  const readers = [v1 + "profile.ts", v1 + "anonymous-copy.ts"].filter(file => known.has(file));
  const session = shortest(readers, edges, (_, to) => to === v1 + "session.ts" || to === v1 + "adaptive.ts");
  if (session) violations.push({ rule: "assessment-read-boundary", file: session[0],
    message: session.join(" -> ") + ". Import question helpers from assessment/question-template." });
  // Only the pure placement engine is isolated here. Attempt routing still supports open v1 sessions.
  // The two existing facts helpers are the only approved entry points into v1.
  const outsideV1 = file => file.startsWith(v1) ? [] : edges(file);
  const path = shortest([...known].filter(f => f.startsWith(v2)), outsideV1, (from, to) =>
    to.startsWith(v1) && !(from === v2 + "facts.ts" && [v1 + "constants.ts", v1 + "facts.ts"].includes(to)));
  if (path) violations.push({ rule: "placement-boundary", file: path[0],
    message: path.join(" -> ") + ". Use assessment-v2/engine for placement and assessment-v2-attempt/cutover for routing." });
  return violations;
}
