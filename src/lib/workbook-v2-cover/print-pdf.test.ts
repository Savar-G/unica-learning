import { PDFArray, PDFDocument, PDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { sha256 } from "@/lib/workbook-v2/hash";
import { printPdf } from "./print-pdf";

/** A PDF whose pages are told apart by their widths: page i is `first + i` points wide. */
async function pdfOf(count: number, first: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  for (let i = 0; i < count; i++) doc.addPage([first + i, 792]);
  return doc.save();
}
const widths = async (pdf: Uint8Array) => (await PDFDocument.load(pdf)).getPages().map((p) => p.getWidth());

describe("the print PDF of a book with its cover", () => {
  it("is cover pages 1 and 2, every interior page in order, then cover pages 3 and 4", async () => {
    const [cover, interior] = await Promise.all([pdfOf(4, 100), pdfOf(8, 200)]);
    const made = await printPdf(cover, interior, sha256(interior));
    if (!made.ok) throw new Error(made.reason);
    expect(made.pages).toBe(12);
    expect(await widths(made.pdf)).toEqual([100, 101, 200, 201, 202, 203, 204, 205, 206, 207, 102, 103]);
  });

  it("copies each interior page as it is", async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    for (let i = 0; i < 4; i++) doc.addPage([612, 792]).drawText(`Interior page ${i + 1}`, { x: 50, y: 700, size: 12 });
    const interior = await doc.save({ useObjectStreams: false });
    const made = await printPdf(await pdfOf(4, 612), interior, sha256(interior));
    if (!made.ok) throw new Error(made.reason);
    const out = await PDFDocument.load(made.pdf);
    const original = await PDFDocument.load(interior);
    // The bytes of the content streams of a page: what it draws.
    const stream = (d: PDFDocument, i: number) => {
      const contents = d.getPages()[i].node.Contents();
      const parts = contents instanceof PDFArray ? contents.asArray() : [contents];
      return parts.map((part) => {
        const raw = d.context.lookup(part);
        return raw instanceof PDFRawStream ? Buffer.from(raw.contents).toString("latin1") : "";
      }).join("|");
    };
    // Each page draws its own text, so a page in the wrong place or with other bytes would differ.
    expect(new Set([0, 1, 2, 3].map((i) => stream(original, i))).size).toBe(4);
    for (let i = 0; i < 4; i++) expect(stream(out, i + 2)).toBe(stream(original, i));
  });

  it("refuses an interior whose bytes are not the approved file", async () => {
    const [cover, interior] = await Promise.all([pdfOf(4, 100), pdfOf(8, 200)]);
    const made = await printPdf(cover, interior, sha256(await pdfOf(8, 300)));
    expect(made).toEqual({ ok: false, reason: expect.stringMatching(/not the approved file: its SHA-256 differs/) });
  });

  it("refuses a book whose pages with the cover are not a multiple of 4, and a cover that is not 4 pages", async () => {
    const interior = await pdfOf(6, 200);
    expect(await printPdf(await pdfOf(4, 100), interior, sha256(interior))).toEqual({ ok: false, reason: expect.stringMatching(/10 pages, which is not a multiple of 4/) });
    const even = await pdfOf(8, 200);
    expect(await printPdf(await pdfOf(2, 100), even, sha256(even))).toEqual({ ok: false, reason: expect.stringMatching(/cover has 2 pages/) });
  });
});
