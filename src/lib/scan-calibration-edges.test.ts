import { describe, expect, it } from "vitest";
import { applyTransform, answerPlacement, cropBox, cropInPhoto, perspectiveTransform, type Raster } from "@/lib/scan-calibration";
import { cropCut, curled, cutOut, drawDigit, photographed, readDigit, shadowed } from "@/lib/scan-synthetic";
import { SCAN_MARKS } from "@/lib/workbook-print-contract";
import { W, H, POINTS, contract, fill, stored, square, rotated } from "@/lib/scan-calibration.fixtures";
import { ANSWERS, wanted } from "@/lib/scan-calibration-marked.fixtures";
import { SIZE, textPage, textPrinted, textWritten, otherPage, calibrate, calibrateWithAnswers, brightened, answersRead } from "@/lib/scan-calibration-sheet.fixtures";

describe("a sheet held up, cut by the photo's edge, or in shadow (#912)", () => {
  const cornerCut = async (sheet: Raster) => {
    const big = { width: 1500, height: 2000 };
    const corners = rotated(square(big, 160), 4, { x: 750, y: 1000 });
    const t = perspectiveTransform([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }], corners)!;
    const tl = applyTransform(t, POINTS.tl), tr = applyTransform(t, POINTS.tr);
    const top = Math.round(tl.y + 12);
    expect(tr.y - top).toBeGreaterThan(60);
    return stored(cutOut(photographed(sheet, big, corners, { shade: 0.2 }), { x: 0, y: top, width: big.width, height: big.height - top }));
  };

  it("a photo with one corner mark cut off by its edge is placed by the QR code, and every crop holds its own answer", async () => {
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
    expect((await calibrate(await cornerCut(otherPage()))).status).toBe("review");
  }, 60_000);

  it.each(SCAN_MARKS)("a photo with mark %s hidden in a shadow is placed by its code and print, and every crop reads its own answer (#912)", async (m) => {
    const sheet = { ...textWritten, data: new Uint8Array(textWritten.data) };
    const p = POINTS[m];
    fill(sheet, m === "tl" || m === "bl" ? p.x - 4 : p.x - 34, m === "tl" || m === "tr" ? p.y - 4 : p.y - 34, 38, 38, 248);
    const photo = await stored(photographed(sheet, SIZE, square(SIZE, 60), { shade: 0.2 }));
    const result = calibrateWithAnswers(photo);
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration).toMatchObject({ placedBy: "qr", missingMarks: [], hiddenMarks: [m] });
    expect(answersRead(photo, result.calibration)).toEqual(wanted);
  }, 60_000);

  const blHidden = () => {
    const sheet = { ...textWritten, data: new Uint8Array(textWritten.data) };
    fill(sheet, POINTS.bl.x - 4, POINTS.bl.y - 34, 38, 38, 248);
    return sheet;
  };
  const nearBl = ANSWERS[8];

  it("places a page with a local covering sheet and flags the covered answer", async () => {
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
    const photo = await stored(cutOut(full, { x: 75, y: 0, width: SIZE.width - 75, height: SIZE.height }));
    const covered = calibrate(photo);
    if (covered.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(covered)}`);
    expect(covered.calibration).toMatchObject({ placedBy: "qr", missingMarks: [], hiddenMarks: ["bl"] });
    const control = await stored(cutOut(photographed(textWritten, SIZE, square(SIZE, 60), { shade: 0.2 }),
      { x: 75, y: 0, width: SIZE.width - 75, height: SIZE.height }));
    const result = calibrate(control);
    expect(result.status).toBe("calibrated");
  }, 60_000);

  it("a question the photo's edge cuts is not cropped, and the others still read their own answers", async () => {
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
});
