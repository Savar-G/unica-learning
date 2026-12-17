import { describe, expect, it } from "vitest";
import { normalizeScanPhoto } from "@/lib/scan-photo-image";
import { photoJpeg } from "@/lib/scan-synthetic";
import { diagnosisCases } from "./scan-calibration.diagnosis.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  it.each(["blur"] as const)("keeps the %s diagnosis if the unreadable code fails at intake", async (cause) => {
    const bytes = await photoJpeg(await diagnosisCases[cause]());
    await expect(normalizeScanPhoto(bytes)).rejects.toMatchObject({ message: "qr", cause });
  }, 40_000);
});
