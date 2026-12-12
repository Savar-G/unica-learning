import jsQR from "jsqr";
import { beforeAll, describe, expect, it } from "vitest";
import type { QuestionPackage } from "@/lib/question-package";
import { FIXTURES } from "@/lib/maya-gate/fixtures";
import {
  CALIBRATION_VERSION,
  applyTransform,
  answerPlacement,
  calibratePhoto,
  calibrationForPhoto,
  cropBox,
  cropInPhoto,
  cropPlan,
  perspectiveTransform,
  photoPoint,
  straightenedPage,
  warpBox,
  type Calibration,
  type CropQuestion,
  type Raster,
  type Transform,
} from "@/lib/scan-calibration";
import { readV2Region, v2ItemResult } from "@/lib/scan-marking-v2";
import { retakeGuidance } from "@/lib/scan-refusal-copy";
import { diagnoseRetake } from "@/lib/scan-retake-diagnosis";
import { normalizeScanPhoto } from "@/lib/scan-photo-image";
import { blankPage, cropCut, curled, cutOut, drawBoxOutline, drawDigit, drawMark, drawPrintedContent, drawQr, drawTextContent, fillBox, greyRaster, photoJpeg, photographed, rasterSharp, readDigit, rotatedCorners, shadowed, uprightCorners } from "@/lib/scan-synthetic";
import { SCAN_MARKS, printContractForPhoto, type Box, type PagePrintContract, type PhotoContract, type Point } from "@/lib/workbook-print-contract";
import { scanLayoutPixels } from "@/lib/workbook-print-layout";
import { SCAN_LAYOUTS, TIME_FIELD, type AnswerPart } from "@/lib/workbook-v2/contract";

// Scan calibration through its public functions, on synthetic pages. Each answer is a seven-segment digit "written" in
// its box (scan-synthetic.ts), and each crop must read back as its own digit. Adjacent boxes hold other digits, so a map that is off reads
// the neighbour's digit or nothing. Synthetic ink proves the geometry; it says nothing about reading real handwriting.

const W = 1275, H = 1650;
const REVISION = "a".repeat(28);
const POINTS: Record<(typeof SCAN_MARKS)[number], Point> = {
  tl: { x: 34.375, y: 34.375 }, tr: { x: 1240.625, y: 34.375 }, br: { x: 1240.625, y: 1615.625 }, bl: { x: 34.375, y: 1615.625 },
};
const contract: PagePrintContract = {
  version: 1, workbookId: "w", page: 3, label: "D1-P1", day: 1, pageOfDay: 1,
  coordinates: { units: "image-px", origin: "top-left", x: "right", y: "down", orientation: "portrait", image: { width: W, height: H }, cssPage: { width: 816, height: 1056 }, scale: { x: W / 816, y: H / 1056 } },
  marks: { anchor: "outer-corner", order: [...SCAN_MARKS], points: POINTS },
  fingerprints: { content: "c", image: "f".repeat(64) },
};
const available: PhotoContract = { status: "available", revision: REVISION, contract };

const LINK = "https://unicalearning.com/tutor/p/test-page-token-0001";
const page = () => blankPage(W, H);
const fill = fillBox;
const mark = (r: Raster, m: (typeof SCAN_MARKS)[number]) => drawMark(r, m, POINTS[m]);

/** Where these pages print their QR code. */
const QR_BOX: Box = { x: 1020, y: 1440, width: 170, height: 170 };

const ANSWERS: { box: Box; digit: number }[] = Array.from({ length: 12 }, (_, i) => ({
  // Twelve boxes in tight rows: a neighbour is 14 pixels away.
  box: { x: 120 + (i % 4) * 268, y: 760 + Math.floor(i / 4) * 214, width: 254, height: 200 }, digit: (i * 7 + 3) % 10,
}));

function printedPage(): Raster {
  const r = page();
  for (const m of SCAN_MARKS) mark(r, m);
  drawPrintedContent(r);
  drawQr(r, QR_BOX, LINK);
  for (const a of ANSWERS) drawBoxOutline(r, a.box);
  return r;
}

function writtenPage(): Raster {
  const r = printedPage();
  for (const a of ANSWERS) drawDigit(r, a.box, a.digit);
  return r;
}

const stored = async (r: Raster) => greyRaster(await photoJpeg(r));

function digitsRead(photo: Raster, c: Calibration): (number | null)[] {
  return ANSWERS.map(({ box }) => readDigit(cropBox(photo, c, contract, box), cropCut(box), box));
}

const wanted = ANSWERS.map((a) => a.digit);

let printed: Raster, written: Raster;
beforeAll(() => { printed = printedPage(); written = writtenPage(); });

const square = (size: { width: number; height: number }, margin: number, centre?: Point) => uprightCorners(size, { width: W, height: H }, margin, centre);
const rotated = rotatedCorners;

