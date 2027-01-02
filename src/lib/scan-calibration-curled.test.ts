import { describe, expect, it } from "vitest";
import { straightenedPage } from "@/lib/scan-calibration";
import { curled, cutOut, photographed, shadowed } from "@/lib/scan-synthetic";
import { W, H, contract, stored, square, rotated } from "@/lib/scan-calibration.fixtures";
import { wanted } from "@/lib/scan-calibration-marked.fixtures";
import { SIZE, textWritten, otherPage, calibrate, answersRead } from "@/lib/scan-calibration-sheet.fixtures";

describe("a sheet held up, cut by the photo's edge, or in shadow (#912)", () => {
  it.each([
    { name: "held at the left edge", amount: 45, edge: "left" as const },
    { name: "held hard at the left edge", amount: 70, edge: "left" as const },
    { name: "held very hard at the left edge", amount: 90, edge: "left" as const },
    { name: "held hard at the right edge", amount: 70, edge: "right" as const },
  ])("a page $name calibrates part by part, and every crop holds its own answer", async ({ amount, edge }) => {
    const photo = await stored(curled(photographed(textWritten, SIZE, square(SIZE, 60), { shade: 0.3 }), amount, { edge }));
    const result = calibrate(photo);
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration.mesh).toBeDefined();
    expect(result.calibration.pageFit).toBeGreaterThanOrEqual(0.975);
    expect(result.calibration.quarterTurns).toBe(0);
    expect(answersRead(photo, result.calibration)).toEqual(wanted);
    const straight = straightenedPage(photo, result.calibration, contract);
    expect(straight.data[Math.round(H * 0.073) * W + Math.round(W * 0.1)]).toBeLessThan(110);
  }, 60_000);

  it.each([45, 70])("holds other print for review held the same way, curled by %i pixels", async (amount) => {
    const photo = await stored(curled(photographed(otherPage(), SIZE, square(SIZE, 60)), amount));
    expect(calibrate(photo)).toMatchObject({ status: "review", reason: "page-mismatch" });
  }, 60_000);

  it("this page upside down and curled is read upside down or refused: the way up stays unambiguous", async () => {
    const photo = await stored(curled(photographed(textWritten, SIZE, rotated(square(SIZE, 60), 180, { x: 750, y: 950 })), 45));
    const result = calibrate(photo);
    if (result.status === "calibrated") expect(result.calibration.quarterTurns).toBe(2);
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
