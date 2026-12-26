import { createHash } from "node:crypto";
import { crc32, inflateSync } from "node:zlib";
import { createClient } from "@supabase/supabase-js";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFStream } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import { fakePrintEngine } from "@/lib/print-engine-fake";
import type { RenderedPage } from "@/lib/workbook-content";
import { workbookEditRendering } from "@/lib/workbook-edit-rendering";
import { buildPrintContract, SCAN_MARKS, scanMarkName } from "@/lib/workbook-print-contract";
import { PRINT_PAGE } from "@/lib/workbook-render";
import { fixedTemplate } from "@/lib/workbook-template-fixed";
import { pngFile } from "@/lib/workbook-v2/testing/raster";

const snapshot = { parentId: "parent", draft: { id: "draft" } };
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const width = 1275, height = 1650;

function rgb(value: number) {
  const lines = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * (width * 3 + 1);
    lines[start] = y % 5;
    lines.set([value, y % 256, 255 - value], start + 1);
  }
  return pngFile(width, height, 2, lines);
}

function page(number: number, png: Uint8Array): RenderedPage {
  const image = { width, height, path: `page-${number}.png` };
  const { contract } = buildPrintContract({
    workbookId: snapshot.draft.id, image: { ...image, sha256: sha(png) }, css: PRINT_PAGE,
    page: { number, dayLabel: null, type: "cover", qrToken: "test", questions: [] },
    marks: SCAN_MARKS.map(m => ({ name: scanMarkName(m), visible: true, width: 10, height: 10,
      x: m.endsWith("l") ? 20 : 780, y: m.startsWith("t") ? 20 : 1010 })),
  });
  if (!contract) throw new Error("Missing test print contract");
  return { number, image, printContract: contract, questions: [] };
}

function storage(images: Uint8Array[], rejectUpload = false) {
  const reads: string[] = [], uploads: { path: string; bytes: Uint8Array; headers: Headers }[] = [], removals: unknown[] = [];
  const db = createClient<Database>("https://fixture.invalid", "synthetic-key", {
    auth: { persistSession: false },
    global: { fetch: async (url, init) => {
      const path = new URL(String(url)).pathname.replace("/storage/v1/object/workbook-pages/", "");
      if (init?.method === "POST" && init.body instanceof Uint8Array) {
        uploads.push({ path, bytes: init.body, headers: new Headers(init.headers) });
        return rejectUpload ? Response.json({ message: "bucket full" }, { status: 400 }) : Response.json({ Key: path });
      }
      if (init?.method === "DELETE") {
        removals.push(JSON.parse(String(init.body)));
        return Response.json({ message: "cleanup failed" }, { status: 400 });
      }
      reads.push(path);
      const png = images[Number(path.match(/^page-(\d+)\.png$/)?.[1]) - 1];
      return png ? new Response(Uint8Array.from(png)) : Response.json({ message: "missing image" }, { status: 404 });
    } },
  });
  const rendering = workbookEditRendering(db, fixedTemplate(), fakePrintEngine());
  return { reads, uploads, removals, assemble: (pages: RenderedPage[]) => rendering.assemble(snapshot, pages) };
}

async function original(images: Uint8Array[]) {
  const pdf = await PDFDocument.create();
  for (const png of images) {
    const image = await pdf.embedPng(png);
    pdf.addPage([612, 792]).drawImage(image, { x: 0, y: 0, width: 612, height: 792 });
  }
  return pdf.save();
}

async function contents(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map(sheet => {
    const commands = sheet.node.lookup(PDFName.Contents, PDFArray);
    const images = sheet.node.lookup(PDFName.Resources, PDFDict).lookup(PDFName.XObject, PDFDict);
    expect(commands.size()).toBe(1);
    expect(images.keys()).toHaveLength(1);
    const image = images.lookup(images.keys()[0], PDFStream);
    const mask = image.dict.lookupMaybe(PDFName.of("SMask"), PDFStream);
    const properties = ["Width", "Height", "BitsPerComponent", "ColorSpace", "Filter", "DecodeParms"].map(k => image.dict.get(PDFName.of(k))?.toString());
    return { size: sheet.getSize(), draw: inflateSync(commands.lookup(0, PDFStream).getContents()).toString(),
      properties, rgb: sha(inflateSync(image.getContents())), alpha: mask && sha(inflateSync(mask.getContents())) };
  });
}

afterEach(() => vi.restoreAllMocks());