describe("calibratePhoto and its crops", () => {
  const SIZE = { width: 1500, height: 1900 };
  const CASES: { name: string; size: { width: number; height: number }; corners: Point[]; turns: number }[] = [
    { name: "straight on", size: SIZE, corners: square(SIZE, 60), turns: 0 },
    { name: "half the size, off centre", size: SIZE, corners: square(SIZE, 500, { x: 620, y: 880 }), turns: 0 },
    { name: "twice the pixels", size: { width: 2800, height: 2800 }, corners: square({ width: 2800, height: 2800 }, 80), turns: 0 },
    { name: "a low-resolution photo", size: { width: 900, height: 1150 }, corners: square({ width: 900, height: 1150 }, 40), turns: 0 },
    { name: "rotated 8 degrees", size: SIZE, corners: rotated(square(SIZE, 170), 8, { x: 750, y: 950 }), turns: 0 },
    { name: "rotated -20 degrees", size: SIZE, corners: rotated(square(SIZE, 300), -20, { x: 750, y: 950 }), turns: 0 },
    { name: "tilted away at the top", size: SIZE, corners: [{ x: 300, y: 120 }, { x: 1200, y: 120 }, { x: 1400, y: 1780 }, { x: 100, y: 1780 }], turns: 0 },
    { name: "tilted to the side", size: SIZE, corners: [{ x: 120, y: 90 }, { x: 1300, y: 260 }, { x: 1300, y: 1640 }, { x: 120, y: 1810 }], turns: 0 },
    { name: "rotated and tilted", size: SIZE, corners: [{ x: 300, y: 80 }, { x: 1380, y: 240 }, { x: 1180, y: 1800 }, { x: 60, y: 1560 }], turns: 0 },
    { name: "upside down", size: SIZE, corners: rotated(square(SIZE, 60), 180, { x: 750, y: 950 }), turns: 2 },
    { name: "a quarter turn clockwise", size: { width: 1900, height: 1500 }, corners: rotated(square(SIZE, 60), 90, { x: 750, y: 950 }).map((p) => ({ x: p.x + 200, y: p.y - 200 })), turns: 1 },
    { name: "a quarter turn the other way", size: { width: 1900, height: 1500 }, corners: rotated(square(SIZE, 60), -90, { x: 750, y: 950 }).map((p) => ({ x: p.x + 200, y: p.y - 200 })), turns: 3 },
  ];

  it.each(CASES)("every crop holds its own written answer: $name", async ({ size, corners, turns }) => {
    // Disproved if a crop reads another box's digit or none, for any scale, rotation or perspective here.
    const photo = await stored(photographed(written, size, corners, { shade: 0.3 }));
    const result = calibratePhoto({ photo, printed, contract: available, pageLink: LINK });
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration.quarterTurns).toBe(turns);
    expect(digitsRead(photo, result.calibration)).toEqual(wanted);
    // The found marks are the page's marks, within a few pixels of where the page was placed.
    const t = perspectiveTransform([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }], corners)!;
    for (const m of SCAN_MARKS) {
      const truth = applyTransform(t, POINTS[m]);
      const found = result.calibration.marks[m];
      expect(Math.hypot(found.x - truth.x, found.y - truth.y), m).toBeLessThan(6);
    }
  }, 40_000);

  it("a control: a map shifted by half a box reads the wrong digits, so this check can fail", async () => {
    // Disproved (and the test above worthless) if a wrong map still reads every digit.
    const photo = await stored(photographed(written, SIZE, square(SIZE, 60)));
    const result = calibratePhoto({ photo, printed, contract: available, pageLink: LINK });
    if (result.status !== "calibrated") throw new Error("refused");
    const c = result.calibration;
    const scale = Math.hypot(c.transform[0], c.transform[3]);
    const moved: Transform = [...c.transform];
    moved[2] += 134 * scale; // About half of a box and its gap, along the row.
    const shifted = digitsRead(photo, { ...c, transform: moved });
    expect(shifted.filter((d, i) => d === wanted[i]).length).toBeLessThan(wanted.length / 2);
  }, 20_000);

  it("a control: the printed page with no answers reads no digit in any crop", async () => {
    const photo = await stored(photographed(printed, SIZE, square(SIZE, 60)));
    const result = calibratePhoto({ photo, printed, contract: available, pageLink: LINK });
    if (result.status !== "calibrated") throw new Error("refused");
    expect(digitsRead(photo, result.calibration).filter((d) => d !== null)).toEqual([]);
  }, 20_000);

  it("the straightened page puts the marks where the contract printed them, whatever the photo's angle", async () => {
    // Disproved if the preview's corners are not ink at the contract's points.
    const corners = [{ x: 300, y: 80 }, { x: 1380, y: 240 }, { x: 1180, y: 1800 }, { x: 60, y: 1560 }];
    const photo = await stored(photographed(written, SIZE, corners));
    const result = calibratePhoto({ photo, printed, contract: available, pageLink: LINK });
    if (result.status !== "calibrated") throw new Error("refused");
    const straight = straightenedPage(photo, result.calibration, contract);
    expect([straight.width, straight.height]).toEqual([W, H]);
    for (const m of SCAN_MARKS) {
      const p = POINTS[m];
      const inward = { x: m === "tl" || m === "bl" ? 1 : -1, y: m === "tl" || m === "tr" ? 1 : -1 };
      const at = (dx: number, dy: number) => straight.data[Math.round(p.y + inward.y * dy) * W + Math.round(p.x + inward.x * dx)];
      expect(at(14, 2), `${m} arm`).toBeLessThan(110);
      expect(at(14, -8), `${m} outside`).toBeGreaterThan(180);
    }
  }, 20_000);
});

describe("refusals", () => {
  const SIZE = { width: 1500, height: 1900 };
  const covered = (m: (typeof SCAN_MARKS)[number]) => {
    const r = writtenPage();
    const p = POINTS[m];
    const x = m === "tl" || m === "bl" ? p.x - 4 : p.x - 34, y = m === "tl" || m === "tr" ? p.y - 4 : p.y - 34;
    fill(r, x, y, 38, 38, 248);
    return r;
  };

  it("places a photo with all four marks hidden using the code and print", async () => {
    // No marks pin the page. The code and matching print still place it.
    const r = covered("tl");
    for (const m of ["tr", "bl", "br"] as const) {
      const p = POINTS[m];
      fill(r, m === "bl" ? p.x - 4 : p.x - 34, m === "tr" ? p.y - 4 : p.y - 34, 38, 38, 248);
    }
    const photo = await stored(photographed(r, SIZE, square(SIZE, 60)));
    expect(calibratePhoto({ photo, printed, contract: available, pageLink: LINK })).toMatchObject({ status: "calibrated", calibration: { hiddenMarks: [...SCAN_MARKS] } });
  }, 20_000);

  it("refuses a blank photo", () => {
    const photo = { width: 800, height: 1000, channels: 1 as const, data: new Uint8Array(800000).fill(240) };
    expect(calibratePhoto({ photo, printed, contract: available, pageLink: LINK })).toMatchObject({ status: "refused", reason: "marks-missing", details: { markCandidates: 0, qrRead: 0 } });
  });

  /** A sheet that bows (#912): its corners stay where the marks are, its middle sits `amount` photo pixels lower. */
  const bowed = (r: Raster, amount: number): Raster => {
    const out = new Uint8Array(r.width * r.height * r.channels);
    for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
      const from = Math.round(y - amount * Math.sin(Math.PI * x / r.width) * Math.sin(Math.PI * y / r.height));
      const sy = Math.min(r.height - 1, Math.max(0, from));
      for (let c = 0; c < r.channels; c++) out[(y * r.width + x) * r.channels + c] = r.data[(sy * r.width + x) * r.channels + c];
    }
    return { ...r, data: out };
  };

  it("takes a bowed sheet of this page, and every crop still holds its own answer (#912)", async () => {
    // Disproved if the middle of a curled page, 14 pixels from where a flat sheet would put it, reads as another page.
    const photo = await stored(bowed(photographed(written, SIZE, square(SIZE, 60), { shade: 0.3 }), 14));
    const result = calibratePhoto({ photo, printed, contract: available, pageLink: LINK });
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration.pageFit).toBeGreaterThanOrEqual(0.975);
    expect(digitsRead(photo, result.calibration)).toEqual(wanted);
  }, 40_000);

  it("holds a bowed photo of another page (#912)", async () => {
    // Disproved if a bend can make another page's ink follow this page.
    const other = page();
    for (const m of SCAN_MARKS) mark(other, m);
    for (let i = 0; i < 40; i++) fill(other, 200 + (i * 37) % 800, 500 + (i * 71) % 900, 60, 14);
    drawQr(other, QR_BOX, LINK);
    const photo = await stored(bowed(photographed(other, SIZE, square(SIZE, 60)), 14));
    expect(calibratePhoto({ photo, printed, contract: available, pageLink: LINK })).toMatchObject({ status: "review", reason: "page-mismatch" });
  }, 20_000);

  it("keeps partial mark-fit evidence when the QR cannot place the print", async () => {
    // Four good marks put the absent print inside the photo. The moved QR cannot measure a replacement fit.
    const other = page();
    for (const m of SCAN_MARKS) mark(other, m);
    drawQr(other, { ...QR_BOX, x: 300, y: 300 }, LINK);
    const photo = await stored(photographed(other, SIZE, square(SIZE, 60)));
    const result = calibratePhoto({ photo, printed, contract: available, pageLink: LINK });
    expect(result).toMatchObject({ status: "review", reason: "page-mismatch", details: { placement: 2, pageFit: { placement: 1 } } });
    if (result.status !== "review" || !result.details.pageFit) throw new Error("Expected measured mark fit");
    expect(result.details.qrPatches).toBeGreaterThan(0);
    const { examined, visible } = result.details.pageFit;
    expect(examined).toBeGreaterThan(0);
    expect(examined).toBeLessThan(visible);
  }, 20_000);

  it("holds a photo when two ways up fit alike: the marks alone cannot say which way is up", async () => {
    // A page with a point of symmetry: a half turn prints the same ink.
    const even = page();
    for (const m of SCAN_MARKS) mark(even, m);
    for (let line = 0; line < 8; line++) { fill(even, 200, 200 + line * 60, 300, 20); fill(even, W - 500, H - 220 - line * 60, 300, 20); }
    drawQr(even, QR_BOX, LINK);
    const photo = await stored(photographed(even, SIZE, square(SIZE, 60)));
    expect(calibratePhoto({ photo, printed: even, contract: available, pageLink: LINK })).toMatchObject({ status: "review", reason: "orientation-unclear" });
  }, 20_000);
});

