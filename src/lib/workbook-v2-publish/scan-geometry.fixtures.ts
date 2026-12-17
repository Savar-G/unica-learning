import { expect } from "vitest";
import { photoPoint, type Raster } from "@/lib/scan-calibration";
import type { ScanCalibrationResult } from "@/lib/scan-crops";
import { blankPage, fillBox, greyRaster, photoJpeg } from "@/lib/scan-synthetic";
import type { BuiltBook } from "@/lib/workbook-v2/build/build-book";

export const views = [
  { name: "reduced", scale: 0.87, left: 58, top: 71, skew: 0, taper: 0 },
  { name: "left corner clipped", scale: 1.01, left: -19, top: 12, skew: 0.021, taper: 0.025 },
  { name: "right corner clipped", scale: 1.01, left: 6, top: 8, skew: -0.017, taper: 0.018 },
  { name: "lower edge clipped", scale: 1.01, left: 4, top: 10, skew: -0.008, taper: -0.006 },
];

/** Independent camera equation and inverse. No scanner geometry participates in making the photo. */
function camera(sheet: Raster, { scale, left, top, skew, taper }: (typeof views)[number]) {
  const photo = blankPage(sheet.width, sheet.height);
  const k = taper / sheet.height;
  for (let py = 0; py < photo.height; py++) {
    const v = py + 0.5 - top;
    const y = v / (scale - v * k);
    if (y < 0 || y >= sheet.height) continue;
    for (let px = 0; px < photo.width; px++) {
      const x = ((px + 0.5 - left) * (1 + k * y) - skew * y) / scale;
      if (x >= 0 && x < sheet.width) photo.data[py * photo.width + px] = sheet.data[Math.floor(y) * sheet.width + Math.floor(x)];
    }
  }
  return { photo, project: (x: number, y: number) => ({
    x: left + (scale * x + skew * y) / (1 + k * y), y: top + scale * y / (1 + k * y),
  }) };
}

/** Draw a distinct five-bit mark in each original answer rectangle, before consulting any published boxes. */
export async function markedFront(book: BuiltBook, view: (typeof views)[number], writeWorking = false, at = 0) {
  const { model, image } = book.pages[at];
  const sheet = await greyRaster(image);
  const marks = model.regions.filter(r => r.role === "answer").map(({ item, part, rect }) => {
    const question = book.items.find(q => q.id === item);
    if (!question) throw Error("The rendered answer needs its original question");
    const x = (rect.x + rect.w / 2) * sheet.width / model.size.w;
    const y = (rect.y + rect.h / 2) * sheet.height / model.size.h;
    const pitch = rect.w * sheet.width / model.size.w / 6;
    const bits = Array.from({ length: 5 }, (_, i) => x + (i - 2) * pitch);
    for (const [i, cx] of bits.entries()) {
      if (question.number & (1 << i)) fillBox(sheet, cx - 5, y - 6, 10, 12);
    }
    // A crop can keep the number at its centre while losing handwriting near an edge.
    const dx = 0.375 * rect.w * sheet.width / model.size.w;
    const dy = 0.375 * rect.h * sheet.height / model.size.h;
    const corners = [x - dx, x + dx].flatMap(cx => [y - dy, y + dy].map(cy => ({ cx, cy })));
    for (const { cx, cy } of corners) fillBox(sheet, cx - 5, cy - 5, 10, 10);
    return { number: question.number, itemId: "v2:" + item, part, x, y, bits, corners };
  });
  // A question with two boxes has a mark in each, and one crop holds them both.
  const numbers = [...new Set(marks.map(m => m.number))];
  expect(numbers).toEqual(book.items.filter(item => item.id.startsWith(model.id + "/")).map(item => item.number));
  const workStrokes = writeWorking ? model.regions.filter(r => r.role === "work").map(({ rect }) => ({
    x: (rect.x + rect.w * 0.9) * sheet.width / model.size.w,
    y: (rect.y + 5) * sheet.height / model.size.h,
  })) : [];
  for (const { x, y } of workStrokes) fillBox(sheet, x - 8, y - 2, 16, 4);
  const { photo, project } = camera(sheet, view);
  async function verify(saved: ScanCalibrationResult, read: (n: number) => Uint8Array | undefined) {
    const calibration = saved.calibration;
    if (!calibration) throw Error("Missing calibration");
    expect(saved.crops).toHaveLength(numbers.length);
    for (const mark of marks) {
      const { number, itemId, part, x, y, bits } = mark;
      const crop = saved.crops?.find(c => c.number === number);
      const cut = crop?.displayBox;
      const bytes = read(number);
      if (!cut || !bytes) throw Error("Missing saved crop " + number);
      expect(crop).toMatchObject({ itemId });
      expect(crop?.regionIds ?? [crop?.regionId]).toContain(part);
      for (const stroke of workStrokes) {
        expect(stroke.x + 8 <= cut.x || stroke.x - 8 >= cut.x + cut.width ||
          stroke.y + 2 <= cut.y || stroke.y - 2 >= cut.y + cut.height, "working ink outside answer crop").toBe(true);
      }
      const expected = project(x, y);
      const actual = photoPoint(calibration, sheet, { x, y });
      expect(Math.hypot(expected.x - actual.x, expected.y - actual.y), "photo error at question " + number).toBeLessThan(4);
      const raster = await greyRaster(bytes);
      const hasInk = (cx: number, cy: number) => {
        const row = Math.floor((cy - cut.y) * raster.height / cut.height);
        const col = Math.floor((cx - cut.x) * raster.width / cut.width);
        if (col < 0 || col >= raster.width || row < 0 || row >= raster.height) throw Error("Mark outside crop " + number);
        return raster.data[row * raster.width + col] < 120;
      };
      for (const { cx, cy } of mark.corners) {
        expect(hasInk(cx, cy), "missing corner mark on question " + number).toBe(true);
      }
      const observed = bits.reduce((value, cx, i) => value + (hasInk(cx, y) ? 1 << i : 0), 0);
      expect(observed, "stored pixels of question " + number).toBe(number);
    }
  }
  return { bytes: await photoJpeg(photo), verify };
}
