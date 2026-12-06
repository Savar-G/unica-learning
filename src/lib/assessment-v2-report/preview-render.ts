import sharp from "sharp";
import { buildBook, wholeBook } from "@/lib/workbook-v2/build/build-book";
import type { BookRequestJson } from "@/lib/workbook-v2/assemble/plan-book";
import type { PageModel } from "@/lib/workbook-v2/contract";
import type { Renderer } from "@/lib/workbook-v2/renderer";
import { previewBookId, previewQrText, type Workbook1Plan } from "./workbook-plan";

export interface ReportPreviewImage { topic: string; image: Uint8Array }

/** After the whole-book checks pass, blank the QR region in the copy used for the report. */
async function withoutQr(page: PageModel, image: Uint8Array): Promise<Uint8Array> {
  const qr = page.regions.find(({ role }) => role === "qr");
  if (!qr) throw new Error("The preview page has no QR region to blank.");
  const png = sharp(image);
  const { width, height } = await png.metadata();
  const left = Math.max(0, Math.floor(qr.rect.x * width / page.size.w) - 1);
  const top = Math.max(0, Math.floor(qr.rect.y * height / page.size.h) - 1);
  const right = Math.min(width, Math.ceil((qr.rect.x + qr.rect.w) * width / page.size.w) + 1);
  const bottom = Math.min(height, Math.ceil((qr.rect.y + qr.rect.h) * height / page.size.h) + 1);
  const blanked = await png.composite([{
    input: { create: { width: right - left, height: bottom - top, channels: 3, background: "white" } },
    left,
    top,
  }]).png().toBuffer();
  return sharp(blanked).resize({ width: 900, withoutEnlargement: true }).webp({ quality: 87 }).toBuffer();
}

/** Build the planned volumes with the real child seed. Return only the first front page of each topic. */
export async function renderReportPreview({
  plan, snapshot, childId, pagesPerDay, renderer, blank = withoutQr,
}: {
  plan: Workbook1Plan; snapshot: unknown; childId: string; pagesPerDay: number; renderer: Renderer;
  blank?: (page: PageModel, image: Uint8Array) => Promise<Uint8Array>;
}): Promise<ReportPreviewImage[]> {
  let pageIndex = 0;
  const fronts = new Map<string, { model: PageModel; image: Uint8Array }>();
  for (const [index, volume] of plan.books.entries()) {
    const book: BookRequestJson = {
      bookId: previewBookId(index + 1), childId,
      sheets: volume.sheets.map((sheet) => ({
        ...sheet, qr: { front: previewQrText(pageIndex++), back: previewQrText(pageIndex++) },
      })),
      ...(plan.region ? { region: plan.region } : {}),
      ...(plan.scenario ? { scenario: plan.scenario } : {}),
    };
    const built = await buildBook({ snapshot, book }, renderer, wholeBook(pagesPerDay, volume.volume ?? undefined));
    if (built.status !== "built") throw new Error("Workbook 1 did not pass its preview build checks.");
    for (const front of built.pages) {
      const { topicCode, side } = front.model;
      if (side === "front" && !fronts.has(topicCode)) fronts.set(topicCode, front);
    }
  }
  return Promise.all(plan.topics.map(async ({ code, title }) => {
    const front = fronts.get(code);
    if (!front) throw new Error("Workbook 1 preview is missing a planned topic.");
    return { topic: title, image: await blank(front.model, front.image) };
  }));
}
