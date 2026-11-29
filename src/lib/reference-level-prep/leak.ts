import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants as fsConstants, existsSync, lstatSync, openSync, readdirSync, readFileSync, closeSync } from "node:fs";
import { join, resolve } from "node:path";

// Minimum length for free-text markers (sentences, teaching steps, reasons, source transcripts).
const MIN_TEXT = 16;

// One scanned line, with the checkout path it came from (null when git did not name the path plainly). A folder scan
// also gives the line number in the file (0 for the line that names the path).
export interface ScannedLine {
  path: string | null;
  text: string;
  line?: number;
  // For a blob of the git index or of HEAD: where it was read.
  where?: "index" | "HEAD";
}

export interface ScannedCheckout {
  lines: ScannedLine[];
  problems: string[];
}

export const sha12 = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 12);

// Reads a regular file without following symlinks. Redacts filename in refusal diagnostics.
function readFileNoFollow(filePath: string, rel: string, kind: string): { ok: true; text: string } | { ok: false; problem: string } {
  const stat = lstatSync(filePath);
  if (stat.isSymbolicLink()) return { ok: false, problem: `${kind} symlink refused (sha256:${sha12(rel)})` };
  if (!stat.isFile()) return { ok: false, problem: `${kind} non-regular file refused (sha256:${sha12(rel)})` };
  const noFollow = fsConstants.O_NOFOLLOW ?? 0;
  const fd = openSync(filePath, fsConstants.O_RDONLY | noFollow);
  try {
    return { ok: true, text: readFileSync(fd, "utf8") };
  } finally {
    closeSync(fd);
  }
}

const ESCAPES: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };

// A path as git prints it: C-quoted ("a\tb", octal bytes for UTF-8) when it holds an unusual character.
export function unquoteGitPath(name: string): string | null {
  if (!name.startsWith('"')) return name;
  if (!name.endsWith('"') || name.length < 2) return null;
  const bytes: number[] = [];
  const body = name.slice(1, -1);
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch !== "\\") {
      bytes.push(...Buffer.from(ch, "utf8"));
      continue;
    }
    const next = body[i + 1];
    if (next !== undefined && /[0-7]/.test(next)) {
      bytes.push(parseInt(body.slice(i + 1, i + 4), 8));
      i += 3;
    } else if (next !== undefined && Object.hasOwn(ESCAPES, next)) {
      bytes.push(ESCAPES[next]);
      i += 1;
    } else {
      return null;
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

// The added lines of a `git diff --unified=0`, each with the path of its file. A header line names the file; every "+"
// line of a hunk is added text, also one that starts with "+++". A quoted path is unquoted; one that cannot be read is null.
function addedDiffLines(diff: string): ScannedLine[] {
  const out: ScannedLine[] = [];
  let path: string | null = null;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      inHunk = false;
      path = null;
    } else if (!inHunk && line.startsWith("+++ ")) {
      // Git ends the name with a tab when it holds a space.
      const name = unquoteGitPath(line.slice(4).replace(/\t$/, ""));
      path = name !== null && name.startsWith("b/") ? name.slice(2) : null;
    } else if (line.startsWith("@@")) {
      inHunk = true;
    } else if (inHunk && line.startsWith("+")) {
      out.push({ path, text: line });
    }
  }
  return out;
}

