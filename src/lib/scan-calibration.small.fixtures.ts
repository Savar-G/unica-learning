import { type Raster } from "@/lib/scan-calibration";
import { normalizeScanPhoto } from "@/lib/scan-photo-image";
import { drawPrintedContent, drawQr, greyRaster, photographed, rasterSharp } from "@/lib/scan-synthetic";
import { SCAN_MARKS, type Box } from "@/lib/workbook-print-contract";
import { LINK, page, mark, square } from "./scan-calibration.page.fixtures";

export const SIZE = { width: 1500, height: 1900 };
/** Where these pages print a small code: low on the left, as the real template does. */
export const SMALL_QR: Box = { x: 90, y: 1513, width: 87, height: 87 };
export const smallQrPage = (qr: Box, link: string) => {
  const r = page();
  for (const m of SCAN_MARKS) mark(r, m);
  drawPrintedContent(r);
  drawQr(r, qr, link);
  return r;
};
/** A soft phone photo of a sheet, as the upload stores it. */
export const softPhoto = async (r: Raster, blur: number, margin: number) => {
  const bytes = await rasterSharp(photographed(r, SIZE, square(SIZE, margin), { shade: 0.2 })).blur(blur).jpeg({ quality: 82 }).toBuffer();
  const upload = await normalizeScanPhoto(bytes);
  return { token: upload.token, photo: await greyRaster(upload.bytes) };
};
export const smallPrinted = () => smallQrPage(SMALL_QR, LINK);
