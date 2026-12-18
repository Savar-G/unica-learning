import { PDFDocument } from "pdf-lib";
import { LEADING_COVER_PAGES } from "@/lib/workbook-v2/assemble/physical-schedule";
import { sha256 } from "@/lib/workbook-v2/hash";
import { COVER_PAGE_COUNT } from "@/lib/workbook-v2/render/cover";

export const PRINT_PAGE_MULTIPLE = 4;

export type PrintPdf = { ok: true; pdf: Uint8Array; pages: number } | { ok: false; reason: string };

export async function printPdf(cover: Uint8Array, interior: Uint8Array, interiorSha256: string): Promise<PrintPdf> {
  if (sha256(interior) !== interiorSha256) return { ok: false, reason: "The stored PDF of this workbook is not the approved file: its SHA-256 differs from the book row. Nothing was printed with the cover." };
  const [front, inner] = await Promise.all([PDFDocument.load(cover, { updateMetadata: false }), PDFDocument.load(interior, { updateMetadata: false })]);
  if (front.getPageCount() !== COVER_PAGE_COUNT) return { ok: false, reason: `The cover has ${front.getPageCount()} pages, and a cover has ${COVER_PAGE_COUNT}.` };
  const pages = COVER_PAGE_COUNT + inner.getPageCount();
  if (pages % PRINT_PAGE_MULTIPLE !== 0) return { ok: false, reason: `The book and its cover have ${pages} pages, which is not a multiple of ${PRINT_PAGE_MULTIPLE}.` };
  const out = await PDFDocument.create({ updateMetadata: false });
  const coverPages = await out.copyPages(front, front.getPageIndices());
  const middle = await out.copyPages(inner, inner.getPageIndices());
  for (const page of [...coverPages.slice(0, LEADING_COVER_PAGES), ...middle, ...coverPages.slice(LEADING_COVER_PAGES)]) out.addPage(page);
  return { ok: true, pdf: await out.save(), pages };
}
