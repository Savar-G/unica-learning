import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { deflate, inflateSync } from "node:zlib";
import { degrees, drawImage, PDFDocument, type PDFRef, PDFStream } from "pdf-lib";
import sharp from "sharp";
import type { RenderedPage } from "@/lib/workbook-content";
import { IMAGE_SCALE, PRINT_PAGE } from "@/lib/workbook-render";

const WIDTH = PRINT_PAGE.width * IMAGE_SCALE;
const HEIGHT = PRINT_PAGE.height * IMAGE_SCALE;
const RGB = { Type: "XObject", Subtype: "Image", BitsPerComponent: 8, Width: WIDTH, Height: HEIGHT, ColorSpace: "DeviceRGB" };
const LETTER = { x: 0, y: 0, width: 612, height: 792 };
const MAX_UPLOAD_BYTES = 50_000_000;
const MAX_COMPRESSIONS = 4;
const MAX_DOWNLOADS = 8;
const compress = promisify(deflate);
const PNG_SIGNATURE_AND_IHDR = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const NONINTERLACED_RGB8 = Buffer.from([8, 2, 0, 0, 0]);
const PNG_END = Buffer.from("0000000049454e44ae426082", "hex");

function plainRgbPng(png: Buffer) {
  if (png.length < 57 || !png.subarray(0, 16).equals(PNG_SIGNATURE_AND_IHDR)) return false;
  if (png.readUInt32BE(16) !== WIDTH || png.readUInt32BE(20) !== HEIGHT) return false;
  if (!png.subarray(24, 29).equals(NONINTERLACED_RGB8)) return false;
  let at = 33;
  while (at + 12 <= png.length && png.toString("latin1", at + 4, at + 8) === "IDAT") at += 12 + png.readUInt32BE(at);
  return at > 33 && png.subarray(at).equals(PNG_END);
}

async function pagePixels(page: RenderedPage, png: Buffer) {
  const hash = page.printContract?.fingerprints?.image;
  if (!hash || page.image.width !== WIDTH || page.image.height !== HEIGHT || !plainRgbPng(png)) return null;
  if (createHash("sha256").update(png).digest("hex") !== hash) return null;
  try {
    const pixels = await sharp(png, { limitInputPixels: WIDTH * HEIGHT }).raw().toBuffer();
    return pixels.length === WIDTH * HEIGHT * 3 ? pixels : null;
  } catch {
    return null;
  }
}

async function embedRgb(pdf: PDFDocument, ref: PDFRef, pixels: Buffer) {
  const packed = await compress(pixels).catch(() => null);
  pdf.context.assign(ref, packed
    ? pdf.context.stream(packed, { ...RGB, Filter: "FlateDecode" })
    : pdf.context.flateStream(pixels, RGB));
}

async function saveWithinUploadLimit(pdf: PDFDocument, nativeImages: PDFRef[]) {
  const bytes = await pdf.save();
  if (bytes.length <= MAX_UPLOAD_BYTES || !nativeImages.length) return bytes;
  for (const ref of nativeImages) {
    const stream = pdf.context.lookup(ref, PDFStream);
    pdf.context.assign(ref, pdf.context.flateStream(inflateSync(stream.getContents()), RGB));
  }
  return pdf.save();
}

type Download = (path: string) => Promise<Blob>;

async function* pageImages(pages: RenderedPage[], download: Download) {
  for (let i = 0; i < pages.length; i += MAX_DOWNLOADS) {
    const batch = pages.slice(i, i + MAX_DOWNLOADS);
    const results = await Promise.allSettled(batch.map(page => download(page.image.path)));
    for (const [index, result] of results.entries()) {
      if (result.status === "rejected") throw result.reason;
      yield { page: batch[index], bytes: await result.value.arrayBuffer() };
    }
  }
}

export async function workbookEditPdf(pages: RenderedPage[], download: Download) {
  const pdf = await PDFDocument.create();
  const nativeImages: PDFRef[] = [];
  const pending: Promise<void>[] = [];
  try {
    for await (const { page, bytes } of pageImages(pages, download)) {
      const pixels = await pagePixels(page, Buffer.from(bytes));
      if (!pixels) {
        const image = await pdf.embedPng(bytes);
        pdf.addPage([LETTER.width, LETTER.height]).drawImage(image, LETTER);
        await image.embed();
        continue;
      }
      const ref = pdf.context.nextRef();
      nativeImages.push(ref);
      pending.push(embedRgb(pdf, ref, pixels));
      const sheet = pdf.addPage([LETTER.width, LETTER.height]);
      const name = sheet.node.newXObject("Image", ref);
      sheet.pushOperators(...drawImage(name, { ...LETTER, rotate: degrees(0), xSkew: degrees(0), ySkew: degrees(0) }));
      if (pending.length === MAX_COMPRESSIONS) await pending.shift();
    }
  } finally {
    await Promise.all(pending);
  }
  return saveWithinUploadLimit(pdf, nativeImages);
}
