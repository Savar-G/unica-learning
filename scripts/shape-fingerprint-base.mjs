#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const FINGERPRINTS_DIR = "src/lib/workbook-v2/testing/fingerprints";
export const LEGACY_FINGERPRINTS = "src/lib/workbook-v2/testing/shape-fingerprints.json";
export const FINGERPRINTS = FINGERPRINTS_DIR;

const isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isHash = (v) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);

export function changedFingerprints(base, now) {
  if (!isRecord(base)) return ["The fingerprint file of the base is not an object."];
  if (!isRecord(now)) return ["The fingerprint file is not an object."];
  return Object.entries(base).flatMap(([shape, versions]) => {
    if (!isRecord(versions)) return [`The base holds no list of versions for ${shape}.`];
    const current = Object.hasOwn(now, shape) && isRecord(now[shape]) ? now[shape] : {};
    return Object.entries(versions).flatMap(([version, hash]) => {
      if (!isHash(hash)) return [`The base holds no SHA-256 for ${shape} version ${version}.`];
      if (!Object.hasOwn(current, version)) return [`The fingerprint of ${shape} version ${version} is gone.`];
      return current[version] === hash ? [] : [`The fingerprint of ${shape} version ${version} changed. Give the shape a new version and run npm run workbook:v2:fingerprints.`];
    });
  });
}

function git(root, args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function mergeFiles(entries, { named }) {
  const merged = {};
  for (const [name, text] of entries) {
    const parsed = parse(text);
    if (!isRecord(parsed)) return null;
    const keys = Object.keys(parsed);
    if (keys.length !== 1 || (named && `${keys[0]}.json` !== name) || Object.hasOwn(merged, keys[0])) return null;
    merged[keys[0]] = parsed[keys[0]];
  }
  return merged;
}

function readDiskFingerprints(root) {
  try {
    const dir = join(root, FINGERPRINTS_DIR);
    const files = readdirSync(dir).filter((name) => name.endsWith(".json")).sort();
    return mergeFiles(files.map((name) => [name, readFileSync(join(dir, name), "utf8")]), { named: true });
  } catch {
    return null;
  }
}

function readBlobs(root, base, paths) {
  const out = execFileSync("git", ["cat-file", "--batch"], {
    cwd: root, input: paths.map((path) => `${base}:${path}\n`).join(""), stdio: ["pipe", "pipe", "ignore"], maxBuffer: 1 << 28,
  });
  let at = 0;
  return paths.map((path) => {
    const start = out.indexOf("\n", at) + 1;
    const size = Number(/ blob (\d+)$/.exec(out.toString("utf8", at, start - 1))?.[1]);
    if (!Number.isSafeInteger(size)) throw new Error(`git cannot read ${base}:${path}`);
    at = start + size + 1;
    return [path, out.toString("utf8", start, start + size)];
  });
}

function readGitFingerprints(root, base) {
  const folderFiles = git(root, ["ls-tree", "-r", "--name-only", base, "--", FINGERPRINTS_DIR]);
  if (folderFiles === null) return { status: "error" };
  const jsonPaths = folderFiles.split("\n").filter((p) => p.endsWith(".json")).sort();
  if (jsonPaths.length > 0) {
    return { status: "found", data: mergeFiles(readBlobs(root, base, jsonPaths), { named: false }) };
  }
  const legacy = git(root, ["ls-tree", "--name-only", base, "--", LEGACY_FINGERPRINTS]);
  if (legacy === null) return { status: "error" };
  if (legacy !== "") return { status: "found", data: parse(git(root, ["show", `${base}:${LEGACY_FINGERPRINTS}`]) ?? "") };
  return { status: "none" };
}

const commitOf = (root, name) => git(root, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`]);

function tipBefore(root, before) {
  const known = commitOf(root, before);
  if (known) return known;
  git(root, ["fetch", "--quiet", "--depth=1", "origin", before]);
  return commitOf(root, before);
}

export function checkBase(root, { ci, before = "" }) {
  const isPush = ci && /^[0-9a-f]{40}$/.test(before) && !/^0+$/.test(before);
  const place = isPush ? `the tip before the push (${before.slice(0, 9)})` : ci ? "the first parent of HEAD" : "the merge base with origin/main";
  const base = isPush ? tipBefore(root, before) : ci ? commitOf(root, "HEAD^1") : git(root, ["merge-base", "HEAD", "origin/main"]);
  if (!base) {
    return { ok: !ci, text: [`${ci ? "FAIL" : "Warning"}: this checkout does not have ${place}, so nothing proves that the stored shape fingerprints are still the same.`] };
  }
  const stored = readGitFingerprints(root, base);
  if (stored.status === "error") return { ok: false, text: [`FAIL: the files of ${base} cannot be listed.`] };
  if (stored.status === "none") return { ok: true, text: [`The base ${base.slice(0, 9)} has no shape fingerprints yet.`] };
  const now = readDiskFingerprints(root);
  const problems = changedFingerprints(stored.data, now);
  return problems.length > 0 ? { ok: false, text: problems } : { ok: true, text: [`The stored shape fingerprints are those of ${place} (${base.slice(0, 9)}).`] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { ok, text } = checkBase(resolve(dirname(fileURLToPath(import.meta.url)), ".."), { ci: Boolean(process.env.CI), before: process.env.EVENT_BEFORE });
  (ok ? process.stdout : process.stderr).write(`${text.join("\n")}\n`);
  if (!ok) process.exitCode = 1;
}
