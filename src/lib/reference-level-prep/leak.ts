import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants as fsConstants, lstatSync, openSync, readdirSync, readFileSync, closeSync } from "node:fs";
import { join, resolve } from "node:path";

// Minimum length for free-text markers (sentences, teaching steps, reasons, source transcripts).
const MIN_TEXT = 16;

export interface ScannedCheckout {
  lines: string[];
  problems: string[];
}

const sha12 = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 12);

// Reads an untracked regular file without following symlinks. Redacts filename in refusal diagnostics.
function readUntrackedFileNoFollow(filePath: string, rel: string): { ok: true; text: string } | { ok: false; problem: string } {
  const stat = lstatSync(filePath);
  if (stat.isSymbolicLink()) return { ok: false, problem: `untracked symlink refused (sha256:${sha12(rel)})` };
  if (!stat.isFile()) return { ok: false, problem: `untracked non-regular file refused (sha256:${sha12(rel)})` };
  const noFollow = fsConstants.O_NOFOLLOW ?? 0;
  const fd = openSync(filePath, fsConstants.O_RDONLY | noFollow);
  try {
    return { ok: true, text: readFileSync(fd, "utf8") };
  } finally {
    closeSync(fd);
  }
}

// Scans staged (--cached) and working-tree added paths/lines since `base`, plus untracked paths/contents (no symlinks).
export function scanCheckout(repoRoot: string, base: string): ScannedCheckout {
  const git = (...args: string[]): string => execFileSync("git", ["-C", repoRoot, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const start = git("merge-base", base, "HEAD").trim();
  const stagedPaths = git("diff", "--cached", "--name-only", "--diff-filter=AMR", start, "--").split("\n").filter(Boolean);
  const stagedLines = git("diff", "--cached", "--no-color", "--unified=0", start, "--").split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++"));
  const changedPaths = git("diff", "--name-only", "--diff-filter=AMR", start, "--").split("\n").filter(Boolean);
  const diffLines = git("diff", "--no-color", "--unified=0", start, "--").split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++"));
  const untracked = git("ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean);
  const problems: string[] = [];
  const untrackedLines: string[] = [];
  for (const rel of untracked) {
    untrackedLines.push(`[path] ${rel}`);
    const read = readUntrackedFileNoFollow(join(repoRoot, rel), rel);
    if (!read.ok) problems.push(read.problem);
    else untrackedLines.push(...read.text.split("\n"));
  }
  const uniquePaths = [...new Set([...stagedPaths, ...changedPaths])];
  return {
    lines: [...uniquePaths.map((p) => `[path] ${p}`), ...stagedLines, ...diffLines, ...untrackedLines],
    problems,
  };
}

// Convenience wrapper returning just the scanned lines (throws on untracked symlinks so callers never treat them as clean).
export function addedLinesOf(repoRoot: string, base: string): string[] {
  const scanned = scanCheckout(repoRoot, base);
  if (scanned.problems.length > 0) throw new Error(scanned.problems.join("; "));
  return scanned.lines;
}

export interface LeakMarker {
  text: string;
  category: "private_dir" | "source_key" | "source_ref" | "title" | "private_text";
}

export function markersOf(privateDir: string, source: string, always: Iterable<string>, texts: Iterable<string>): LeakMarker[] {
  const seen = new Map<string, LeakMarker>();
  const add = (raw: string, category: LeakMarker["category"]): void => {
    const trimmed = raw.trim();
    if (trimmed === "") return;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) seen.set(key, { text: trimmed, category });
  };
  add(resolve(privateDir), "private_dir");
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