const gitRunner = (repoRoot: string) => (...args: string[]): string =>
  execFileSync("git", ["-C", repoRoot, "-c", "core.quotePath=false", ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
const gitBytes = (repoRoot: string, ...args: string[]): Buffer =>
  execFileSync("git", ["-C", repoRoot, ...args], { maxBuffer: 256 * 1024 * 1024 });
const nulList = (out: string): string[] => out.split("\0").filter(Boolean);
const textLines = (path: string, text: string, where?: ScannedLine["where"]): ScannedLine[] =>
  text.split("\n").map((t, i) => ({ path, text: t, line: i + 1, ...(where ? { where } : {}) }));

// The binary files of a `git diff --numstat -z` (git prints "-" for their added and deleted counts).
const binaryPaths = (numstat: string): string[] =>
  nulList(numstat).filter((entry) => entry.startsWith("-\t-\t")).map((entry) => entry.slice(4));

// Scans staged (--cached) and working-tree added paths/lines since `base`, plus untracked paths/contents (no symlinks).
// A rename counts as a new file (all its lines are added). A binary file is read in full, from the index and from the
// working tree, because a diff shows none of its text.
export function scanCheckout(repoRoot: string, base: string): ScannedCheckout {
  const git = gitRunner(repoRoot);
  const start = git("merge-base", base, "HEAD").trim();
  const stagedPaths = nulList(git("diff", "--cached", "--no-renames", "--name-only", "-z", "--diff-filter=AM", start, "--"));
  const stagedLines = addedDiffLines(git("diff", "--cached", "--no-renames", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "--unified=0", start, "--"));
  const changedPaths = nulList(git("diff", "--no-renames", "--name-only", "-z", "--diff-filter=AM", start, "--"));
  const diffLines = addedDiffLines(git("diff", "--no-renames", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "--unified=0", start, "--"));
  const untracked = nulList(git("ls-files", "--others", "--exclude-standard", "-z"));
  const problems: string[] = [];
  const binaryLines: ScannedLine[] = [];
  for (const rel of binaryPaths(git("diff", "--cached", "--no-renames", "--numstat", "-z", start, "--"))) {
    try {
      binaryLines.push(...textLines(rel, gitBytes(repoRoot, "cat-file", "blob", `:${rel}`).toString("utf8"), "index"));
    } catch {
      // Deleted from the index: nothing to read.
    }
  }
  for (const rel of binaryPaths(git("diff", "--no-renames", "--numstat", "-z", start, "--"))) {
    const read = existsSync(join(repoRoot, rel)) ? readFileNoFollow(join(repoRoot, rel), rel, "changed binary") : null;
    if (read && !read.ok) problems.push(read.problem);
    else if (read) binaryLines.push(...textLines(rel, read.text));
  }
  const untrackedLines: ScannedLine[] = [];
  for (const rel of untracked) {
    untrackedLines.push({ path: rel, text: `[path] ${rel}` });
    const read = readFileNoFollow(join(repoRoot, rel), rel, "untracked");
    if (!read.ok) problems.push(read.problem);
    else untrackedLines.push(...read.text.split("\n").map((text) => ({ path: rel, text })));
  }
  const uniquePaths = [...new Set([...stagedPaths, ...changedPaths])];
  return {
    lines: [...uniquePaths.map((p) => ({ path: p, text: `[path] ${p}` })), ...stagedLines, ...diffLines, ...binaryLines, ...untrackedLines],
    problems,
  };
}

// One `-z` entry of ls-files or ls-tree: the meta before the first tab, the path (which may hold tabs) after it.
const splitEntry = (entry: string): [string, string] => {
  const tab = entry.indexOf("\t");
  return [entry.slice(0, tab), entry.slice(tab + 1)];
};

// Every blob that the git index and HEAD hold under a folder, so that a clean working tree cannot hide a staged or
// committed file. Each blob is read once; a symlink blob is refused unread.
export function scanTrackedBlobs(repoRoot: string, rel: string): ScannedCheckout {
  const git = gitRunner(repoRoot);
  const spec = `:(literal)${rel}`;
  const entries: Array<{ mode: string; sha: string; path: string; where: "index" | "HEAD" }> = [];
  for (const entry of nulList(git("ls-files", "-s", "-z", "--", spec))) {
    const [meta, path] = splitEntry(entry);
    const [mode, sha] = meta.split(" ");
    entries.push({ mode, sha, path, where: "index" });
  }
  let head = "";
  try {
    head = git("ls-tree", "-r", "-z", "HEAD", "--", spec);
  } catch {
    // No commit yet.
  }
  for (const entry of nulList(head)) {
    const [meta, path] = splitEntry(entry);
    const [mode, , sha] = meta.split(" ");
    entries.push({ mode, sha, path, where: "HEAD" });
  }
  const lines: ScannedLine[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const { mode, sha, path, where } of entries) {
    if (seen.has(`${sha} ${path}`)) continue;
    seen.add(`${sha} ${path}`);
    lines.push({ path, text: `[path] ${path}`, line: 0, where });
    if (mode === "120000") {
      problems.push(`${where} symlink refused (sha256:${sha12(path)})`);
      continue;
    }
    lines.push(...textLines(path, gitBytes(repoRoot, "cat-file", "blob", sha).toString("utf8"), where));
  }
  return { lines, problems };
}

// Convenience wrapper returning just the scanned lines (throws on untracked symlinks so callers never treat them as clean).
export function addedLinesOf(repoRoot: string, base: string): string[] {
  const scanned = scanCheckout(repoRoot, base);
  if (scanned.problems.length > 0) throw new Error(scanned.problems.join("; "));
  return scanned.lines.map((l) => l.text);
}

// True when a checkout path is the folder `dir` (relative to the checkout) or inside it.
export const isPathUnder = (path: string | null, dir: string): boolean => path !== null && (path === dir || path.startsWith(`${dir}/`));

// Every line of every file in a folder of the checkout (tracked or not), whatever the base commit. Refuses links.
export function scanFolder(repoRoot: string, rel: string): ScannedCheckout {
  const lines: ScannedLine[] = [];
  const problems: string[] = [];
  const walk = (at: string): void => {
    const stat = lstatSync(join(repoRoot, at));
    if (stat.isDirectory() && !stat.isSymbolicLink()) {
      for (const name of readdirSync(join(repoRoot, at)).sort()) walk(`${at}/${name}`);
      return;
    }
    lines.push({ path: at, text: `[path] ${at}`, line: 0 });
    const read = readFileNoFollow(join(repoRoot, at), at, "report folder");
    if (!read.ok) problems.push(read.problem);
    else lines.push(...read.text.split("\n").map((text, i) => ({ path: at, text, line: i + 1 })));
  };
  walk(rel);
  return { lines, problems };
}

export interface LeakMarker {
  text: string;
  category: "private_dir" | "source_key" | "source_ref" | "title" | "private_text" | "private_phrase" | "printed_math";
}

// Phrases are short private texts (such as the spoken captions of a worked table) matched as whole words.
export function markersOf(
  privateDirs: string | readonly string[],
  source: string,
  always: Iterable<string>,
  texts: Iterable<string>,
  phrases: Iterable<string> = [],
): LeakMarker[] {
  const seen = new Map<string, LeakMarker>();
  const add = (raw: string, category: LeakMarker["category"]): void => {
    const trimmed = raw.trim();
    if (trimmed === "") return;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) seen.set(key, { text: trimmed, category });
  };
  for (const dir of typeof privateDirs === "string" ? [privateDirs] : privateDirs) add(resolve(dir), "private_dir");
  add(source, "source_key");
  for (const item of always) {
    const trimmed = item.trim();
    if (trimmed === "") continue;
    add(trimmed, trimmed.startsWith(`${source}:`) ? "source_ref" : "title");
  }
  for (const item of texts) {
    for (const line of item.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.startsWith(`${source}:`)) add(trimmed, "source_ref");
      else if (trimmed.length >= MIN_TEXT) add(trimmed, "private_text");
    }
  }
  for (const phrase of phrases) add(phrase, "private_phrase");
  return [...seen.values()];
}

