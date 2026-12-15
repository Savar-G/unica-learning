// The cover of a stored v2 book for the admin area (UNI-252): its 4 pages as a PDF, or with `print` one PDF of the whole
// book in reading order (cover pages 1 and 2, the approved interior unchanged, cover pages 3 and 4). It reads the book
// row, the saved input and the PDF through the given seams, so the route and its tests share it. It writes nothing.
import { bookLevelName } from "@/lib/workbook-v2-bank/level-names";
import type { CoverRenderer } from "@/lib/workbook-v2/render/cover";
import type { WorkbookCoverRow } from "@/lib/admin-workbook-cover";
import { coverModel, coverName, storedCoverFacts } from "./cover-model";
import { printPdf } from "./print-pdf";

export interface CoverDeps {
  row(id: string): Promise<WorkbookCoverRow | null>;
  file(path: string): Promise<Uint8Array | null>;
  renderer(): Promise<CoverRenderer>;
}

export type CoverResult =
  | { status: "not-found" }
  | { status: "refused"; reason: string }
  | { status: "ok"; pdf: Uint8Array; fileName: string };

const refused = (reason: string): CoverResult => ({ status: "refused", reason });

/** "ava" for a file name: letters and digits only, lower case. */
const fileWord = (name: string) => name.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "child";

export async function workbookCover(deps: CoverDeps, id: string, print: boolean): Promise<CoverResult> {
  const row = await deps.row(id);
  if (!row) return { status: "not-found" };
  if (row.generator !== "v2") return refused("This is a v1 workbook. Only a v2 workbook gets its cover here.");
  if (!row.pdfPath || !row.pdfSha256) return refused("This workbook has no PDF yet, so it has no cover yet.");
  if (!row.inputPath || !row.inputHash || !row.snapshotId || !row.snapshotHash || !row.pagesPerDay) return refused("This workbook has no saved input, so its cover cannot be made.");
  const levelName = bookLevelName(row.levels, row.levelName);
  if (!levelName) return refused("This workbook has no level name, so its cover cannot be made.");
  if (!coverName(row.childName)) return refused("This workbook's child has no first name, so its cover cannot be made.");

  const input = await deps.file(row.inputPath);
  if (!input) return refused("The saved input of this workbook could not be read from storage.");
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(input));
  } catch {
    return refused("The saved input of this workbook is not JSON.");
  }
  const stored = storedCoverFacts(raw, { snapshotId: row.snapshotId, snapshotHash: row.snapshotHash, inputHash: row.inputHash, pagesPerDay: row.pagesPerDay });
  if (!stored.ok) return refused(stored.reason);
  if (stored.levelName !== levelName) return refused("The saved input of this workbook is for another level than the book row.");

  const model = coverModel({ child: row.childName, book: row.number, levelName, days: stored.days });
  const cover = await (await deps.renderer()).render(model);
  if (cover.problems.length > 0) return refused(cover.problems.join(" "));
  const name = `unica-${fileWord(row.childName)}-workbook-${row.number}`;
  if (!print) return { status: "ok", pdf: cover.pdf, fileName: `${name}-cover.pdf` };

  const interior = await deps.file(row.pdfPath);
  if (!interior) return refused("The PDF of this workbook could not be read from storage.");
  const merged = await printPdf(cover.pdf, interior, row.pdfSha256);
  if (!merged.ok) return refused(merged.reason);
  return { status: "ok", pdf: merged.pdf, fileName: `${name}-print.pdf` };
}
