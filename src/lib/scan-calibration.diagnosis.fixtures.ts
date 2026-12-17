import { expect, it } from "vitest";
import { calibratePhoto } from "@/lib/scan-calibration";
import { greyRaster, photographed, rasterSharp, shadowed } from "@/lib/scan-synthetic";
import { LINK, stored, square } from "./scan-calibration.page.fixtures";
import { SIZE, ready, boxes, printedV3, writtenV3, phoneSize, frontOn } from "./scan-calibration.markless.fixtures";

export const steepCorners = [{ x: 420, y: 1040 }, { x: 1080, y: 1040 }, { x: 1465, y: 1710 }, { x: 35, y: 1710 }];
export const diagnosisCases = {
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

export function checkRefusals(causes: (keyof typeof diagnosisCases)[]) {
  it.each(causes)("diagnoses a refused synthetic %s photo", async (cause) => {
    const result = calibratePhoto({ photo: await diagnosisCases[cause](), printed: printedV3, contract: ready, pageLink: LINK, writing: boxes.map((a) => a.box) });
    expect(result).toMatchObject({ status: "refused", reason: "retake", details: { retakeCause: cause } });
  }, 40_000);
}
