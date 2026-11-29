import { constants as fsConstants, lstatSync, mkdirSync, statSync, openSync, realpathSync, renameSync, unlinkSync, writeFileSync, closeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { assertOutsideRepo, findGitAncestor, isPathInsideDir, prepareSafeOutputDir } from "@/lib/reference-record";
import { readRegularFileNoFollow } from "@/lib/reference-record/import-photos";
import { messageOf, symlinkIn } from "@/lib/reference-method/files";

// Every real file of a reference level is private. The command checks each folder and file that it is given before it
// reads or writes anything: no path inside the checkout (also through a link or in another letter case), no path in any
// other git checkout, and no link on the way.
export function checkPrivatePaths(repoRoot: string, paths: ReadonlyArray<readonly [option: string, path: string | undefined]>): string[] {
  const problems: string[] = [];
  for (const [option, path] of paths) {
    if (path === undefined) continue;
    if (path.trim() === "") {
      problems.push(`Refusing ${option}: give a path`);
      continue;
    }
    try {
      const link = symlinkIn(path);
      if (link) {
        problems.push(`Refusing ${option} ${path}: ${link} is a symlink. Give the real path`);
        continue;
      }
      assertOutsideRepo(resolve(path), repoRoot);
    } catch (err) {
      const why = messageOf(err).includes("Too many levels") ? messageOf(err) : "it must be a private folder outside every git checkout";
      problems.push(`Refusing ${option} ${path}: ${why}`);
    }
  }
  return problems;
}

// True when both paths name the same folder on disk (in any letter case).
function sameFolder(a: string | null, b: string): boolean {
  if (a === null) return false;
  const [x, y] = [statSync(a), statSync(b)];
  return x.dev === y.dev && x.ino === y.ino;
}

// True when the path is in this checkout (also through another letter case on a case-insensitive volume).
export const isInCheckout = (path: string, repoRoot: string): boolean => isPathInsideDir(resolve(path), repoRoot);

// The one folder of this checkout that may hold the reports and ladders of a level, one folder for each level.
export const CHECKOUT_LEVELS_DIR = "docs/workbook-v2-levels";

// The reports folder (--out) and the ladder file (--ladders) hold only Unica's own words, so they may be tracked in this
// checkout, in a folder inside CHECKOUT_LEVELS_DIR. They may also stay private. They take no symlink on the way, and no
// path in a git checkout nested inside this one or in any other git checkout. The page and method records stay private
// (checkPrivatePaths).
export function checkReportPaths(repoRoot: string, paths: ReadonlyArray<readonly [option: string, path: string | undefined]>): string[] {
  const problems: string[] = [];
  for (const [option, path] of paths) {
    if (path === undefined) continue;
    if (path.trim() === "" || !isInCheckout(path, repoRoot)) {
      problems.push(...checkPrivatePaths(repoRoot, [[option, path]]));
      continue;
    }
    try {
      const link = symlinkIn(path);
      if (link) {
        problems.push(`Refusing ${option} ${path}: ${link} is a symlink. Give the real path`);
        continue;
      }
      const levels = join(repoRoot, CHECKOUT_LEVELS_DIR);
      if (!isPathInsideDir(resolve(path), levels) || isPathInsideDir(levels, resolve(path))) {
        problems.push(`Refusing ${option} ${path}: in this checkout, give a folder or file inside ${CHECKOUT_LEVELS_DIR}/<level>`);
      } else if (!sameFolder(findGitAncestor(resolve(path)), repoRoot)) {
        problems.push(`Refusing ${option} ${path}: it is inside another git checkout in this one`);
      }
    } catch (err) {
      problems.push(`Refusing ${option} ${path}: ${messageOf(err)}`);
    }
  }
  return problems;
}

// The output folder must not be an input folder, or inside one: a new file there would be read as an input.
export function checkOutputApart(out: string, inputs: ReadonlyArray<readonly [option: string, path: string | undefined]>): string[] {
  return inputs.flatMap(([option, dir]) =>
    dir !== undefined && isPathInsideDir(out, dir) ? [`Refusing --out ${out}: it must not be the ${option} folder or inside it`] : [],
  );
}

// Canonical key for collision checks: resolves existing paths, and normalises case on case-insensitive hosts.
function canonicalKey(path: string): string {
  const abs = resolve(path);
  let resolved = abs;
  try {
    resolved = realpathSync(abs);
  } catch {
    try {
      resolved = join(realpathSync(dirname(abs)), abs.slice(dirname(abs).length).replace(/^[/\\]+/, ""));
    } catch {
      resolved = abs;
    }
  }
  return process.platform === "darwin" || process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

// Reads one regular file while binding the read to its checked parent directory (no symlink on ancestors or leaf).
async function readBoundRegularFile(path: string): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; message: string }> {
  const abs = resolve(path);
  const link = symlinkIn(abs);
  if (link) return { ok: false, message: `${link} is a symlink` };
  let parentBefore: string;
  try {
    parentBefore = realpathSync(dirname(abs));
  } catch (err) {
    return { ok: false, message: messageOf(err) };
  }
  const read = await readRegularFileNoFollow(abs);
  if (!read.ok) return read;
  try {
    const parentAfter = realpathSync(dirname(abs));
    if (parentAfter !== parentBefore || symlinkIn(abs) !== null) {
      return { ok: false, message: "the directory changed while reading the file" };
    }
  } catch (err) {
    return { ok: false, message: messageOf(err) };
  }
  return read;
}

// One text file, read with no link followed. Null when it cannot be read.
export async function readTextFile(path: string): Promise<string | null> {
  const read = await readBoundRegularFile(path);
  return read.ok ? Buffer.from(read.bytes).toString("utf8") : null;
}

export type JsonRead = { ok: true; value: unknown } | { ok: false; problems: string[] };

// One JSON file, read with no link followed. Never copies parser error text (which can quote private tokens) into diagnostics.
export async function readJsonFile(path: string, name: string): Promise<JsonRead> {
  const read = await readBoundRegularFile(path);
  if (!read.ok) return { ok: false, problems: [`${name}: ${read.message}`] };
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(read.bytes);
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (err) {
    const kind = err instanceof SyntaxError ? "invalid JSON" : "invalid UTF-8";
    return { ok: false, problems: [`${name}: ${kind}`] };
  }
}

// Checks every destination and input-file collision before the first write.
export function checkWriteTargets(
  outDir: string,
  fileNames: readonly string[],
  forbiddenInputs: ReadonlyArray<readonly [option: string, path: string | undefined]>,
): string[] {
  const problems: string[] = [];
  const outAbs = resolve(outDir);
  const forbidden = forbiddenInputs
    .filter((entry): entry is readonly [string, string] => entry[1] !== undefined && entry[1].trim() !== "")
    .map(([option, path]) => ({ option, path, key: canonicalKey(path) }));

  for (const name of fileNames) {
    const target = join(outAbs, name);
    const targetKey = canonicalKey(target);
    for (const input of forbidden) {
      if (targetKey === input.key) {
        problems.push(`Refusing to write ${name}: destination collides with ${input.option} (${input.path})`);
      }
    }
    try {
      const stat = lstatSync(target);
      if (stat.isSymbolicLink()) problems.push(`Refusing to write ${name}: destination is a symlink`);
      else if (!stat.isFile()) problems.push(`Refusing to write ${name}: destination exists and is not a regular file`);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        problems.push(`Refusing to write ${name}: ${messageOf(err)}`);
      }
    }
  }
  return problems;
}