describe("a small QR code that the upload reads zoomed (#912)", () => {
  const SIZE = { width: 1500, height: 1900 };
  /** Where these pages print a small code: low on the left, as the real template does. */
  const SMALL_QR: Box = { x: 90, y: 1513, width: 87, height: 87 };
  const smallQrPage = (qr: Box, link: string) => {
    const r = page();
    for (const m of SCAN_MARKS) mark(r, m);
    drawPrintedContent(r);
    drawQr(r, qr, link);
    return r;
  };
  /** A soft phone photo of a sheet, as the upload stores it. */
  const softPhoto = async (r: Raster, blur: number, margin: number) => {
    const bytes = await rasterSharp(photographed(r, SIZE, square(SIZE, margin), { shade: 0.2 })).blur(blur).jpeg({ quality: 82 }).toBuffer();
    const upload = await normalizeScanPhoto(bytes);
    return { token: upload.token, photo: await greyRaster(upload.bytes) };
  };
  const smallPrinted = () => smallQrPage(SMALL_QR, LINK);

  it.each([{ blur: 1, margin: 60 }, { blur: 0.6, margin: 250 }])("a code the upload read only zoomed is read in place too: blur $blur, margin $margin", async ({ blur, margin }) => {
    // Disproved if the upload takes a photo for its code and calibration then refuses it for that code. The whole photo's
    // read finds no code in these photos, so the upload takes them by its zoomed read, and the code reads in place only
    // from the photo's own pixels enlarged the same way.
    const { token, photo } = await softPhoto(smallPrinted(), blur, margin);
    expect(LINK.endsWith(`/${token}`)).toBe(true);
    const rgba = new Uint8ClampedArray(photo.width * photo.height * 4);
    for (let i = 0; i < photo.data.length; i++) { rgba[4 * i] = rgba[4 * i + 1] = rgba[4 * i + 2] = photo.data[i]; rgba[4 * i + 3] = 255; }
    expect(jsQR(rgba, photo.width, photo.height, { inversionAttempts: "attemptBoth" })).toBeNull();
    expect(calibratePhoto({ photo, printed: smallPrinted(), contract: available, pageLink: LINK }).status).toBe("calibrated");
  }, 40_000);

  it("still refuses the same small code with another page's link", async () => {
    // Disproved if the enlarged read decides by finding any code, not this page's.
    const other = "https://unicalearning.com/tutor/p/test-page-token-0002";
    const { photo } = await softPhoto(smallQrPage(SMALL_QR, other), 1, 60);
    expect(calibratePhoto({ photo, printed: smallPrinted(), contract: available, pageLink: LINK })).toMatchObject({ status: "refused", reason: "qr-mismatch", details: { qrRead: 1, placement: 1, qrCorners: expect.any(Array) } });
  }, 40_000);

  it("holds this page for review when its code moved", async () => {
    // Disproved if the enlarged read takes a code from anywhere near the place: moved by its own size, it is elsewhere.
    const { photo } = await softPhoto(smallQrPage({ ...SMALL_QR, x: SMALL_QR.x + SMALL_QR.width }, LINK), 1, 60);
    expect(calibratePhoto({ photo, printed: smallPrinted(), contract: available, pageLink: LINK })).toMatchObject({ status: "review", reason: "qr-mismatch", details: { qrRead: 2, placement: 1, qrCorners: expect.any(Array) } });
  }, 40_000);
});

describe("a photo and its printed revision", () => {
  const SIZE = { width: 1500, height: 1900 };

  it("a photo of an older revision gets no calibration, and a stored calibration serves only its own revision", async () => {
    // Disproved if a new revision's contract or calibration reads an old photo.
    const photo = await stored(photographed(written, SIZE, square(SIZE, 60)));
    const NEW = "b".repeat(28);
    const old = printContractForPhoto({ printedRevision: NEW }, { printContract: contract }, { printedRevision: REVISION });
    expect(old).toEqual({ status: "unavailable", reason: "other-revision" });
    expect(calibratePhoto({ photo, printed, contract: old, pageLink: LINK })).toEqual({ status: "unavailable", reason: "other-revision" });
    // Positive control: the same bytes against their own revision calibrate.
    const own = printContractForPhoto({ printedRevision: REVISION }, { printContract: contract }, { printedRevision: REVISION });
    const result = calibratePhoto({ photo, printed, contract: own, pageLink: LINK });
    if (result.status !== "calibrated") throw new Error("refused");
    expect(result.calibration.revision).toBe(REVISION);
    // The PostgreSQL receipt probe imports this same constant and proves admission.
    expect(result.calibration.version).toBe(CALIBRATION_VERSION);
    expect(calibrationForPhoto(result.calibration, { printedRevision: REVISION })).toBe(result.calibration);
    const legacy = { ...result.calibration, version: 1 };
    expect(calibrationForPhoto(legacy, { printedRevision: REVISION })).toBe(legacy);
    expect(calibrationForPhoto({ ...result.calibration, version: 3 }, { printedRevision: REVISION })).toBeNull();
    expect(calibrationForPhoto(result.calibration, { printedRevision: NEW })).toBeNull();
    expect(calibrationForPhoto(result.calibration, { printedRevision: null })).toBeNull();
  }, 20_000);

  it("a legacy book has no contract, so no calibration", async () => {
    const photo = await stored(photographed(written, SIZE, square(SIZE, 60)));
    const legacy = printContractForPhoto({ printedRevision: null }, { printContract: null }, { printedRevision: "2026-11-01 10:00:00+00" });
    expect(calibratePhoto({ photo, printed, contract: legacy, pageLink: LINK })).toEqual({ status: "unavailable", reason: "no-contract" });
  }, 20_000);
});

