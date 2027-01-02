import { describe, expect, it } from "vitest";
import { normalizeScanPhoto } from "@/lib/scan-photo-image";
import { photoJpeg } from "@/lib/scan-synthetic";
import { diagnosisCases } from "@/lib/scan-calibration-layout3.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  it("keeps the blur diagnosis if the unreadable code fails at intake", async () => {
    const cause = "blur";
    const bytes = await photoJpeg(await diagnosisCases[cause]());
    await expect(normalizeScanPhoto(bytes)).rejects.toMatchObject({ message: "qr", cause });
  }, 40_000);
});
