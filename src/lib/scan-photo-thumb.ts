import sharp from "sharp";
import { THUMB_WIDTH } from "@/lib/scan-photo-browser";

export async function shrinkScanPhoto(photo: Blob) {
  return sharp(await photo.arrayBuffer(), { limitInputPixels: 48_000_000, failOn: "warning" })
    .autoOrient().resize({ width: THUMB_WIDTH }).jpeg({ quality: 80 }).toBuffer();
}
