import { describe, it, expect } from "vitest";
import sharp from "sharp";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { outlinePhotoCodes } from "./scan-qr-outline";
import { applyTransform, perspectiveTransform } from "./scan-raster";
import { scanLayoutPixels } from "./workbook-print-layout";
import { blankPage, drawPrintedContent, drawQr, photographed, rasterSharp, uprightCorners } from "./scan-synthetic";
import { buildPrintContract } from "./workbook-print-contract";
import { normalizeScanPhoto, readScanBody, scanGreyRaster } from "./scan-photo-image";

const token = "syntheticScanPage454Token";
async function page(url = `https://unicalearning.com/tutor/p/${token}`) {
  return QRCode.toBuffer(url, { width: 600, margin: 4 });
}

describe("scan photo normalization", () => {
  it("reads the actual QR, strips EXIF and rotates pixels to their display orientation", async () => {
    const original = await sharp(await page()).rotate(90).withMetadata({ orientation: 8 }).jpeg().toBuffer();
    const result = await normalizeScanPhoto(original);
    expect(result.token).toBe(token);
    const metadata = await sharp(result.bytes).metadata();
    expect(metadata.format).toBe("jpeg");
    expect(metadata.exif).toBeUndefined();
    expect(metadata.orientation).toBeUndefined();
    expect(metadata.icc).toBeUndefined();
    expect(result.width).toBe(600);
  });
  it("refuses arbitrary bytes, excessive input and actual decoded pixel counts before persistence", async () => {
    await expect(normalizeScanPhoto(new Uint8Array([1, 2, 3]))).rejects.toThrow();
    const image = await page();
    await expect(normalizeScanPhoto(image, { inputBytes: image.length - 1, pixels: 48_000_000, outputBytes: 200000 })).rejects.toThrow("size");
    await expect(normalizeScanPhoto(image, { inputBytes: 200000, pixels: 359999, outputBytes: 200000 })).rejects.toThrow();
    await expect(normalizeScanPhoto(image, { inputBytes: 200000, pixels: 360000, outputBytes: 1 })).rejects.toThrow("size");
  });
  it("asks for a retake for absent QR, another host and forged page paths", async () => {
    const blank = await sharp({ create: { width: 300, height: 300, channels: 3, background: "white" } }).png().toBuffer();
    await expect(normalizeScanPhoto(blank)).rejects.toThrow("qr");
    const offered = await normalizeScanPhoto(blank, undefined, undefined, true);
    expect(offered.token).toBe("");
    expect(await sharp(offered.bytes).metadata()).toMatchObject({ format: "jpeg", width: 300, height: 300 });
    for (const url of [`https://other.example/tutor/p/${token}`, `https://unicalearning.com/tutor/p/${token}?other=1`, "https://unicalearning.com/account"]) {
      await expect(normalizeScanPhoto(await page(url))).rejects.toThrow("qr");
    }
  });
  it("reads a small code that the whole photo's read misses, in a zoomed crop, and still refuses another host's (#912)", async () => {
    // A soft photo of a sheet with a small code low on the left, as a phone takes it.
    const photo = async (url: string) => {
      const sheet = blankPage(1275, 1650);
      drawPrintedContent(sheet);
      drawQr(sheet, { x: 90, y: 1513, width: 87, height: 87 }, url);
      const raster = photographed(sheet, { width: 1500, height: 1900 }, uprightCorners({ width: 1500, height: 1900 }, { width: 1275, height: 1650 }, 60), { shade: 0.2 });
      return rasterSharp(raster).blur(1).jpeg({ quality: 82 }).toBuffer();
    };
    const bytes = await photo(`https://unicalearning.com/tutor/p/${token}`);
    const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(jsQR(new Uint8ClampedArray(data), info.width, info.height, { inversionAttempts: "attemptBoth" })).toBeNull();
    expect((await normalizeScanPhoto(bytes)).token).toBe(token);
    await expect(normalizeScanPhoto(await photo(`https://other.example/tutor/p/${token}`))).rejects.toThrow("qr");
  });
  it("reads the original QR in a rectified markless footer with a softened, shadowed finder", async () => {
    const size = { width: 1200, height: 1600 };
    const paper = { width: 1275, height: 1650 };
    const corners = [{ x: 326, y: 520 }, { x: 909, y: 564 }, { x: 1126, y: 1382 }, { x: 40, y: 1334 }];
    const { qr } = scanLayoutPixels({ version: 3, side: "front" }, paper);
    const map = perspectiveTransform([{ x: 0, y: 0 }, { x: paper.width, y: 0 }, { x: paper.width, y: paper.height }, { x: 0, y: paper.height }], corners)!;
    const finder = applyTransform(map, { x: qr.x + 0.19 * qr.width, y: qr.y + 0.81 * qr.height });
    const capture = async (link: string) => {
      const sheet = blankPage(paper.width, paper.height);
      drawPrintedContent(sheet);
      drawQr(sheet, qr, link);
      const photo = photographed(sheet, size, corners, { shade: 0.12 });
      const pixels = await rasterSharp(photo).blur(1.1).greyscale().raw().toBuffer();
      const softened = await rasterSharp(photo).blur(1.5).greyscale().raw().toBuffer();
      for (let y = Math.floor(finder.y) - 15; y <= finder.y + 15; y++) {
        for (let x = Math.floor(finder.x) - 15; x <= finder.x + 15; x++) {
          const radius = Math.hypot(x - finder.x, y - finder.y);
          if (radius > 15) continue;
          const strength = Math.min(1, (15 - radius) / 5), i = y * size.width + x;
          pixels[i] = Math.round(pixels[i] * (1 - strength) + softened[i] * 0.8 * strength);
        }
      }
      return sharp(pixels, { raw: { ...size, channels: 1 } }).jpeg({ quality: 88 }).toBuffer();
    };
    const link = `https://unicalearning.com/tutor/p/${token}`;
    const bytes = await capture(link);
    const whole = await sharp(bytes).ensureAlpha().raw().toBuffer();
    expect(jsQR(new Uint8ClampedArray(whole), size.width, size.height, { inversionAttempts: "attemptBoth" })).toBeNull();
    const rgb = await sharp(bytes).removeAlpha().raw().toBuffer();
    expect(outlinePhotoCodes({ ...size, channels: 3, data: rgb }).next().value?.link).toBe(link);
    expect((await normalizeScanPhoto(bytes)).token).toBe(token);
    await expect(normalizeScanPhoto(await capture(`https://unicalearning.com:8443/tutor/p/${token}`))).rejects.toThrow("qr");
  }, 25_000);

  it("keeps looking when the first code it reads is not a page link, and finds the page's own small code low on the left", async () => {
    // A real photo (2026-11-14) gave a whole-photo read that was no page link; the search stopped there and refused the
    // photo, though its own code read at once in a crop. Disproved if this photo is refused for its code.
    const sheet = blankPage(1275, 1650);
    drawPrintedContent(sheet);
    drawQr(sheet, { x: 90, y: 1513, width: 87, height: 87 }, `https://unicalearning.com/tutor/p/${token}`);
    drawQr(sheet, { x: 340, y: 80, width: 600, height: 600 }, "https://example.com/not-a-page");
    const raster = photographed(sheet, { width: 1500, height: 1900 }, uprightCorners({ width: 1500, height: 1900 }, { width: 1275, height: 1650 }, 60), { shade: 0.2 });
    const bytes = await rasterSharp(raster).blur(1).jpeg({ quality: 82 }).toBuffer();
    const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(jsQR(new Uint8ClampedArray(data), info.width, info.height, { inversionAttempts: "attemptBoth" })?.data).toBe("https://example.com/not-a-page");
    expect((await normalizeScanPhoto(bytes)).token).toBe(token);
  });
  it("splits an open book's two pages into two page photos, each with only its own code, and leaves one page alone (#915)", async () => {
    // A sheet whose code sits where the template prints it: a 0.0572-wide symbol centred 0.114 from the left edge.
    const sheet = (name: string) => {
      const page = blankPage(1275, 1650);
      drawPrintedContent(page);
      const symbol = 73, size = QRCode.create(`https://unicalearning.com/tutor/p/${name}`, { errorCorrectionLevel: "M" }).modules.size, box = (symbol * (size + 8)) / size;
      drawQr(page, { x: 145 - box / 2, y: 1505 - box / 2, width: box, height: box }, `https://unicalearning.com/tutor/p/${name}`);
      return page;
    };
    const place = (x: number) => [{ x, y: 80 }, { x: x + 1180, y: 80 }, { x: x + 1180, y: 80 + 1527 }, { x, y: 80 + 1527 }];
    const photo = photographed(sheet("spreadLeftPage0001"), { width: 2600, height: 1700 }, place(90), { background: 200 });
    photographed(sheet("spreadRightPage002"), { width: 2600, height: 1700 }, place(1310), { onto: photo });
    const spread = await normalizeScanPhoto(await rasterSharp(photo).jpeg({ quality: 90 }).toBuffer());
    expect(spread.spread?.map((p) => p.token)).toEqual(["spreadLeftPage0001", "spreadRightPage002"]);
    // Each page photo shows one code: read again, it is that page and no spread.
    for (const [i, page] of spread.spread!.entries()) {
      const again = await normalizeScanPhoto(page.bytes);
      expect(again.token).toBe(["spreadLeftPage0001", "spreadRightPage002"][i]);
      expect(again.spread).toBeNull();
    }
    // One page alone, and a sheet lying a little off another (not a page width away), are not spreads.
    const single = photographed(sheet("spreadLeftPage0001"), { width: 1400, height: 1700 }, place(110), { background: 200 });
    expect((await normalizeScanPhoto(await rasterSharp(single).jpeg({ quality: 90 }).toBuffer())).spread).toBeNull();
    const stacked = photographed(sheet("spreadRightPage002"), { width: 2000, height: 1700 }, place(90), { background: 200 });
    photographed(sheet("spreadLeftPage0001"), { width: 2000, height: 1700 }, place(600), { onto: stacked });
    expect((await normalizeScanPhoto(await rasterSharp(stacked).jpeg({ quality: 90 }).toBuffer())).spread).toBeNull();
    // With narrow clipping at the two binding edges, the measured inset marks remain in view.
    const narrow = { width: 2290, height: 1700 };
    const inset = photographed(sheet("spreadLeftPage0001"), narrow, place(-55), { background: 200 });
    photographed(sheet("spreadRightPage002"), narrow, place(1165), { onto: inset });
    const clipped = await rasterSharp(inset).jpeg({ quality: 90 }).toBuffer();
    expect((await normalizeScanPhoto(clipped)).spread?.map((p) => p.token)).toEqual(["spreadLeftPage0001", "spreadRightPage002"]);
    const fartherIn = await sharp(clipped).extract({ left: 25, top: 0, width: narrow.width - 50, height: narrow.height }).jpeg({ quality: 90 }).toBuffer();
    expect((await normalizeScanPhoto(fartherIn)).spread).toBeNull();
    const requested: string[] = [];
    const byContract = await normalizeScanPhoto(fartherIn, undefined, async (name) => {
      requested.push(name);
      const left = name === "spreadLeftPage0001" ? 48 : 22, right = name === "spreadLeftPage0001" ? 22 : 48;
      return buildPrintContract({
        workbookId: "test", page: { number: left === 48 ? 3 : 4, dayLabel: "Day 1", type: "warm-up", qrToken: name, questions: [] },
        css: { width: 816, height: 1056 }, image: { width: 1275, height: 1650, sha256: "test" },
        marks: [
          { name: "scan-tl", x: left, y: 22 },
          { name: "scan-bl", x: left, y: 1016 },
          { name: "scan-tr", x: 816 - right - 18, y: 22 },
          { name: "scan-br", x: 816 - right - 18, y: 1016 },
        ].map((p) => ({ ...p, width: 18, height: 18, visible: true })),
      }).contract;
    });
    expect(requested.sort()).toEqual(["spreadLeftPage0001", "spreadRightPage002"]);
    expect(byContract.spread?.map((p) => p.token)).toEqual(["spreadLeftPage0001", "spreadRightPage002"]);
  });
  it("takes a sliver of the next page as a photo of one page, and keeps an unsafe spread unsplit (#965 review)", async () => {
    const sheet = (name: string) => {
      const page = blankPage(1275, 1650);
      drawPrintedContent(page);
      const symbol = 73, size = QRCode.create(`https://unicalearning.com/tutor/p/${name}`, { errorCorrectionLevel: "M" }).modules.size, box = (symbol * (size + 8)) / size;
      drawQr(page, { x: 145 - box / 2, y: 1505 - box / 2, width: box, height: box }, `https://unicalearning.com/tutor/p/${name}`);
      return page;
    };
    const place = (x: number) => [{ x, y: 80 }, { x: x + 1180, y: 80 }, { x: x + 1180, y: 80 + 1527 }, { x, y: 80 + 1527 }];
    // The left page whole and a quarter of the right page, its code in view: one photo, of the left page.
    const sliver = photographed(sheet("spreadLeftPage0001"), { width: 1610, height: 1700 }, place(90), { background: 200 });
    photographed(sheet("spreadRightPage002"), { width: 1610, height: 1700 }, place(1310), { onto: sliver });
    const one = await normalizeScanPhoto(await rasterSharp(sliver).jpeg({ quality: 90 }).toBuffer());
    expect(one.spread).toBeNull();
    expect(one.token).toBe("spreadLeftPage0001");
    // The right page turned 8 degrees about its foot at the spine: its top reaches over the cut, so the first readable page is kept without splitting.
    const turn = (corners: { x: number; y: number }[], about: { x: number; y: number }, degrees: number) => {
      const a = (degrees * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      return corners.map((p) => ({ x: about.x + (p.x - about.x) * c - (p.y - about.y) * s, y: about.y + (p.x - about.x) * s + (p.y - about.y) * c }));
    };
    const turned = photographed(sheet("spreadLeftPage0001"), { width: 2600, height: 1700 }, place(90), { background: 200 });
    photographed(sheet("spreadRightPage002"), { width: 2600, height: 1700 }, turn(place(1310), { x: 1310, y: 1607 }, -8), { onto: turned });
    await expect(normalizeScanPhoto(await rasterSharp(turned).jpeg({ quality: 90 }).toBuffer())).resolves.toMatchObject({ spread: null, token: "spreadLeftPage0001", alternateToken: "spreadRightPage002" });
  });
  it("bounds streamed bytes without trusting content length", async () => {
    const request = () => new Request("https://test.invalid", { method: "PUT", body: new Uint8Array(20), headers: { "Content-Length": "1" } });
    await expect(readScanBody(request(), 19)).rejects.toThrow("size");
    expect((await readScanBody(request(), 20)).length).toBe(20);
  });
});

it("decodes a straightened page to one grey channel for drawn-line checks, and refuses bytes that are not an image", async () => {
  const page = blankPage(40, 30);
  page.data[5 * 40 + 7] = 20;
  const raster = await scanGreyRaster(await rasterSharp(page).png().toBuffer());
  expect(raster && { width: raster.width, height: raster.height, channels: raster.channels, ink: raster.data[5 * 40 + 7], paper: raster.data[0] })
    .toEqual({ width: 40, height: 30, channels: 1, ink: 20, paper: 248 });
  expect(await scanGreyRaster(new Uint8Array([1, 2, 3]))).toBeNull();
});
