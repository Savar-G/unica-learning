import { type Raster } from "@/lib/scan-calibration";
import { normalizeScanPhoto } from "@/lib/scan-photo-image";
import { drawPrintedContent, drawQr, greyRaster, photographed, rasterSharp } from "@/lib/scan-synthetic";
import { SCAN_MARKS, type Box } from "@/lib/workbook-print-contract";
import { LINK, page, square } from "@/lib/scan-calibration.fixtures";
import { mark } from "@/lib/scan-calibration-marked.fixtures";

const SIZE = { width: 1500, height: 1900 };
export const SMALL_QR: Box = { x: 90, y: 1513, width: 87, height: 87 };
export const smallQrPage = (qr: Box, link: string) => {
  const r = page();
  for (const m of SCAN_MARKS) mark(r, m);
  drawPrintedContent(r);
  drawQr(r, qr, link);
  return r;
};
export const softPhoto = async (r: Raster, blur: number, margin: number) => {
  const bytes = await rasterSharp(photographed(r, SIZE, square(SIZE, margin), { shade: 0.2 })).blur(blur).jpeg({ quality: 82 }).toBuffer();
  const upload = await normalizeScanPhoto(bytes);
  return { token: upload.token, photo: await greyRaster(upload.bytes) };
};
export const smallPrinted = () => smallQrPage(SMALL_QR, LINK);
