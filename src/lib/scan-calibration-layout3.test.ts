import { describe, expect, it } from "vitest";
import { applyTransform, calibratePhoto, perspectiveTransform, photoPoint, type Raster } from "@/lib/scan-calibration";
import { drawPrintedContent, photographed, shadowed } from "@/lib/scan-synthetic";
import { W, H, LINK, page, stored, square, rotated } from "@/lib/scan-calibration.fixtures";
import { SIZE, layout, v3, ready, boxes, phoneSize, phoneCorners, printedV3, writtenV3, read, marks } from "@/lib/scan-calibration-layout3.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  const want = boxes.map((a) => a.digit);

  it("has no marks to find, and its code stands where the layout prints it", () => {
    expect(marks).toEqual([]);
    expect(v3.layout).toEqual(layout);
  });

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
  }, 40_000);
});
