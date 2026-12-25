import { beforeAll, describe, expect, it } from "vitest";
import {
  applyTransform,
  answerPlacement,
  calibratePhoto,
  cropBox,
  cropInPhoto,
  perspectiveTransform,
  photoPoint,
  type Calibration,
  type Raster,
} from "@/lib/scan-calibration";
import { readV2Region, v2ItemResult } from "@/lib/scan-marking-v2";
import { retakeGuidance } from "@/lib/scan-refusal-copy";
import { diagnoseRetake } from "@/lib/scan-retake-diagnosis";
import { normalizeScanPhoto } from "@/lib/scan-photo-image";
import { cropCut, drawBoxOutline, drawDigit, drawPrintedContent, drawQr, greyRaster, photoJpeg, photographed, rasterSharp, readDigit, shadowed } from "@/lib/scan-synthetic";
import { SCAN_MARKS, type Box, type PagePrintContract, type PhotoContract, type Point } from "@/lib/workbook-print-contract";
import { scanLayoutPixels } from "@/lib/workbook-print-layout";
import { SCAN_LAYOUTS, TIME_FIELD, type AnswerPart } from "@/lib/workbook-v2/contract";
import { W, H, REVISION, contract, LINK, page, fill, stored, square, rotated } from "@/lib/scan-calibration.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  const SIZE = { width: 1500, height: 1900 };
  const layout = { version: 3, side: "front" } as const;
  const { qr, marks } = scanLayoutPixels(layout, { width: W, height: H });
  const { content: c, paper } = SCAN_LAYOUTS[3].front;
  const px = (n: number) => n * W / paper.w;
  const box = { x: px(c.x), y: px(c.y), width: px(c.w), height: px(c.h) };
  const corners = { tl: { x: box.x, y: box.y }, tr: { x: box.x + box.width, y: box.y }, br: { x: box.x + box.width, y: box.y + box.height }, bl: { x: box.x, y: box.y + box.height } };
  const v3: PagePrintContract = {
    ...contract, layout, captures: [],
    coordinates: { ...contract.coordinates, cssPage: { width: paper.w, height: paper.h }, scale: { x: W / paper.w, y: H / paper.h }, content: box },
    marks: { anchor: "outer-corner", order: [...SCAN_MARKS], points: corners },
  };
  const ready: PhotoContract = { status: "available", revision: REVISION, contract: v3 };
  const boxes = Array.from({ length: 12 }, (_, i) => ({
    box: { x: box.x + 20 + (i % 4) * 238, y: 760 + Math.floor(i / 4) * 214, width: 224, height: 200 }, digit: (i * 7 + 3) % 10,
  }));
  const v3Page = (written: boolean, regions = boxes) => {
    const r = page();
    let s = 11;
    const next = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
    const at = (x: number, y: number, w: number, h: number) => ({ x: px(x), y: px(y), width: px(w), height: px(h) });
    const [left, right] = [box.x + 10, box.x + box.width - 10];
    [3, -1, 2, 0].forEach((digit, i) => {
      const cell = at(112 + i * 9.25, 38, 8.5, 12);
      if (digit < 0) fill(r, cell.x + 2, cell.y + cell.height / 2 - 2, cell.width - 4, 4);
      else drawDigit(r, cell, digit, 15);
    });
    for (let x = px(156.25); x < px(360);) { const word = 24 + next() * 60; fill(r, x, px(40), Math.min(word, px(360) - x), px(11)); x += word + 12; }
    const { texts, rule } = TIME_FIELD;
    for (const t of texts) { const b = at(t.rect.x, t.rect.y + 2, t.rect.w, t.rect.h - 4); fill(r, b.x + 1, b.y, Math.max(3, b.width - 2), b.height, 40); }
    const line = at(rule.x, rule.y, rule.w, rule.h);
    fill(r, line.x, line.y, line.width, line.height, 82);
    for (let line = 0; line < 12; line++) {
      for (let x = left + next() * 30; x < right - 40;) {
        const word = 30 + next() * 90;
        fill(r, x, 150 + line * 46 + next() * 2, Math.min(word, right - x), 10 + next() * 6);
        x += word + 18 + next() * 20;
      }
    }
    [16, 12, 12, 12, 0, 12].forEach((w, i) => { if (w) fill(r, px(112) + i * 15, px(731), w, px(8), 60); });
    drawQr(r, qr, LINK);
    for (const a of regions) {
      drawBoxOutline(r, a.box);
      if (written) drawDigit(r, a.box, a.digit);
    }
    return r;
  };
  let printedV3: Raster, writtenV3: Raster;
  beforeAll(() => { printedV3 = v3Page(false); writtenV3 = v3Page(true); });
  const read = (photo: Raster, cal: Calibration) => boxes.map(({ box: b }) => readDigit(cropBox(photo, cal, v3, b), cropCut(b), b));
  const want = boxes.map((a) => a.digit);

  it("has no marks to find, and its code stands where the layout prints it", () => {
    expect(marks).toEqual([]);
    expect(v3.layout).toEqual(layout);
  });

  const phoneSize = { width: 2100, height: 2800 };
  const phoneCorners = [{ x: 483, y: 838 }, { x: 1617, y: 838 }, { x: 2026, y: 2368 }, { x: 74, y: 2368 }];
  const showThrough = (front: Raster): Raster => {
    const back = page();
    drawPrintedContent(back);
    const data = front.data.map((light, i) => {
      const x = i % W, y = Math.floor(i / W);
      return Math.min(light, 238 + back.data[y * W + (W - 1 - x)] * 0.065);
    });
    return { ...front, data };
  };
  const handShadow = (photo: Raster) => shadowed(photo, { x: 450, y: 2500 }, { x: 950, y: 1100 }, 0.28, 44);

  it.each([
    { name: "straight on", size: SIZE, corners: square(SIZE, 60), turns: 0 },
    { name: "a page 600 px wide, off centre", size: SIZE, corners: square(SIZE, 450, { x: 620, y: 880 }), turns: 0 },
    { name: "twice the pixels", size: { width: 2800, height: 2800 }, corners: square({ width: 2800, height: 2800 }, 80), turns: 0 },
    { name: "rotated 8 degrees", size: SIZE, corners: rotated(square(SIZE, 170), 8, { x: 750, y: 950 }), turns: 0 },
    { name: "rotated -20 degrees", size: SIZE, corners: rotated(square(SIZE, 300), -20, { x: 750, y: 950 }), turns: 0 },
    {
      name: "phone perspective 40 degrees from normal",
      size: phoneSize, corners: phoneCorners, turns: 0,
    },
    {
      name: "phone perspective with 90-degree pixel rotation and no EXIF",
      size: { width: phoneSize.height, height: phoneSize.width },
      corners: phoneCorners.map(({ x, y }) => ({ x: phoneSize.height - y, y: x })), turns: 1,
    },
    { name: "phone perspective with a hand shadow", size: phoneSize, corners: phoneCorners, turns: 0, shadow: handShadow },
    { name: "phone perspective with lighter mirrored print", size: phoneSize, corners: phoneCorners, turns: 0, sheet: showThrough },
    {
      name: "phone perspective at 1500 by 2000 pixels", size: { width: 1500, height: 2000 },
      corners: phoneCorners.map(({ x, y }) => ({ x: x * 5 / 7, y: y * 5 / 7 })), turns: 0,
    },
    { name: "tilted away at the top", size: SIZE, corners: [{ x: 300, y: 120 }, { x: 1200, y: 120 }, { x: 1400, y: 1780 }, { x: 100, y: 1780 }], turns: 0 },
    { name: "tilted to the side", size: SIZE, corners: [{ x: 120, y: 90 }, { x: 1300, y: 260 }, { x: 1300, y: 1640 }, { x: 120, y: 1810 }], turns: 0 },
    { name: "rotated and tilted", size: SIZE, corners: [{ x: 300, y: 80 }, { x: 1380, y: 240 }, { x: 1180, y: 1800 }, { x: 60, y: 1560 }], turns: 0 },
    { name: "upside down", size: SIZE, corners: rotated(square(SIZE, 60), 180, { x: 750, y: 950 }), turns: 2 },
  ])("every crop holds its own written answer with no marks: $name", async ({ size, corners: placed, turns, shadow, sheet }) => {
    const pixels = photographed(sheet ? sheet(writtenV3) : writtenV3, size, placed, { shade: 0.3 });
    const photo = await stored(shadow ? shadow(pixels) : pixels);
    const result = calibratePhoto({ photo, printed: printedV3, contract: ready, pageLink: LINK, writing: boxes.map((a) => a.box) });
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration).toMatchObject({ placedBy: "qr", quarterTurns: turns });
    expect(result.details).not.toHaveProperty("retakeCause");
    expect(result.calibration.hiddenMarks ?? []).toEqual([]);
    expect(read(photo, result.calibration)).toEqual(want);
    const t = perspectiveTransform([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }], placed)!;
    const errors = boxes.flatMap(({ box: b }) => [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y }, { x: b.x, y: b.y + b.height }, { x: b.x + b.width, y: b.y + b.height }].map((p) => {
      const truth = applyTransform(t, p), found = photoPoint(result.calibration, { width: W, height: H }, p);
      return Math.hypot(found.x - truth.x, found.y - truth.y);
    }));
    expect(Math.max(...errors)).toBeLessThanOrEqual(4);
  });

  const families = [
    { name: "single arithmetic box", columns: [236], names: ["answer"] },
    { name: "quotient and remainder", columns: [260, 124], names: ["quotient", "remainder"] },
    { name: "fraction with intermediate parts", columns: [112, 130, 290], names: ["blank-1", "blank-2", "answer"] },
    { name: "two bounds", columns: [152, 270], names: ["blank-1", "blank-2"] },
  ];
  const photoPane = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  const boxCorners = ({ x, y, width, height }: Box) => [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];
  const frontOn = square(phoneSize, 270);

  it.each(families)("retains flat reads, marks and crop corners at 20°, 30° and 40°: $name", async ({ columns, names }) => {
    const expected = ["right", "wrong", null, "blank"];
    const questions = expected.map((_, row) => {
      let x = box.x + 80;
      return columns.map((width, i) => {
        const digit = 2 + (row + i * 2) % 6;
        const fraction = names.length === 3 && i === 2;
        const area = { x, y: 710 + row * 204, width, height: 96 };
        x += width + 26;
        const part: AnswerPart = { kind: fraction ? "fraction" : "whole-number", name: names[i], value: fraction ? `${digit} 1/3` : String(digit) };
        return { box: area, part, digit, fraction };
      });
    });
    const regions = questions.flat();
    const print = v3Page(false, regions);
    const marked = { ...print, data: print.data.slice() };
    const slots = (area: Box, count: number) => Array.from({ length: count }, (_, i) => ({
      ...area, x: area.x + area.width * i / count, width: area.width / count,
    }));
    questions.forEach((row, q) => row.forEach(({ box, digit, fraction }, i) => {
      if (q === 3) return;
      if (q === 2 && i === 0) {
        const [a, b] = slots(box, 2);
        drawDigit(marked, a, digit);
        drawDigit(marked, b, (digit + 1) % 10);
        return;
      }
      const value = q === 1 && i === 0 ? (digit + 1) % 10 : digit;
      if (!fraction) {
        drawDigit(marked, box, value);
        return;
      }
      slots(box, 3).forEach((slot, at) => drawDigit(marked, slot, [value, 1, 3][at]));
    }));
    const scan = async (quad: Point[]) => {
      const photo = await stored(photographed(marked, phoneSize, quad, { shade: 0.12 }));
      const writing = regions.map((region) => region.box);
      const result = calibratePhoto({ photo, printed: print, contract: ready, pageLink: LINK, writing });
      if (result.status !== "calibrated") throw new Error(JSON.stringify(result));
      const cal = result.calibration;
      const place = answerPlacement({ photo, printed: print, calibration: cal, layout, writing });
      const released: Point[][] = [];
      const readback = questions.map((question, q) => {
        const readings = question.map(({ box, part, fraction }, i) => {
          const placed = place(box, false);
          expect(placed.issue).toBeUndefined();
          expect(cropInPhoto(cal, v3, placed.box)).toBe(true);
          released.push(boxCorners(placed.box).map((p) => photoPoint(cal, { width: W, height: H }, p)));
          const cropped = cropBox(photo, cal, v3, placed.box);
          const cut = cropCut(placed.box);
          const ambiguous = q === 2 && i === 0;
          const areas = slots(placed.box, ambiguous ? 2 : fraction ? 3 : 1);
          const digits = areas.map((area) => readDigit(cropped, cut, area));
          const complete = digits.every((digit) => digit !== null);
          const text = complete && !ambiguous ? (fraction ? `${digits[0]} ${digits[1]}/${digits[2]}` : String(digits[0])) : digits.every((v) => v === null) ? "" : null;
          const issue = text === null ? "unreadable" : null;
          const state = text === null ? "uncertain" : text === "" ? "blank" : "written";
          return { digits, reading: readV2Region({ kind: "v2-answer", part, id: part.name, box: placed.box, printedReach: placed.box },
            { state, text, issue }, text, issue) };
        });
        return { readings, mark: v2ItemResult(question.map(({ part }) => part), readings.map(({ reading }) => reading)) };
      });
      return { readback, released, seed: result.details.qrSeed };
    };

    const flat = await scan(frontOn);
    expect(flat.readback.map(({ mark }) => mark)).toEqual(expected);
    expect(flat.seed).toBe("print-patches");
    const flatToPage = perspectiveTransform(frontOn, photoPane)!;
    for (const degrees of [20, 30, 40]) {
      const tilt = Math.sin(degrees * Math.PI / 180) / Math.sin(40 * Math.PI / 180);
      const quad = frontOn.map((p, i) => ({ x: p.x + tilt * (phoneCorners[i].x - p.x), y: p.y + tilt * (phoneCorners[i].y - p.y) }));
      const angled = await scan(quad);
      expect(angled.readback, `${degrees} degrees`).toEqual(flat.readback);
      if (degrees === 40) expect(angled.seed).toBe("paper-edges");
      const pageToAngle = perspectiveTransform(photoPane, quad)!;
      const deviations = flat.released.flatMap((box, i) => box.map((p, j) => {
        const expected = applyTransform(pageToAngle, applyTransform(flatToPage, p));
        const actual = angled.released[i][j];
        return Math.hypot(actual.x - expected.x, actual.y - expected.y);
      }));
      expect(Math.max(...deviations), `crop corners at ${degrees} degrees`).toBeLessThanOrEqual(4);
    }
  });

  describe("the paper-edge placement still refuses evidence that does not hold", () => {
    const writing = boxes.map((a) => a.box);
    const at40 = async (sheet: Raster) => calibratePhoto({
      photo: await stored(photographed(sheet, phoneSize, phoneCorners, { shade: 0.3 })), printed: printedV3, contract: ready, pageLink: LINK, writing,
    });
    const copy = (r: Raster): Raster => ({ ...r, data: r.data.slice() });
    const seedOf = (result: ReturnType<typeof calibratePhoto>) => ("details" in result ? result.details.qrSeed : undefined);

    it("a control: the untouched sheet at 40 degrees is placed by its paper edges", async () => {
      const result = await at40(writtenV3);
      if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
      expect(seedOf(result)).toBe("paper-edges");
    });

    it("refuses when the far top-right anchor is covered", async () => {
      const sheet = copy(writtenV3);
      const { rule, texts } = TIME_FIELD;
      const left = px(Math.min(rule.x, ...texts.map((t) => t.rect.x))) - 12;
      fill(sheet, left, 0, W - left, px(rule.y + rule.h) + 16, 248);
      const result = await at40(sheet);
      expect(result.status).not.toBe("calibrated");
      expect(seedOf(result)).toBeUndefined();
    });

    it("refuses another page's code on the same sheet", async () => {
      const sheet = copy(writtenV3);
      drawQr(sheet, qr, "https://unicalearning.com/tutor/p/test-page-token-0002");
      const result = await at40(sheet);
      expect(result.status).not.toBe("calibrated");
      expect(seedOf(result)).toBeUndefined();
    });
  });

  const steepCorners = [{ x: 420, y: 1040 }, { x: 1080, y: 1040 }, { x: 1465, y: 1710 }, { x: 35, y: 1710 }];
  const diagnosisCases = {
    shadow: async () => stored(shadowed(photographed(writtenV3, SIZE, square(SIZE, 95), { background: 45 }),
      { x: 820, y: 1700 }, { x: 910, y: 130 }, 0.75, 24)),
    angle: async () => stored(photographed(writtenV3, SIZE, steepCorners)),
    clipped: async () => stored(photographed(writtenV3, SIZE,
      [{ x: 290, y: -170 }, { x: 1480, y: 75 }, { x: 1235, y: 1690 }, { x: 45, y: 1445 }])),
    dark: async () => {
      const photo = photographed(writtenV3, SIZE, square(SIZE, 95), { background: 48 });
      return stored({ ...photo, data: photo.data.map((v) => 18 + v * 0.018) });
    },
    blur: async () => greyRaster(await rasterSharp(photographed(writtenV3, phoneSize, frontOn)).blur(3.5).jpeg().toBuffer()),
  };
  it.each(Object.entries(diagnosisCases))("diagnoses a refused synthetic %s photo", async (cause, takePhoto) => {
    const result = calibratePhoto({ photo: await takePhoto(), printed: printedV3, contract: ready, pageLink: LINK, writing: boxes.map((a) => a.box) });
    expect(result).toMatchObject({ status: "refused", reason: "retake", details: { retakeCause: cause } });
  });

  it("keeps the generic retake when a steep synthetic photo also has a strong shadow", async () => {
    const pageSize = { width: W, height: H };
    const pixels = photographed(writtenV3, SIZE, steepCorners, { background: 45 });
    const photo = await stored(shadowed(pixels, { x: 620, y: 1030 }, { x: 650, y: 1730 }, 0.75, 24));
    const map = perspectiveTransform(photoPane, steepCorners)!;
    expect(diagnoseRetake({ ...photo, grey: photo.data }, pageSize, { map, corners: steepCorners })).toBe("unknown");
    const result = calibratePhoto({ photo, printed: printedV3, contract: ready, pageLink: LINK, writing: boxes.map((a) => a.box) });
    expect(result).toMatchObject({ status: "refused", reason: "retake", details: { retakeCause: "unknown" } });
    if (result.status !== "refused") throw new Error("Expected a refused photo");
    expect(retakeGuidance(result.details.retakeCause)).toBeUndefined();
  });

  it.each(["dark", "blur"] as const)("keeps the %s diagnosis if the unreadable code fails at intake", async (cause) => {
    const bytes = await photoJpeg(await diagnosisCases[cause]());
    await expect(normalizeScanPhoto(bytes)).rejects.toMatchObject({ message: "qr", cause });
  });

  it("refuses for a retake, never marks, when the page is too small to read its code or confirm its anchors", async () => {
    const photo = await stored(photographed(writtenV3, SIZE, square(SIZE, 500, { x: 620, y: 880 }), { shade: 0.3 }));
    const result = calibratePhoto({ photo, printed: printedV3, contract: ready, pageLink: LINK, writing: boxes.map((a) => a.box) });
    expect(result).toMatchObject({ status: "refused", reason: "retake", details: { retakeCause: "unknown" } });
  });

  it("a control: the printed page with no answers reads no digit, and another page's code is refused", async () => {
    const photo = await stored(photographed(printedV3, SIZE, square(SIZE, 60)));
    const result = calibratePhoto({ photo, printed: printedV3, contract: ready, pageLink: LINK });
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(read(photo, result.calibration).filter((d) => d !== null)).toEqual([]);
    const other = v3Page(true);
    drawQr(other, qr, "https://unicalearning.com/tutor/p/test-page-token-0002");
    const wrong = await stored(photographed(other, SIZE, square(SIZE, 60)));
    expect(calibratePhoto({ photo: wrong, printed: printedV3, contract: ready, pageLink: LINK }).status).not.toBe("calibrated");
  });
});
