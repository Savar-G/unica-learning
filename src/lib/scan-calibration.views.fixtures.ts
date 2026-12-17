import { expect, it } from "vitest";
import { applyTransform, calibratePhoto, perspectiveTransform, photoPoint, type Raster } from "@/lib/scan-calibration";
import { photographed } from "@/lib/scan-synthetic";
import { type Point } from "@/lib/workbook-print-contract";
import { W, H, LINK, stored } from "./scan-calibration.page.fixtures";
import { ready, boxes, printedV3, writtenV3, read, want } from "./scan-calibration.markless.fixtures";

export function checkViews(views: { name: string; size: { width: number; height: number }; corners: Point[]; turns: number; shadow?: (r: Raster) => Raster; sheet?: (r: Raster) => Raster }[]) {
  it.each(views)("every crop holds its own written answer with no marks: $name", async ({ size, corners: placed, turns, shadow, sheet }) => {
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
}
