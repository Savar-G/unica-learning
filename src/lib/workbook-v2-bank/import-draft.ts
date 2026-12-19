import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";
import { findGitAncestor } from "@/lib/reference-record/output-guard";
import { canonicalJson } from "@/lib/workbook-v2/hash";
import { checkDraft, KEPT_FIELDS, type DraftRows } from "./draft";
import type { BankItemStatus, BankStore, LevelRows, LevelWrite } from "./types";

export interface ImportCounts { added: number; changed: number; unchanged: number; retired: number }
export type ImportResult =
  | { ok: true; levelId: string; version: string; counts: ImportCounts; warnings: string[] }
  | { ok: false; problems: string[] };

type Item = { status: BankItemStatus; revision?: number };

const fieldsOf = (row: object): string => canonicalJson(Object.fromEntries(Object.entries(row).filter(([key]) => key !== "status" && key !== "revision")));

function planItems<Row extends Item>(
  current: readonly Row[],
  wanted: readonly Partial<Row>[],
  key: (row: Partial<Row>) => string,
  revised: boolean,
  counts: ImportCounts,
  kept: Partial<Row> = {},
): Row[] {
  const before = new Map(current.map((row) => [key(row), row]));
  const seen = new Set<string>();
  const writes: Row[] = [];
  const next = (row: Row) => (revised ? { revision: (row.revision ?? 0) + 1 } : {});
  for (const fresh of wanted) {
    const id = key(fresh);
    seen.add(id);
    const old = before.get(id);
    if (!old) {
      writes.push({ ...kept, ...fresh, status: "draft", ...(revised ? { revision: 1 } : {}) } as Row);
      counts.added++;
      continue;
    }
    const merged = { ...old, ...fresh };
    if (old.status !== "retired" && fieldsOf(old) === fieldsOf(merged)) {
      counts.unchanged++;
      continue;
    }
    writes.push({ ...merged, status: "draft", ...next(old) });
    counts.changed++;
  }
  for (const old of current) {
    if (seen.has(key(old)) || old.status === "retired") continue;
    writes.push({ ...old, status: "retired", ...next(old) });
    counts.retired++;
  }
  return writes;
}

export function planImport(current: LevelRows, rows: DraftRows): { write: LevelWrite; counts: ImportCounts } {
  const counts: ImportCounts = { added: 0, changed: 0, unchanged: 0, retired: 0 };
  const old = current.level;
  const level = {
    ...rows.level,
    status: old?.status ?? "draft",
    config: { ...old?.config, ...rows.level.config },
  };
  const byId = (row: { id?: string }) => String(row.id);
  return {
    write: {
      expected: current.version,
      level,
      topics: planItems(current.topics, rows.topics, byId, false, counts, KEPT_FIELDS.topics),
      sheets: planItems(current.sheets, rows.sheets, (row) => String(row.sheet_id), true, counts),
      questions: planItems(current.questions, rows.questions, byId, true, counts),
      scenarios: planItems(current.scenarios, rows.scenarios, byId, true, counts, KEPT_FIELDS.scenarios),
      regionPacks: planItems(current.regionPacks, rows.regionPacks, byId, true, counts, KEPT_FIELDS.regionPacks),
    },
    counts,
  };
}

export async function importDraft(draft: unknown, store: BankStore): Promise<ImportResult> {
  const checked = checkDraft(draft);
  if (!checked.ok) return checked;
  const current = await store.readLevel(checked.rows.level.id);
  const { write, counts } = planImport(current, checked.rows);
  const written = await store.writeLevel(write);
  if (!written.ok) return { ok: false, problems: [written.problem] };
  return { ok: true, levelId: write.level.id, version: written.version, counts, warnings: checked.warnings };
}

const MAX_LINKS = 40;

function gitAncestorUnresolved(candidate: string): string | null {
  for (let cursor = candidate; ; cursor = dirname(cursor)) {
    try {
      lstatSync(join(cursor, ".git"));
      return cursor;
    } catch {
    }
    if (dirname(cursor) === cursor) return null;
  }
}

// External (POSIX): path resolution expands symlinks component-by-component before collapsing '..', so lexical path.resolve misses symlink traversal.
function resolveSymlinksPosix(path: string, visited: string[] = [], links = 0): string {
  const splitParts = (p: string): string[] => p.split(/[\\/]+/).filter((seg) => seg !== "" && seg !== ".");
  let current = isAbsolute(path) ? parse(path).root : resolveSymlinksPosix(process.cwd(), [], links);
  const queue = splitParts(isAbsolute(path) ? path.slice(current.length) : path);
  let linkCount = links;
  for (let i = 0; i < queue.length; i++) {
    const part = queue[i];
    if (part === "..") {
      current = dirname(current);
      continue;
    }
    const next = join(current, part);
    visited.push(next);
    let isLink = false;
    try {
      isLink = lstatSync(next).isSymbolicLink();
    } catch {
      const tail = queue.slice(i + 1);
      if (tail.includes("..")) {
        throw new Error(`Refusing the draft file ${path}: it traverses ".." through non-existent component ${next}.`);
      }
      return tail.length > 0 ? join(next, ...tail) : next;
    }
    if (isLink) {
      linkCount++;
      if (linkCount > MAX_LINKS) throw new Error(`${path} has too many symbolic links.`);
      const target = readlinkSync(next);
      const rest = queue.slice(i + 1);
      if (isAbsolute(target)) {
        const root = parse(target).root;
        current = root;
        queue.splice(0, queue.length, ...splitParts(target.slice(root.length)), ...rest);
      } else {
        queue.splice(0, queue.length, ...splitParts(target), ...rest);
      }
      i = -1;
      continue;
    }
    current = next;
  }
  return current;
}

// External (POSIX): resolve real symlinks before collapsing '..' to prevent symlink traversal into a git repository.
export function assertOutsideGitRepo(filePath: string): string {
  const absolute = resolve(filePath);
  const visited: string[] = [];
  const resolved = resolveSymlinksPosix(filePath, visited);
  const repo =
    gitAncestorUnresolved(absolute) ??
    visited.reduce<string | null>((found, step) => found ?? gitAncestorUnresolved(step), null) ??
    gitAncestorUnresolved(resolved) ??
    findGitAncestor(absolute) ??
    findGitAncestor(dirname(absolute)) ??
    findGitAncestor(resolved);
  if (repo) {
    throw new Error(`Refusing the draft file ${absolute}: it is inside a git repository (${repo}). Keep draft files in a private folder outside every repository.`);
  }
  return resolved;
}

export function readDraftFile(filePath: string): unknown {
  const safePath = assertOutsideGitRepo(filePath);
  return JSON.parse(readFileSync(safePath, "utf8"));
}

export async function runBankImport(filePath: string, store: BankStore): Promise<ImportResult> {
  let draft: unknown;
  try {
    draft = readDraftFile(filePath);
  } catch (cause) {
    return { ok: false, problems: [cause instanceof Error ? cause.message : String(cause)] };
  }
  return importDraft(draft, store);
}

export function formatImport(result: ImportResult): string {
  if (!result.ok) return `The draft was not imported. Nothing was written.\n${result.problems.map((p) => `- ${p}`).join("\n")}`;
  const { added, changed, unchanged, retired } = result.counts;
  return [`Imported level ${result.levelId}: ${added} added, ${changed} changed, ${unchanged} unchanged, ${retired} retired.`, ...result.warnings.map((w) => `Warning: ${w}`)].join("\n");
}
