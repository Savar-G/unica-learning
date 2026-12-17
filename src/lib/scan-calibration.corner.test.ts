import { describe, expect, it } from "vitest";
import { cropInPhoto } from "@/lib/scan-calibration";
import { photographed } from "@/lib/scan-synthetic";
import { SCAN_MARKS } from "@/lib/workbook-print-contract";
import { POINTS, contract, fill, ANSWERS, stored, wanted, square } from "./scan-calibration.page.fixtures";
import { SIZE, textWritten, otherPage, calibrate, calibrateWithAnswers, answersRead, cornerCut } from "./scan-calibration.held.fixtures";

describe("a sheet held up, cut by the photo's edge, or in shadow (#912)", () => {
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
});