describe("answerPlacement at the shift limit", () => {
  const box: Box = { x: 60, y: 64, width: 108, height: 84 };
  const firstEdgeShift = 9;
  const boundedShift = 3;
  const markless = { version: 3, side: "front" } as const;
  const calibration: Calibration = {
    version: CALIBRATION_VERSION, revision: REVISION, photo: { width: 224, height: 224 },
    marks: POINTS, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1], quarterTurns: 0, pageFit: 1,
  };

  function edges(topShift: number, bottomShift: number) {
    const raster = blankPage(calibration.photo.width, calibration.photo.height);
    // Keep the vertical stroke fixed and move the horizontal strokes independently.
    fill(raster, box.x, box.y + 10, 2, box.height - 20);
    fill(raster, box.x + 10, box.y + topShift, box.width - 20, 2);
    fill(raster, box.x + 10, box.y + box.height + bottomShift, box.width - 20, 2);
    return raster;
  }

  function placement(bottomShift: number) {
    return {
      printed: edges(0, 0), photo: edges(firstEdgeShift, bottomShift),
      calibration, writing: [box],
    };
  }

  it("recovers a markless answer at the opposite printed edge", () => {
    const input = placement(boundedShift);
    expect(answerPlacement(input)(box, false)).toEqual({
      box, offset: { x: 0, y: firstEdgeShift }, issue: "alignment",
    });
    expect(answerPlacement({ ...input, layout: markless })(box, false)).toEqual({
      box: { ...box, y: box.y + boundedShift }, offset: { x: 0, y: boundedShift },
    });
  });

  it("holds a markless answer when both printed edge fits exceed the limit", () => {
    const input = placement(firstEdgeShift);
    expect(answerPlacement({ ...input, layout: markless })(box, false)).toEqual({
      box, offset: { x: 0, y: firstEdgeShift }, issue: "alignment",
    });
  });
});

describe("warpBox", () => {
  it("is the identity through the identity map, and white off the photo", () => {
    const r: Raster = { width: 4, height: 4, channels: 3, data: new Uint8Array(48).map((_, i) => i * 5) };
    const id: Transform = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const inside = warpBox(r, id, { x: 1, y: 1, width: 2, height: 2 }, { width: 2, height: 2 });
    expect([...inside.data.slice(0, 3)]).toEqual([...r.data.slice(15, 18)]);
    const off = warpBox(r, id, { x: 100, y: 100, width: 1, height: 1 }, { width: 1, height: 1 });
    expect([...off.data]).toEqual([255, 255, 255]);
  });
});

describe("cropPlan", () => {
  const pkg = (id: string, item: unknown): QuestionPackage => ({ id, item } as unknown as QuestionPackage);
  const box = (id: string) => ({ id, kind: "box", box: { x: 10, y: 10, width: 50, height: 40 } });

  it("keeps adjacent tick-and-number items in separate crops with both scored regions", () => {
    const questions: CropQuestion[] = [0, 1].map(n => {
      const p = structuredClone(FIXTURES.A);
      p.id = `tick-${n}`;
      p.item = { format: "tick-and-number", scorable: true, parentChecked: false, error: null,
        regions: [
          { id: "operation", kind: "choice", mark: "tick", label: null, choices: ["+", "−", "×", "÷"], answer: "+" },
          { id: "answer", kind: "box", label: null, answer: { type: "number", value: 66 } },
        ], checks: [{ kind: "operation-sign", region: "operation" }, { kind: "operation", region: "answer" }],
      };
      return { number: n + 1, package: p, regions: [
        { id: "operation", kind: "choice", box: { x: 10 + n * 200, y: 10, width: 100, height: 30 } },
        { id: "answer", kind: "box", box: { x: 120 + n * 200, y: 10, width: 40, height: 30 } },
      ] };
    });
    const plan = cropPlan(questions);
    expect(plan.notSupported).toEqual([]);
    expect(plan.crops.map(c => c.box)).toEqual([{ x: 10, y: 10, width: 150, height: 30 }, { x: 210, y: 10, width: 150, height: 30 }]);
    expect(plan.crops.map(c => c.regionIds)).toEqual([["operation", "answer"], ["operation", "answer"]]);
    questions[0].regions![1].box = null;
    expect(cropPlan(questions).notSupported).toEqual([1]);
  });

  it("crops supported, measured items in printed order and refuses untrusted shapes", () => {
    // Disproved if a fraction, a two-box item, an invalid choice package or an item with no measured box gets a crop.
    const write = (answer: unknown) => ({ format: "write-number", scorable: true, parentChecked: false, regions: [{ id: "a", kind: "box", label: null, answer }], checks: [], error: null });
    const plan = cropPlan([
      { number: 4, package: pkg("frac", write({ type: "fraction", numerator: 1, denominator: 2 })), regions: [box("a")] },
      { number: 1, package: pkg("whole", write({ type: "number", value: 12 })), regions: [box("a")] },
      { number: 2, package: pkg("decimal", write({ type: "number", value: 1.5 })), regions: [box("a")] },
      { number: 3, package: pkg("no-box", write({ type: "number", value: 7 })), regions: [{ id: "a", kind: "box", box: null }] },
      { number: 5, package: pkg("two", { format: "boxes", scorable: true, parentChecked: false, regions: [{ id: "a", kind: "box", answer: { type: "number", value: 1 } }, { id: "b", kind: "box", answer: { type: "number", value: 2 } }], checks: [], error: null }), regions: [box("a"), box("b")] },
      { number: 6, package: pkg("circle", { format: "circle", scorable: true, parentChecked: false, regions: [{ id: "a", kind: "choice", answer: "x" }], checks: [], error: null }), regions: [box("a")] },
      { number: 7, package: null, regions: null },
      { number: 8, package: pkg("legacy-no-regions", write({ type: "number", value: 9 })), regions: null },
    ]);
    expect(plan.crops).toEqual([{ number: 1, itemId: "whole", regionId: "a", box: box("a").box }]);
    expect(plan.notSupported).toEqual([2, 3, 4, 5, 6, 7, 8]);
  });
});

