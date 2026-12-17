import { describe, expect, it } from "vitest";
import { applyTransform, cropBox, cropInPhoto, perspectiveTransform } from "@/lib/scan-calibration";
import { cropCut, cutOut, photographed, readDigit } from "@/lib/scan-synthetic";
import { W, H, POINTS, contract, fill, ANSWERS, stored, wanted, square } from "./scan-calibration.page.fixtures";
import { SIZE, textPage, textWritten, calibrate, brightened, answersRead, cornerCut } from "./scan-calibration.held.fixtures";

describe("a sheet held up, cut by the photo's edge, or in shadow (#912)", () => {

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
});