describe("assembling a V1 workbook edit", () => {
  it("preserves every pixel and draw operation in input order and hashes the one uploaded PDF", async () => {
    const a = rgb(19), b = rgb(71), images = [a, b];
    const order = [2, 1, 2, 2, 1];
    const expected = await contents(await original(order.map(n => images[n - 1])));
    const fallback = vi.spyOn(PDFDocument.prototype, "embedPng");
    const db = storage(images);
    const result = await db.assemble(order.map(n => page(n, images[n - 1])));
    expect(fallback).not.toHaveBeenCalled();
    expect(db.reads).toEqual(order.map(n => `page-${n}.png`));
    expect(db.uploads).toHaveLength(1);
    const [{ path, bytes, headers }] = db.uploads;
    expect(path).toMatch(/^parent\/draft\/workbook-[0-9a-f]{24}\.pdf$/);
    expect(headers.get("Content-Type")).toBe("application/pdf");
    expect(headers.get("x-upsert")).toBe("false");
    expect(result).toEqual({ pdfPath: path, paths: [path], pdfSha256: sha(bytes) });
    expect(await contents(bytes)).toEqual(expected);
    expect(db.removals).toEqual([]);
  });

  it("keeps pdf-lib's PNG handling for legacy, changed, mismatched, transparent and grayscale pages", async () => {
    const a = rgb(25), b = rgb(42);
    const alpha = pngFile(2, 1, 6, Uint8Array.of(0, 80, 40, 10, 0, 10, 50, 140, 190));
    const grey = pngFile(1, 1, 0, Uint8Array.of(0, 128));
    const images = [a, b, a, b, alpha, grey];
    const expected = await contents(await original(images));
    const fallback = vi.spyOn(PDFDocument.prototype, "embedPng");
    const db = storage(images);
    const pages = images.map((png, i) => page(i + 1, png));
    pages[1].printContract = null;
    pages[2].printContract = page(3, b).printContract;
    pages[3].image.width--;
    await db.assemble(pages);
    expect(fallback).toHaveBeenCalledTimes(5);
    expect(await contents(db.uploads[0].bytes)).toEqual(expected);
  });

  it("lets pdf-lib decode a damaged zlib header that the native decoder cannot read", async () => {
    const png = Buffer.from(rgb(49));
    const end = 41 + png.readUInt32BE(33);
    png[41] = 0;
    png.writeUInt32BE(crc32(png.subarray(37, end)), end);
    const expected = await contents(await original([png]));
    const fallback = vi.spyOn(PDFDocument.prototype, "embedPng");
    const db = storage([png]);
    await db.assemble([page(1, png)]);
    expect(fallback).toHaveBeenCalledOnce();
    expect(await contents(db.uploads[0].bytes)).toEqual(expected);
  });

  it("hands an RGB PNG with a transparency chunk to pdf-lib even with a matching fingerprint", async () => {
    const a = rgb(55);
    const chunk = Buffer.from("0000000674524e530037000000c800000000", "hex");
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
    const png = Buffer.concat([a.subarray(0, 33), chunk, a.subarray(33)]);
    const expected = await contents(await original([png]));
    const db = storage([png]);
    await db.assemble([page(1, png)]);
    expect(expected[0].alpha).toBeDefined();
    expect(await contents(db.uploads[0].bytes)).toEqual(expected);
  });

  it("uses the original compressor before uploading a PDF that crossed the bucket limit", async () => {
    const a = rgb(23);
    const expected = await contents(await original([a]));
    const save = vi.spyOn(PDFDocument.prototype, "save").mockResolvedValueOnce(new Uint8Array(50_000_001));
    const db = storage([a]);
    const result = await db.assemble([page(1, a)]);
    expect(save).toHaveBeenCalledTimes(2);
    expect(db.reads).toEqual(["page-1.png"]);
    expect(db.uploads).toHaveLength(1);
    expect(result.pdfSha256).toBe(sha(db.uploads[0].bytes));
    expect(await contents(db.uploads[0].bytes)).toEqual(expected);
  });

  it.each(["missing", "invalid"])("stops after the batch with a %s page without creating a file", async problem => {
    const a = rgb(21), bad = Uint8Array.of(1, 2, 3);
    const db = storage(problem === "missing" ? [a] : [a, bad]);
    const failed = db.assemble([page(1, a), page(2, bad), ...Array.from({ length: 7 }, () => page(1, a))]);
    await expect(failed).rejects.toThrow(problem === "missing" ? /missing image/ : /PNG/);
    expect(db.reads).toEqual(["page-1.png", "page-2.png", ...Array(6).fill("page-1.png")]);
    expect([db.uploads, db.removals]).toEqual([[], []]);
  });

  it("removes only the attempted upload and preserves its error if cleanup fails", async () => {
    const a = rgb(22), db = storage([a], true);
    await expect(db.assemble([page(1, a)])).rejects.toThrow("workbook file upload: bucket full");
    expect(db.uploads).toHaveLength(1);
    expect(db.removals).toEqual([{ prefixes: [db.uploads[0].path] }]);
  });
});
