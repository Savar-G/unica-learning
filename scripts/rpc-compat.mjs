import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { scanSync } from "libpg-query";
import { statements } from "./sql-statements.mjs";

const require = createRequire(import.meta.url);
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 32 << 20 });
const source = file => !/\.(test|fixtures)\./.test(file) && /\.[cm]?[jt]sx?$/.test(file);

// Read only blobs with potential calls. A deleted caller can still be serving traffic.
function blobs(root, rev, needle, ...paths) {
  let names;
  try {
    names = git(root, "grep", "-ilzF", "-e", needle, rev, "--", ...paths).split("\0").filter(Boolean);
  } catch (e) {
    if (e.status === 1) return [];
    throw e;
  }
  const bytes = execFileSync("git", ["cat-file", "--batch"], {
    cwd: root, input: names.join("\n") + "\n", maxBuffer: 64 << 20,
  });
  let offset = 0;
  return names.map(name => {
    const end = bytes.indexOf(10, offset);
    const length = Number(bytes.toString("ascii", offset, end).split(" ")[2]);
    if (!Number.isSafeInteger(length)) throw Error("Missing base blob " + name);
    offset = end + length + 2;
    return [name.slice(rev.length + 1), bytes.toString("utf8", end + 1, offset - 1)];
  });
}

const dynamic = {
  "src/lib/scan-send.ts": ["send", ["send_due_scan_photos", "send_scan_photos"]],
  "src/lib/assessment-v2-attempt/cleanup.ts": ["fn", ["count_expired_unclaimed_v2_attempts", "delete_expired_unclaimed_v2_attempts"]],
  "src/lib/family-deletion-store.ts": ["name", []],
};

export function inspectCallers(file, text, names) {
  if (!source(file) || !text.includes("rpc")) return;
  const ts = require("typescript");
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const call = node.expression;
      const method = ts.isPropertyAccessExpression(call) && call.name.text === "rpc"
        || ts.isElementAccessExpression(call) && call.argumentExpression.text === "rpc";
      if (method) {
        const name = node.arguments[0];
        function collect(value) {
          if (ts.isStringLiteralLike(value)) names.add(value.text);
          else if (ts.isConditionalExpression(value)) { collect(value.whenTrue); collect(value.whenFalse); }
          else if (ts.isIdentifier(value) && dynamic[file]?.[0] === value.text) {
            for (const id of dynamic[file][1]) names.add(id);
          } else throw Error(file + ": explicitly map dynamic .rpc() names in rpc-compat.mjs");
        }
        collect(name);
      }
      if (file === "src/lib/family-deletion-store.ts" && ts.isIdentifier(call)) {
        const name = call.text === "rpc" ? node.arguments[1] : call.text === "guarded" ? node.arguments[0] : null;
        if (name && ts.isStringLiteralLike(name)) names.add(name.text);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}

function contract(def) {
  // Locations and parameter defaults are not part of the wire types. Removing a default is breaking.
  const signature = JSON.stringify([def.parameters ?? [], def.returnType],
    (key, value) => key === "location" ? undefined : key === "defexpr" ? true : value);
  const body = def.options?.find(o => o.DefElem.defname === "as")?.DefElem.arg.List.items[0].String.sval ?? "";
  const statuses = new Set();
  const tokens = scanSync(body).tokens.filter(t => !t.tokenName.endsWith("_COMMENT"));
  for (const [i, token] of tokens.entries()) {
    if (token.tokenName !== "SCONST") continue;
    const prev = tokens[i - 1]?.text.toLowerCase();
    const key = tokens[i - 2]?.text.toLowerCase();
    if ((key === "'status'" && prev === ",") || (key === "status" && prev === ":=") || prev === "return") {
      statuses.add(token.text);
    }
  }
  return JSON.stringify([signature, [...statuses].sort()]);
}

export function verifyRpc(root, base, def) {
  const name = def.funcname.at(-1).String.sval;
  const previous = new Set();
  // Never infer installation order from the migration filenames. Ambiguous history needs a versioned RPC.
  for (const [, sql] of blobs(root, base, name, "supabase/migrations/*.sql")) {
    for (const { stmt } of statements(sql)) {
      const old = stmt.CreateFunctionStmt;
      if (old?.funcname.at(-1).String.sval === name && (old.funcname.at(-2)?.String.sval ?? "public") === "public") previous.add(contract(old));
    }
  }
  return previous.size === 1 && previous.has(contract(def));
}

export function migrationContext(root, srcFiles, base) {
  const names = new Set();
  for (const rel of srcFiles) {
    if (source(rel)) inspectCallers(rel, readFileSync(join(root, rel), "utf8"), names);
  }
  if (base) {
    for (const [rel, text] of blobs(root, base, "rpc", "src", "worker/maya-voice/src")) inspectCallers(rel, text, names);
  }
  return names;
}

export function baseRevision(root) {
  if (!existsSync(join(root, ".git"))) return null;
  if (process.env.MIGRATION_BASE) return git(root, "rev-parse", "--verify", process.env.MIGRATION_BASE + "^{commit}").trim();
  if (git(root, "rev-parse", "--is-shallow-repository").trim() === "true") return null;
  return git(root, "merge-base", "origin/main", "HEAD").trim();
}
