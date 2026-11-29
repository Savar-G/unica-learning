import { execFileSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// Text that the private files hold and that must never be in the checkout.
const MIN_TEXT = 24;

// The lines that this branch adds since it left the base (also when the base has moved on), and the lines of each file
// that git does not track yet.
export function addedLinesOf(repoRoot: string, base: string): string[] {
  const git = (...args: string[]): string => execFileSync("git", ["-C", repoRoot, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const start = git("merge-base", base, "HEAD").trim();
  const diff = git("diff", "--no-color", "--unified=0", start, "--").split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++"));
  const untracked = git("ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean);
  return [...diff, ...untracked.flatMap((file) => readFileSync(join(repoRoot, file), "utf8").split("\n"))];
}

// The words that only the private files hold: the source name, the folder path, each page ref and each long text that
// a person or a model wrote (titles, teaching steps, reasons, summaries). Text that code writes into a report is not one.
// `always`: words that are markers at any length, such as the topic titles.
export function markersOf(privateDir: string, source: string, always: Iterable<string>, texts: Iterable<string>): string[] {
  const markers = new Set<string>([resolve(privateDir), source, ...[...always].map((t) => t.trim())]);
  for (const text of texts) if (text.startsWith(`${source}:`) || text.trim().length >= MIN_TEXT) markers.add(text.trim());
  return [...markers].filter((m) => m.trim() !== "");
}

export interface LeakHit {
  marker: string;
  line: string;
}

export function findLeaks(lines: readonly string[], markers: readonly string[]): LeakHit[] {
  const lower = markers.map((m) => m.toLowerCase());
  const hits: LeakHit[] = [];
  for (const line of lines) {
    const text = line.toLowerCase();
    // The longest marker that the line holds says the most about what leaked.
    const found = lower.map((m, i) => (text.includes(m) ? i : -1)).filter((i) => i >= 0).sort((a, b) => markers[b].length - markers[a].length);
    if (found.length > 0) hits.push({ marker: markers[found[0]], line: line.slice(0, 120) });
  }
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
