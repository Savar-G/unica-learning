import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// AS 9.5 and AS 11.2 (UNI-271): the engine and the freeze never read reference data. Reference photos and their records
// are advice for the admin tool's reference panel only; a book is made from the bank's `content`, never from them. This
// guard fails when a module of the engine, the bank (its freeze, import and stores), the bank check, the book job or their
// scripts names the reference table or bucket, or imports the reference records, the kit, or the sheet review modules
// that read them (its loader, its server seams and the panel). The one allowed import is the reference kit's path
// guard, which the bank import command uses to check where it writes files; it reads no reference data.

const ROOTS = [
  "src/lib/workbook-v2", "src/lib/workbook-v2-bank", "src/lib/workbook-v2-publish", "src/lib/workbook-v2-results",
  "src/lib/admin-bank-check.ts", "src/app/api/admin/bank-check", "src/app/api/workbook-v2-publish",
];
const SCRIPTS = /^workbook-v2.*\.(ts|mjs)$/;
const ALLOWED_IMPORTS = new Set(["@/lib/reference-record/output-guard"]);
const NAMES = /bank_reference_images|curriculum-reference|REFERENCE_TABLE|REFERENCE_BUCKET/;
const IMPORT = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["']([^"']+)["']/g;

const isReferenceImport = (spec: string): boolean =>
  !ALLOWED_IMPORTS.has(spec) && (/(^|\/)reference-(record|kit|level-prep|method)(\/|$)/.test(spec) || /workbook-v2-review\/(load|server|reference-panel)$/.test(spec));

/** The lines of one source that read reference data, as "line: text". */
function referenceReads(source: string): string[] {
  const hits: string[] = [];
  source.split("\n").forEach((line, i) => {
    const specs = [...line.matchAll(IMPORT)].map((m) => m[1]);
    if (NAMES.test(line) || specs.some(isReferenceImport)) hits.push(`${i + 1}: ${line.trim()}`);
  });
  return hits;
}

function sources(dir: string): string[] {
  if (/\.(ts|tsx)$/.test(dir)) return [dir];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(ts|tsx|mjs)$/.test(entry.name) && !/\.test\.|\.fixtures\./.test(entry.name) ? [path] : [];
  });
}

describe("reference isolation", () => {
  it("finds the table, the bucket and a reference import, and lets the path guard through", () => {
    expect(referenceReads('await db.from("bank_reference_images").select("*");')).toHaveLength(1);
    expect(referenceReads('const bucket = "curriculum-reference";')).toHaveLength(1);
    expect(referenceReads('import { renderRecordToMarkdown } from "@/lib/reference-record/render-markdown";')).toHaveLength(1);
    expect(referenceReads('import { REFERENCE_TABLE } from "@/lib/reference-record";')).toHaveLength(1);
    expect(referenceReads('const kit = await import("@/lib/reference-kit/check");')).toHaveLength(1);
    expect(referenceReads('import { referencePanel } from "@/lib/workbook-v2-review/reference-panel";')).toHaveLength(1);
    expect(referenceReads('import { loadSheetReview } from "@/lib/workbook-v2-review/load";')).toHaveLength(1);
    expect(referenceReads('import { sheetReviewDeps } from "@/lib/workbook-v2-review/server";')).toHaveLength(1);
    expect(referenceReads('import { findGitAncestor } from "@/lib/reference-record/output-guard";')).toEqual([]);
    expect(referenceReads('import { freezeLevel } from "./freeze-level";')).toEqual([]);
  });

  it("no module of the engine, the freeze, the bank check or the book job reads reference data", () => {
    const scripts = readdirSync(join(process.cwd(), "scripts")).filter((name) => SCRIPTS.test(name)).map((name) => join(process.cwd(), "scripts", name));
    const files = [...ROOTS.flatMap((root) => sources(join(process.cwd(), root))), ...scripts];
    expect(files.length).toBeGreaterThan(20);
    const found = files.flatMap((file) => referenceReads(readFileSync(file, "utf8")).map((hit) => `${relative(process.cwd(), file)}:${hit}`));
    expect(found).toEqual([]);
  });
});
