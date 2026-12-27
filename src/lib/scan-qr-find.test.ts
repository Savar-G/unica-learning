import { describe, expect, it } from "vitest";
import { summed } from "@/lib/scan-page-grid";
import { findQrBox } from "@/lib/scan-qr-find";
import { readFoundQr, readQr } from "@/lib/scan-qr-outline";
import { blankPage, drawPrintedContent, drawQr, photographed } from "@/lib/scan-synthetic";
import type { Point } from "@/lib/workbook-print-contract";

const W = 1275, H = 1650, LINK = "https://unicalearning.com/tutor/p/test-page-token-0001";
const SIZE = { width: 1500, height: 2000 };
const code = { x: 1020, y: 1440, width: 170, height: 170 };
const page = (codes = [code]) => {
  const r = blankPage(W, H);
  drawPrintedContent(r);
  codes.forEach((box, i) => drawQr(r, box, LINK + i));
  return r;
};
const VIEWS: [string, Point[]][] = [
  ["flat", [{ x: 80, y: 90 }, { x: 1420, y: 90 }, { x: 1420, y: 1900 }, { x: 80, y: 1900 }]],
  ["tilted", [{ x: 214, y: 300 }, { x: 1286, y: 300 }, { x: 1430, y: 1770 }, { x: 70, y: 1770 }]],
  ["turned", [{ x: 260, y: 60 }, { x: 1440, y: 260 }, { x: 1240, y: 1930 }, { x: 60, y: 1730 }]],
  ["upside down", [{ x: 1420, y: 1900 }, { x: 80, y: 1900 }, { x: 80, y: 90 }, { x: 1420, y: 90 }]],
];

describe("finding the page code before reading it", () => {
  it.each(VIEWS)("reads the same code and corners as a full read when the page is %s", (_name, corners) => {
    const photo = photographed(page(), SIZE, corners, { background: 96, shade: 0.2 });
    const whole = readQr(photo)!, found = readFoundQr(photo)!;
    expect(whole.link).toBe(LINK + 0);
    expect({ link: found.link, modules: found.modules }).toEqual({ link: whole.link, modules: whole.modules });
    found.corners.forEach((p, i) => { expect(p.x).toBeCloseTo(whole.corners[i].x, 9); expect(p.y).toBeCloseTo(whole.corners[i].y, 9); });
  });

  it("holds the whole code in a box much smaller than the photo", () => {
    const photo = photographed(page(), SIZE, VIEWS[1][1], { background: 96 });
    const box = findQrBox(photo, summed(photo.data as Uint8Array, photo.width, photo.height))!;
    for (const p of readQr(photo)!.corners) {
      expect(p.x).toBeGreaterThan(box.x); expect(p.x).toBeLessThan(box.x + box.width);
      expect(p.y).toBeGreaterThan(box.y); expect(p.y).toBeLessThan(box.y + box.height);
    }
    expect(box.width * box.height).toBeLessThan(photo.width * photo.height / 10);
  });

  it("answers nothing for a page with no code, or with two", () => {
    expect(findQrBox(page([]))).toBeNull();
    expect(readFoundQr(page([]))).toBeNull();
    expect(findQrBox(page([code, { ...code, x: 100, y: 100 }]))).toBeNull();
  });
});
