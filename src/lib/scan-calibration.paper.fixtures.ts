import { calibratePhoto, type Raster } from "@/lib/scan-calibration";
import { photographed } from "@/lib/scan-synthetic";
import { LINK, stored } from "./scan-calibration.page.fixtures";
import { ready, boxes, printedV3, phoneSize, phoneCorners } from "./scan-calibration.markless.fixtures";

export const writing = boxes.map((a) => a.box);
export const at40 = async (sheet: Raster) => calibratePhoto({
  photo: await stored(photographed(sheet, phoneSize, phoneCorners, { shade: 0.3 })), printed: printedV3, contract: ready, pageLink: LINK, writing,
});
export const copy = (r: Raster): Raster => ({ ...r, data: r.data.slice() });
export const seedOf = (result: ReturnType<typeof calibratePhoto>) => ("details" in result ? result.details.qrSeed : undefined);