describe("a sheet held up, cut by the photo's edge, or in shadow (#912)", () => {
  const SIZE = { width: 1500, height: 1900 };
  /** This page as real text sets it (drawTextContent): uneven words, so no part repeats another a line or a word away. */
  const textPage = (answers: boolean) => {
    const r = page();
    for (const m of SCAN_MARKS) mark(r, m);
    drawTextContent(r);
    drawQr(r, QR_BOX, LINK);
    for (const a of ANSWERS) { drawBoxOutline(r, a.box); if (answers) drawDigit(r, a.box, a.digit); }
    return r;
  };
  let textPrinted: Raster, textWritten: Raster;
  beforeAll(() => { textPrinted = textPage(false); textWritten = textPage(true); });
  /** Another page with this page's marks and QR code: bars where this page prints text and answer boxes. */
  const otherPage = () => {
    const other = page();
    for (const m of SCAN_MARKS) mark(other, m);
    for (let i = 0; i < 40; i++) fill(other, 200 + (i * 37) % 800, 500 + (i * 71) % 900, 60, 14);
    drawQr(other, QR_BOX, LINK);
    return other;
  };
  const calibrate = (photo: Raster) => calibratePhoto({ photo, printed: textPrinted, contract: available, pageLink: LINK });
  /** As the crop job calls it: with the page's answer boxes, so a hidden corner's answers are checked (#966 review). */
  const calibrateWithAnswers = (photo: Raster) => calibratePhoto({ photo, printed: textPrinted, contract: available, pageLink: LINK, writing: ANSWERS.map((a) => a.box) });
  /** A crop's grey brought back to paper white: a shadow darkens paper past readDigit's fixed threshold. */
  const brightened = (r: Raster): Raster => {
    const sorted = [...r.data].sort((p, q) => p - q), paper = sorted[Math.floor(sorted.length * 0.9)] || 1;
    return { ...r, data: r.data.map((v) => Math.min(255, Math.round((v * 248) / paper))) };
  };
  const answersRead = (photo: Raster, c: Calibration) => ANSWERS.map(({ box }) => readDigit(brightened(cropBox(photo, c, contract, box)), cropCut(box), box));

  it.each([
    { name: "held at the left edge", amount: 45, edge: "left" as const },
    { name: "held hard at the left edge", amount: 70, edge: "left" as const },
    { name: "held very hard at the left edge", amount: 90, edge: "left" as const },
    { name: "held hard at the right edge", amount: 70, edge: "right" as const },
  ])("a page $name calibrates part by part, and every crop holds its own answer", async ({ amount, edge }) => {
    // Disproved if the curl near the fingers, up to `amount` photo pixels from where the four marks put the print, is
    // refused, or a crop reads a neighbour's digit.
    const photo = await stored(curled(photographed(textWritten, SIZE, square(SIZE, 60), { shade: 0.3 }), amount, { edge }));
    const result = calibrate(photo);
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration.mesh).toBeDefined();
    expect(result.calibration.pageFit).toBeGreaterThanOrEqual(0.975);
    expect(result.calibration.quarterTurns).toBe(0);
    expect(answersRead(photo, result.calibration)).toEqual(wanted);
    // The straightened page puts the print back where it printed: the heading block is ink at its printed place.
    const straight = straightenedPage(photo, result.calibration, contract);
    expect(straight.data[Math.round(H * 0.073) * W + Math.round(W * 0.1)]).toBeLessThan(110);
  }, 60_000);

  it.each([45, 70])("holds other print for review held the same way, curled by %i pixels", async (amount) => {
    // Disproved if aligning a page part by part lets another page's print follow this one.
    const photo = await stored(curled(photographed(otherPage(), SIZE, square(SIZE, 60)), amount));
    expect(calibrate(photo)).toMatchObject({ status: "review", reason: "page-mismatch" });
  }, 60_000);

  it("this page upside down and curled is read upside down or refused: the way up stays unambiguous", async () => {
    const photo = await stored(curled(photographed(textWritten, SIZE, rotated(square(SIZE, 60), 180, { x: 750, y: 950 })), 45));
    const result = calibrate(photo);
    if (result.status === "calibrated") expect(result.calibration.quarterTurns).toBe(2);
  }, 60_000);

  /** A photo of this sheet turned 4 degrees, with the photo's top edge just below the top-left mark: that mark is cut off. */
  const cornerCut = async (sheet: Raster) => {
    const big = { width: 1500, height: 2000 };
    const corners = rotated(square(big, 160), 4, { x: 750, y: 1000 });
    const t = perspectiveTransform([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }], corners)!;
    const tl = applyTransform(t, POINTS.tl), tr = applyTransform(t, POINTS.tr);
    const top = Math.round(tl.y + 12);
    // (The top-right mark stays well inside the photo: only one corner is cut.)
    expect(tr.y - top).toBeGreaterThan(60);
    return stored(cutOut(photographed(sheet, big, corners, { shade: 0.2 }), { x: 0, y: top, width: big.width, height: big.height - top }));
  };

  it("a photo with one corner mark cut off by its edge is placed by the QR code, and every crop holds its own answer", async () => {
    // Disproved if a cut-off mark refuses a photo that holds the page's code and every answer.
    const photo = await cornerCut(textWritten);
    const result = calibrate(photo);
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration.placedBy).toBe("qr");
    expect(result.calibration.missingMarks).toEqual(["tl"]);
    expect(result.calibration.quarterTurns).toBe(0);
    expect(answersRead(photo, result.calibration)).toEqual(wanted);
    for (const { box } of ANSWERS) expect(cropInPhoto(result.calibration, contract, box)).toBe(true);
  }, 60_000);

  it("holds the cut photo carrying this page's code over other print for review", async () => {
    // Disproved if the QR code alone places and passes a sheet whose print is not this page's.
    expect((await calibrate(await cornerCut(otherPage()))).status).toBe("review");
  }, 60_000);

  it.each(SCAN_MARKS)("a photo with mark %s hidden in a shadow is placed by its code and print, and every crop reads its own answer (#912)", async (m) => {
    // Cedric's rule (2026-11-14): with the code and every answer in view, a hidden corner does not refuse the page. Disproved
    // if the page is refused, or a crop reads another box's answer.
    const sheet = { ...textWritten, data: new Uint8Array(textWritten.data) };
    const p = POINTS[m];
    fill(sheet, m === "tl" || m === "bl" ? p.x - 4 : p.x - 34, m === "tl" || m === "tr" ? p.y - 4 : p.y - 34, 38, 38, 248);
    const photo = await stored(photographed(sheet, SIZE, square(SIZE, 60), { shade: 0.2 }));
    // With the answer boxes, as the crop job asks: the boxes next to the hidden mark must show their own frame (#966 review).
    const result = calibrateWithAnswers(photo);
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration).toMatchObject({ placedBy: "qr", missingMarks: [], hiddenMarks: [m] });
    expect(answersRead(photo, result.calibration)).toEqual(wanted);
  }, 60_000);

  /** This written page with its bottom-left mark gone from view, as a hand or a sheet over it leaves it. */
  const blHidden = () => {
    const sheet = { ...textWritten, data: new Uint8Array(textWritten.data) };
    fill(sheet, POINTS.bl.x - 4, POINTS.bl.y - 34, 38, 38, 248);
    return sheet;
  };
  /** The answer box nearest the bottom-left mark. */
  const nearBl = ANSWERS[8];

  it("places a page with a local covering sheet and flags the covered answer", async () => {
    // Disproved if the covered box is cropped: its crop would hold the other sheet's digit as this page's answer.
    const sheet = blHidden();
    const other = (nearBl.digit + 4) % 10;
    fill(sheet, 0, nearBl.box.y - 20, nearBl.box.x + nearBl.box.width + 16, H - nearBl.box.y + 20, 248);
    drawDigit(sheet, { x: nearBl.box.x + 10, y: nearBl.box.y + 10, width: nearBl.box.width - 20, height: nearBl.box.height - 20 }, other);
    const photo = await stored(photographed(sheet, SIZE, square(SIZE, 60), { shade: 0.2 }));
    const result = calibrateWithAnswers(photo);
    if (result.status !== "calibrated") throw new Error(result.reason);
    const place = answerPlacement({ photo, printed: textPrinted, calibration: result.calibration, writing: ANSWERS.map((a) => a.box) });
    expect(place(nearBl.box, true).issue).toBeDefined();
  }, 60_000);

  it("accepts a real shadow over the hidden corner and its answers, and the crops beside it read their own digits (#966 review)", async () => {
    // Disproved if a shadow (the frame still printed, only darker) refuses the page, or a crop near the corner misreads.
    const photo = await stored(shadowed(photographed(blHidden(), SIZE, square(SIZE, 60), { shade: 0.2 }), { x: 0, y: 1250 }, { x: 640, y: SIZE.height }, 0.45, 10));
    const result = calibrateWithAnswers(photo);
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration).toMatchObject({ placedBy: "qr", hiddenMarks: ["bl"] });
    expect(answersRead(photo, result.calibration)).toEqual(wanted);
  }, 60_000);

  it.each([45, 70])("a curled sheet with its hidden corner on the curled edge (%i) holds misaligned questions (#966 review)", async (amount) => {
    const photo = await stored(curled(photographed(blHidden(), SIZE, square(SIZE, 60), { shade: 0.2 }), amount, { edge: "left" }));
    const result = calibrateWithAnswers(photo);
    if (result.status !== "calibrated") { expect(result.status).toBe("review"); return; }
    const place = answerPlacement({ photo, printed: textPrinted, calibration: result.calibration, writing: ANSWERS.map((a) => a.box) });
    const placed = place(nearBl.box, true);
    if (!placed.issue) expect(readDigit(brightened(cropBox(photo, result.calibration, contract, placed.box)), cropCut(placed.box), placed.box)).toBe(nearBl.digit);
  }, 60_000);

  it("the same cut photo with a mark in view covered is placed by the code, two own marks found, every crop its own answer", async () => {
    // #912 (Cedric, 2026-11-14): a covered mark no longer refuses while the code, two own marks and the print place the
    // page. Disproved if a crop reads another box's answer.
    const sheet = textWritten;
    const covered = { ...sheet, data: new Uint8Array(sheet.data) };
    fill(covered, POINTS.bl.x - 4, POINTS.bl.y - 34, 38, 38, 248);
    const photo = await cornerCut(covered);
    const result = calibrate(photo);
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration).toMatchObject({ placedBy: "qr", missingMarks: ["tl"], hiddenMarks: ["bl"] });
    expect(answersRead(photo, result.calibration)).toEqual(wanted);
  }, 60_000);

  it("places a cut photo with only one visible mark", async () => {
    const sheet = textPage(true);
    fill(sheet, POINTS.bl.x - 4, POINTS.bl.y - 34, 38, 38, 248);
    fill(sheet, POINTS.br.x - 34, POINTS.br.y - 34, 38, 38, 248);
    expect(calibrate(await cornerCut(sheet))).toMatchObject({ status: "calibrated", calibration: { missingMarks: ["tl"], hiddenMarks: ["br", "bl"] } });
  }, 60_000);

  it("requires a near-edge mark whose inward arms are fully in the photo", async () => {
    const sheet = textPage(true);
    fill(sheet, POINTS.bl.x - 4, POINTS.bl.y - 34, 38, 38, 248);
    const full = photographed(sheet, SIZE, square(SIZE, 60), { shade: 0.2 });
    // The mark's corner is about 24 px inside this edge. Its arms point inward and are not cut off.
    const photo = await stored(cutOut(full, { x: 75, y: 0, width: SIZE.width - 75, height: SIZE.height }));
    // In view, so covered rather than cut off (#912): hidden, never counted as missing.
    const covered = calibrate(photo);
    if (covered.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(covered)}`);
    expect(covered.calibration).toMatchObject({ placedBy: "qr", missingMarks: [], hiddenMarks: ["bl"] });
    const control = await stored(cutOut(photographed(textWritten, SIZE, square(SIZE, 60), { shade: 0.2 }),
      { x: 75, y: 0, width: SIZE.width - 75, height: SIZE.height }));
    const result = calibrate(control);
    expect(result.status).toBe("calibrated");
  }, 60_000);

  it("a question the photo's edge cuts is not cropped, and the others still read their own answers", async () => {
    // The photo's left edge runs through the first column of answer boxes, and both left marks are cut off. Disproved if
    // a cut box counts as in the photo (its crop would show white paper as if nothing were written), or another is lost.
    const full = photographed(textWritten, SIZE, square(SIZE, 60), { shade: 0.2 });
    const t = perspectiveTransform([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }], square(SIZE, 60))!;
    const left = Math.round(applyTransform(t, { x: 260, y: 0 }).x);
    const photo = await stored(cutOut(full, { x: left, y: 0, width: SIZE.width - left, height: SIZE.height }));
    const result = calibrate(photo);
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration.missingMarks).toEqual(["tl", "bl"]);
    const inPhoto = ANSWERS.map(({ box }) => cropInPhoto(result.calibration, contract, box));
    expect(inPhoto).toEqual(ANSWERS.map(({ box }) => box.x > 300));
    ANSWERS.forEach(({ box, digit }, i) => {
      if (inPhoto[i]) expect(readDigit(brightened(cropBox(photo, result.calibration, contract, box)), cropCut(box), box), `answer ${i + 1}`).toBe(digit);
    });
  }, 60_000);

  /** A third of the page across its text under a shadow, or the bottom with the QR code, with a firm edge. */
  const SHADOWS = [
    { name: "over a third of the page, across its text", from: { x: 1500, y: 260 }, to: { x: 0, y: 1000 } },
    { name: "over the QR code and the last row of answers", from: { x: 0, y: 1330 }, to: { x: 1500, y: 1250 } },
  ];

  it.each(SHADOWS)("a page with a shadow $name calibrates, every crop holds its own answer, and the upload reads it", async ({ from, to }) => {
    // 40% and 60% darker. Disproved if the right page is refused, read wrong, or not taken at upload.
    for (const darkness of [0.4, 0.6]) {
      const bytes = await photoJpeg(shadowed(photographed(textWritten, SIZE, square(SIZE, 60), { shade: 0.2 }), from, to, darkness, 8));
      const upload = await normalizeScanPhoto(bytes);
      expect(LINK.endsWith(`/${upload.token}`), `darkness ${darkness}`).toBe(true);
      const photo = await greyRaster(upload.bytes);
      const result = calibrate(photo);
      if (result.status !== "calibrated") throw new Error(`darkness ${darkness}: ${JSON.stringify(result)}`);
      expect(answersRead(photo, result.calibration), `darkness ${darkness}`).toEqual(wanted);
    }
  }, 60_000);

  it.each(SHADOWS)("holds other print for review with a shadow $name", async ({ from, to }) => {
    const photo = await stored(shadowed(photographed(otherPage(), SIZE, square(SIZE, 60)), from, to, 0.5, 8));
    expect(calibrate(photo)).toMatchObject({ status: "review", reason: "page-mismatch" });
  }, 60_000);

  /**
   * A coil-bound book's left-hand page (2026-11-14): the coil lies over the two marks on its binding side, the right, so
   * the only marks in view sit on the same side as its QR code, bottom left. Under a lamp the sheet's bow toward the coil
   * makes its toner shine: the print on the right half comes out lighter than the matte paper, each stroke a pale stroke
   * inside a dark rim, as the real photos show. The paper is photo grey (205) so the shine can be lighter than it.
   */
  const QR_LEFT: Box = { x: 90, y: 1440, width: 170, height: 170 };
  const PAPER = 205, SHINE = 252, BEND = 640;
  const coilPage = (o: { shine: boolean; cover?: boolean }) => {
    const r = page();
    for (const m of SCAN_MARKS) if (m === "tl" || m === "bl") mark(r, m);
    drawTextContent(r);
    fill(r, QR_LEFT.x - 10, QR_LEFT.y - 10, QR_LEFT.width + 20, QR_LEFT.height + 20, 248);
    drawQr(r, QR_LEFT, LINK);
    for (const a of ANSWERS) drawBoxOutline(r, a.box);
    const ink = (x: number, y: number) => r.data[y * W + x] < 128;
    const out = new Uint8Array(r.data);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const at = y * W + x;
      if (r.data[at] >= 240) { out[at] = PAPER; continue; }
      if (!ink(x, y)) continue;
      // The rim of each stroke stays dark; inside it the toner shines.
      const inner = ink(x - 1, y) && ink(x + 1, y) && ink(x, y - 1) && ink(x, y + 1);
      if (o.shine && x > BEND && inner) out[at] = SHINE;
    }
    const sheet: Raster = { ...r, data: out };
    if (o.cover) {
      // Another sheet over the right half, with its own print and its own answers in this page's boxes.
      fill(sheet, BEND, 0, W - BEND, H, PAPER);
      for (let i = 0; i < 30; i++) {
        const x = BEND + 40 + (i * 53) % 520, y = 120 + (i * 97) % 1350;
        fill(sheet, x, y, 70, 14);
        // With shine, the other sheet's toner shines too.
        if (o.shine) fill(sheet, x + 2, y + 2, 66, 10, SHINE);
      }
      for (const a of ANSWERS) if (a.box.x + a.box.width / 2 > BEND) drawDigit(sheet, a.box, (a.digit + 5) % 10);
    }
    // The coil: dark loops down the right edge, over where the right-hand marks printed.
    for (let y = 10; y < H - 10; y += 22) fill(sheet, W - 60, y, 60, 9, 20);
    for (const a of ANSWERS) if (!o.cover || a.box.x + a.box.width / 2 <= BEND) drawDigit(sheet, a.box, a.digit);
    return sheet;
  };
  let coilPrinted: Raster;
  beforeAll(() => {
    coilPrinted = page();
    for (const m of SCAN_MARKS) mark(coilPrinted, m);
    drawTextContent(coilPrinted);
    fill(coilPrinted, QR_LEFT.x - 10, QR_LEFT.y - 10, QR_LEFT.width + 20, QR_LEFT.height + 20, 248);
    drawQr(coilPrinted, QR_LEFT, LINK);
    for (const a of ANSWERS) drawBoxOutline(coilPrinted, a.box);
  });
  const calibrateCoil = (photo: Raster) => calibratePhoto({ photo, printed: coilPrinted, contract: available, pageLink: LINK, writing: ANSWERS.map((a) => a.box) });

  it("a coil-bound page with its right-hand marks under the coil and its toner shining is placed by its code, every crop its own answer", async () => {
    // Disproved if the page is refused (before the fix: "marks-missing", the shining print failing the page fit), or a crop
    // reads another box's answer.
    const photo = await stored(photographed(coilPage({ shine: true }), SIZE, square(SIZE, 60)));
    const result = calibrateCoil(photo);
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration).toMatchObject({ placedBy: "qr", missingMarks: [], hiddenMarks: ["tr", "br"] });
    expect(answersRead(photo, result.calibration)).toEqual(wanted);
  }, 60_000);

  it.each([false, true])("holds a coil-bound page when the other sheet prevents a print fit (toner shining: %s)", async (shine) => {
    // Disproved if the code and the left half place the page while the boxes on the right show the other sheet's digits.
    const photo = await stored(photographed(coilPage({ shine, cover: true }), SIZE, square(SIZE, 60)));
    expect(calibrateCoil(photo).status).toBe("review");
  }, 60_000);

  it("a page held up in shadow with a corner cut off still calibrates, and every crop holds its own answer", async () => {
    const big = { width: 1500, height: 2000 };
    const sheet = cutOut(photographed(textWritten, big, rotated(square(big, 160), 4, { x: 750, y: 1000 }), { shade: 0.2 }), { x: 0, y: 175, width: 1500, height: 1825 });
    const photo = await stored(shadowed(curled(sheet, 40), { x: 0, y: 1200 }, { x: 1500, y: 1100 }, 0.5, 8));
    const result = calibrate(photo);
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration.placedBy).toBe("qr");
    expect(answersRead(photo, result.calibration)).toEqual(wanted);
  }, 60_000);
});

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  // The engine prints layout 3 from s29: no corner marks, only the QR code and the printed ink place the page. The contract's
  // points are the corners of the layout's content box. The bar is the one of the marked pages above: every crop reads its
  // own digit, and each stored point lands within 6 pixels of where the photo put it.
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
  // Four columns of three answers inside the content edges, 14 pixels apart, as tight as the marked page's.
  const boxes = Array.from({ length: 12 }, (_, i) => ({
    box: { x: box.x + 20 + (i % 4) * 238, y: 760 + Math.floor(i / 4) * 214, width: 224, height: 200 }, digit: (i * 7 + 3) % 10,
  }));
  /**
   * The parts of an approved front page where layout 3 prints them: the unit code and the title on the heading line, the
   * Time field with its grey rule at the top right, lines of words, "Page 3" at the bottom left, the code and the boxes.
   */
  const v3Page = (written: boolean, regions = boxes) => {
    const r = page();
    let s = 11;
    const next = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
    const at = (x: number, y: number, w: number, h: number) => ({ x: px(x), y: px(y), width: px(w), height: px(h) });
    const [left, right] = [box.x + 10, box.x + box.width - 10];
    // "3-20" in a heavy face, then the title in words of uneven length, on one baseline.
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
    // "Page 3" at the inner bottom.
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
    // Disproved if the code and printed anchors cannot place the page, a crop reads another box's digit or none, or any
    // answer-box corner lands more than 4 px from where the photo shows it (the founders' bar for layout 3).
    const pixels = photographed(sheet ? sheet(writtenV3) : writtenV3, size, placed, { shade: 0.3 });
    const photo = await stored(shadow ? shadow(pixels) : pixels);
    const result = calibratePhoto({ photo, printed: printedV3, contract: ready, pageLink: LINK, writing: boxes.map((a) => a.box) });
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration).toMatchObject({ placedBy: "qr", quarterTurns: turns });
    expect(result.details).not.toHaveProperty("retakeCause");
    expect(result.calibration.hiddenMarks ?? []).toEqual([]);
    expect(read(photo, result.calibration)).toEqual(want);
    const t = perspectiveTransform([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }], placed)!;
    // In pixels of the photo, as it was taken: a photo with more pixels is held to the same 4 px.
    const errors = boxes.flatMap(({ box: b }) => [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y }, { x: b.x, y: b.y + b.height }, { x: b.x + b.width, y: b.y + b.height }].map((p) => {
      const truth = applyTransform(t, p), found = photoPoint(result.calibration, { width: W, height: H }, p);
      return Math.hypot(found.x - truth.x, found.y - truth.y);
    }));
    expect(Math.max(...errors)).toBeLessThanOrEqual(4);
  }, 40_000);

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
  }, 40_000);

  describe("the paper-edge placement still refuses evidence that does not hold", () => {
    // The same 40-degree phone photo that only the paper edges can place. Each refusal must come from the new placement
    // path: the control shows that path places the untouched sheet, and a refusal never reports a seed.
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
    }, 40_000);

    it("refuses when the far top-right anchor is covered", async () => {
      // Disproved if the paper edges place a page whose top-right anchor (the Time field) the photo does not show.
      const sheet = copy(writtenV3);
      const { rule, texts } = TIME_FIELD;
      const left = px(Math.min(rule.x, ...texts.map((t) => t.rect.x))) - 12;
      fill(sheet, left, 0, W - left, px(rule.y + rule.h) + 16, 248);
      const result = await at40(sheet);
      expect(result.status).not.toBe("calibrated");
      expect(seedOf(result)).toBeUndefined();
    }, 40_000);

    it("refuses another page's code on the same sheet", async () => {
      // Disproved if the paper edges place a sheet whose code links to another page, though its print matches this one.
      const sheet = copy(writtenV3);
      drawQr(sheet, qr, "https://unicalearning.com/tutor/p/test-page-token-0002");
      const result = await at40(sheet);
      expect(result.status).not.toBe("calibrated");
      expect(seedOf(result)).toBeUndefined();
    }, 40_000);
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
  }, 40_000);

  it("keeps the generic retake when a steep synthetic photo also has a strong shadow", async () => {
    const pageSize = { width: W, height: H };
    const pixels = photographed(writtenV3, SIZE, steepCorners, { background: 45 });
    const photo = await stored(shadowed(pixels, { x: 620, y: 1030 }, { x: 650, y: 1730 }, 0.75, 24));
    const map = perspectiveTransform(photoPane, steepCorners)!;
    // The known map establishes both physical signals, independent of the refusal's approximate placement.
    expect(diagnoseRetake({ ...photo, grey: photo.data }, pageSize, { map, corners: steepCorners })).toBe("unknown");
    const result = calibratePhoto({ photo, printed: printedV3, contract: ready, pageLink: LINK, writing: boxes.map((a) => a.box) });
    expect(result).toMatchObject({ status: "refused", reason: "retake", details: { retakeCause: "unknown" } });
    if (result.status !== "refused") throw new Error("Expected a refused photo");
    expect(retakeGuidance(result.details.retakeCause, true)).toBeUndefined();
  }, 40_000);

  it.each(["dark", "blur"] as const)("keeps the %s diagnosis if the unreadable code fails at intake", async (cause) => {
    const bytes = await photoJpeg(await diagnosisCases[cause]());
    await expect(normalizeScanPhoto(bytes)).rejects.toMatchObject({ message: "qr", cause });
  }, 40_000);

  it("refuses for a retake, never marks, when the page is too small to read its code or confirm its anchors", async () => {
    // Disproved if a page 500 px wide is calibrated: its code is not read and no placement can be confirmed.
    const photo = await stored(photographed(writtenV3, SIZE, square(SIZE, 500, { x: 620, y: 880 }), { shade: 0.3 }));
    const result = calibratePhoto({ photo, printed: printedV3, contract: ready, pageLink: LINK, writing: boxes.map((a) => a.box) });
    expect(result).toMatchObject({ status: "refused", reason: "retake", details: { retakeCause: "unknown" } });
  }, 40_000);

  it("a control: the printed page with no answers reads no digit, and another page's code is refused", async () => {
    const photo = await stored(photographed(printedV3, SIZE, square(SIZE, 60)));
    const result = calibratePhoto({ photo, printed: printedV3, contract: ready, pageLink: LINK });
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(read(photo, result.calibration).filter((d) => d !== null)).toEqual([]);
    const other = v3Page(true);
    drawQr(other, qr, "https://unicalearning.com/tutor/p/test-page-token-0002");
    const wrong = await stored(photographed(other, SIZE, square(SIZE, 60)));
    expect(calibratePhoto({ photo: wrong, printed: printedV3, contract: ready, pageLink: LINK }).status).not.toBe("calibrated");
  }, 40_000);
});
