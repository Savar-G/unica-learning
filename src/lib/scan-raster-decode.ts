import sharp from "sharp";
import type { Raster } from "@/lib/scan-calibration";

export async function decodeScanRaster(bytes: Uint8Array, channels: 1 | 3): Promise<Raster> {
  const image = sharp(bytes, { limitInputPixels: 48_000_000, failOn: "warning" });
  const { data, info } = await (channels === 1 ? image.greyscale() : image.removeAlpha().toColourspace("srgb")).raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, channels: info.channels === 1 ? 1 : 3, data: new Uint8Array(data) };
}