export interface LeakHit {
  confidence: "confirmed" | "heuristic";
  category: LeakMarker["category"];
  fingerprint: string;
  markerLength: number;
  lineIndex: number;
  isPath: boolean;
}

const isWordChar = (ch: string | undefined): boolean => ch !== undefined && /[a-z0-9_]/i.test(ch);

function hasWholeWordMatch(haystack: string, needle: string): boolean {
  let at = haystack.indexOf(needle);
  while (at >= 0) {
    const before = at > 0 ? haystack[at - 1] : undefined;
    const after = at + needle.length < haystack.length ? haystack[at + needle.length] : undefined;
    if (!isWordChar(before) && !isWordChar(after)) return true;
    at = haystack.indexOf(needle, at + 1);
  }
  return false;
}

// Distinguishes confirmed matches (private paths, refs, exact source tokens, long private sentences, or whole-word titles)
// from heuristic matches (short titles appearing only inside another identifier), without exposing raw private text.
export function findLeaks(lines: readonly string[], markers: readonly LeakMarker[]): LeakHit[] {
  const lower = markers.map((m) => m.text.toLowerCase());
  const hits: LeakHit[] = [];
  lines.forEach((line, lineIndex) => {
    const text = line.toLowerCase();
    const isPath = line.startsWith("[path] ");
    const matches: Array<{ index: number; confidence: "confirmed" | "heuristic" }> = [];
    for (let i = 0; i < markers.length; i += 1) {
      const needle = lower[i];
      if (!text.includes(needle)) continue;
      const { category } = markers[i];
      const confirmed =
        category === "private_dir" ||
        category === "source_ref" ||
        category === "private_text" ||
        (category === "source_key" && (isPath || hasWholeWordMatch(text, needle))) ||
        (category === "private_phrase" && hasWholeWordMatch(text, needle)) ||
        (category === "title" && (needle.length >= MIN_TEXT || hasWholeWordMatch(text, needle)));
      matches.push({ index: i, confidence: confirmed ? "confirmed" : "heuristic" });
    }
    if (matches.length === 0) return;
    matches.sort((a, b) => {
      if (a.confidence !== b.confidence) return a.confidence === "confirmed" ? -1 : 1;
      return markers[b.index].text.length - markers[a.index].text.length;
    });
    const best = matches[0];
    const marker = markers[best.index];
    hits.push({
      confidence: best.confidence,
      category: marker.category,
      fingerprint: sha12(marker.text),
      markerLength: marker.text.length,
      lineIndex,
      isPath,
    });
  });
  return hits;
}

// Files and folders that other users of the computer can read.
export function openModes(dir: string): string[] {
  const out: string[] = [];
  const walk = (path: string): void => {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) return void out.push(`${path} is a symlink`);
    const want = stat.isDirectory() ? 0o700 : 0o600;
    if ((stat.mode & 0o077) !== 0) out.push(`${path} has mode ${(stat.mode & 0o777).toString(8)}; it must be ${want.toString(8)}`);
    if (stat.isDirectory()) for (const name of readdirSync(path)) walk(join(path, name));
  };
  walk(resolve(dir));
  return out;
}