// Makes a reports folder in this checkout, with no symlink on the way before or after it is made.
function prepareCheckoutDir(outDir: string, repoRoot: string): string {
  const problems = checkReportPaths(repoRoot, [["--out", outDir]]);
  if (problems.length > 0) throw new Error(problems.join("; "));
  mkdirSync(resolve(outDir), { recursive: true, mode: 0o755 });
  const real = realpathSync(resolve(outDir));
  if (symlinkIn(real) !== null || checkReportPaths(repoRoot, [["--out", real]]).length > 0) {
    throw new Error(`Refusing --out ${outDir}: the folder changed while it was made`);
  }
  return real;
}

// Stages every report file into an exclusive no-follow temp file inside the checked directory, then renames all into
// place. Refuses before the first write on any bad target, symlink, or input collision. A private folder gets mode
// 0700 and files 0600; a folder in this checkout keeps ordinary modes, because git tracks its files.
export function writeReportFiles(
  outDir: string,
  files: ReadonlyArray<readonly [name: string, content: string]>,
  repoRoot: string,
  forbiddenInputs: ReadonlyArray<readonly [option: string, path: string | undefined]> = [],
): string[] {
  const preflight = checkWriteTargets(outDir, files.map(([name]) => name), forbiddenInputs);
  if (preflight.length > 0) throw new Error(preflight.join("; "));

  const inCheckout = isInCheckout(outDir, repoRoot);
  const dir = inCheckout ? prepareCheckoutDir(outDir, repoRoot) : prepareSafeOutputDir(outDir, repoRoot);
  const fileMode = inCheckout ? 0o644 : 0o600;
  const canonicalDir = realpathSync(dir);
  const postCreate = checkWriteTargets(canonicalDir, files.map(([name]) => name), forbiddenInputs);
  if (postCreate.length > 0) throw new Error(postCreate.join("; "));

  const staged: Array<{ tmp: string; dest: string }> = [];
  const noFollow = fsConstants.O_NOFOLLOW ?? 0;
  const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | noFollow;
  try {
    for (const [name, content] of files) {
      const tmp = join(canonicalDir, `.${name}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
      const dest = join(canonicalDir, name);
      if (realpathSync(dir) !== canonicalDir || symlinkIn(canonicalDir) !== null) {
        throw new Error(`Refusing to write ${name}: output directory changed`);
      }
      const fd = openSync(tmp, flags, fileMode);
      try {
        writeFileSync(fd, content, "utf8");
      } finally {
        closeSync(fd);
      }
      staged.push({ tmp, dest });
    }

    // Re-check destinations and directory identity before publishing any file.
    if (realpathSync(dir) !== canonicalDir || symlinkIn(canonicalDir) !== null) {
      throw new Error("Refusing to publish reports: output directory changed");
    }
    const beforePublish = checkWriteTargets(canonicalDir, files.map(([name]) => name), forbiddenInputs);
    if (beforePublish.length > 0) throw new Error(beforePublish.join("; "));

    const written: string[] = [];
    for (const entry of staged) {
      renameSync(entry.tmp, entry.dest);
      written.push(entry.dest);
    }
    return written;
  } catch (err) {
    for (const entry of staged) {
      try {
        unlinkSync(entry.tmp);
      } catch {
        // Already renamed or cleaned up.
      }
    }
    throw err;
  }
}

export const jsonText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
