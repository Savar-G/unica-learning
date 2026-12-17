import { describe, expect, it } from "vitest";
import { answerPlacement, cropBox } from "@/lib/scan-calibration";
import { cropCut, curled, drawDigit, photographed, readDigit, shadowed } from "@/lib/scan-synthetic";
import { H, contract, fill, ANSWERS, stored, wanted, square } from "./scan-calibration.page.fixtures";
import { SIZE, textPrinted, calibrateWithAnswers, brightened, answersRead, blHidden, nearBl } from "./scan-calibration.held.fixtures";

describe("a sheet held up, cut by the photo's edge, or in shadow (#912)", () => {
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
});
