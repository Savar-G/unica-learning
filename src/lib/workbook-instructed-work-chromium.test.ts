import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { chromiumPrintEngine, findChromium } from "@/lib/print-engine-chromium";
import type { DayContent } from "@/lib/workbook-page";
import { renderWorkbook, type DraftPage } from "@/lib/workbook-render";
import { workbookTemplate } from "@/lib/workbook-template";
import { fixedTemplateFonts } from "@/lib/workbook-template-fonts";
import { INSTRUCTED_WORK_BOOK, INSTRUCTED_WORK_CHALLENGE, INSTRUCTED_WORK_WORDS } from "@/lib/workbook-instructed-work-fixture";

const chromium = await findChromium();
const parentId = "11111111-1111-4111-8111-111111111111";

describe("the work label of a question the page's instruction names", () => {
  it("prints only where the instruction does not already ask for the work", async () => {
    const template = workbookTemplate();
    const book = { ...INSTRUCTED_WORK_BOOK, pages: [INSTRUCTED_WORK_WORDS, INSTRUCTED_WORK_CHALLENGE] };
    for (const page of book.pages) {
      const html = template.page(page, { qr: "", qrUrl: "" }, book)!;
      expect(html).toContain("Show your work under questions 1, 2 and 3.");
      expect(html).not.toMatch(/<span class="lab">Show your work<\/span>/);
      const u9: DraftPage = { ...page, content: { ...(page.content as DayContent), level: 9 } };
      const early = template.page(u9, { qr: "", qrUrl: "" }, { ...book, levels: [9], pages: [u9] })!;
      expect(early).toContain("Show your work under questions 1, 2 and 3.");
      expect(early).not.toMatch(/<span class="lab">Show your work<\/span>/);
    }
  });
});

describe.skipIf(!chromium)("instructed work spaces in Chromium", () => {
  it("print no repeated label, and a Challenge card's work space is white under its shaded question", async () => {
    const template = workbookTemplate(await fixedTemplateFonts());
    const draft = { ...INSTRUCTED_WORK_BOOK, pages: [INSTRUCTED_WORK_WORDS, INSTRUCTED_WORK_CHALLENGE] };
    const result = await renderWorkbook({ draft, parentId, template, engine: chromiumPrintEngine() });
    expect(result.status === "failed" ? result.problems.map((p) => `page ${p.page}: ${p.reason}`) : []).toEqual([]);
    if (result.status !== "rendered") return;
    for (const page of result.workbook.pages) {
      const png = result.files.find((f) => f.path === page.image!.path)!.bytes;
      const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const pixel = (x: number, y: number) => { const at = (Math.round(y) * info.width + Math.round(x)) * 3; return [data[at], data[at + 1], data[at + 2]]; };
      for (const q of page.questions) {
        const work = q.regions!.find((r) => r.kind === "work")!.box!;
        for (let x = work.x + 4; x < work.x + work.width - 4; x += 3) {
          for (let y = work.y + 2; y < work.y + Math.min(60, work.height - 2); y += 3) expect(pixel(x, y), `page ${page.number} question ${q.number}`).toEqual([255, 255, 255]);
        }
        if (page.type === "challenge") expect(pixel(q.box!.x + q.box!.width - 30, q.box!.y + 20)).toEqual([244, 242, 240]);
      }
    }
  }, 120_000);

  it("keep every card and work space the size the label and the shaded card had", async () => {
    const template = workbookTemplate(await fixedTemplateFonts());
    const at = (level: number) => [INSTRUCTED_WORK_WORDS, INSTRUCTED_WORK_CHALLENGE].map((p) => ({ ...p, number: p.number + level * 100, content: { ...(p.content as DayContent), level } }));
    const result = await renderWorkbook({ draft: { ...INSTRUCTED_WORK_BOOK, pages: [...at(16), ...at(15)] }, parentId, template, engine: chromiumPrintEngine() });
    expect(result.status === "failed" ? result.problems.map((p) => `page ${p.page}: ${p.reason}`) : []).toEqual([]);
    if (result.status !== "rendered") return;
    const geometry = (number: number) => result.workbook.pages.find((p) => p.number === number)!.questions.map((q) => ({ number: q.number, card: q.box, regions: q.regions }));
    for (const page of [INSTRUCTED_WORK_WORDS, INSTRUCTED_WORK_CHALLENGE]) expect(geometry(page.number + 1600)).toEqual(geometry(page.number + 1500));
  }, 120_000);
});
