import { describe, expect, it } from "vitest";
import { planBook } from "../build/build-book";
import { readPdf, type PdfInk } from "../checks/pdf-file";
import type { Rect } from "../contract";
import book from "../fixtures/book.json";
import snapshot from "../fixtures/snapshot.json";
import { skipTypstTests, testAssets } from "../testing/typst";
import { openRenderer } from "./typst";

const LEVELS = ["3", "4", "5", "6", "7", "8"];
const SHARED_REGIONS = ["heading", "instruction", "example", "label", "question", "footer"] as const;
const PDF_TOLERANCE = 0.01;

function inside(rect: Rect, x: number, y: number, right: number, bottom: number): boolean {
  return x >= rect.x - PDF_TOLERANCE && y >= rect.y - PDF_TOLERANCE &&
    right <= rect.x + rect.w + PDF_TOLERANCE && bottom <= rect.y + rect.h + PDF_TOLERANCE;
}

function sharedInk(ink: PdfInk, rect: Rect): boolean {
  if (ink.kind === "text") return inside(rect, ink.x, ink.y, ink.x + ink.w, ink.y);
  if (ink.kind === "line") return inside(rect, Math.min(ink.from.x, ink.to.x), Math.min(ink.from.y, ink.to.y),
    Math.max(ink.from.x, ink.to.x), Math.max(ink.from.y, ink.to.y));
  return inside(rect, ink.rect.x, ink.rect.y, ink.rect.x + ink.rect.w, ink.rect.y + ink.rect.h);
}

function examplePage(level: string) {
  // The same question form and page template at each level isolate the shared print styles.
  const data = structuredClone(snapshot);
  data.id = `shared-print-level-${level}`;
  data.level = { id: `level-${level}`, name: level };
  data.topics[0].code = `${level}-1`;
  data.sheets[0].front.template = "example-columns-2x3";
  data.sheets[0].front.rows[1].items = 2;
  // One authored Solution for every level: Level 3 keeps the existing publisher's choice of worked question
  // ("Level 3 publisher scope", 2026-12-14), and this test compares style, not which question each level works.
  Object.assign(data.sheets[0].front, { authoredExample: { equation: "23 × 4 = 92", explanation: "Multiply the ones, then the tens." } });
  const plan = planBook({ snapshot: data, book });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return plan.pages[0];
}

describe.skipIf(skipTypstTests())("the shared worksheet style", () => {
  it("prints the same numbering, Solution panel, fonts, header and footer from Level 3 through Level 8", async () => {
    const renderer = await openRenderer(testAssets());
    const signatures = [];
    for (const level of LEVELS) {
      const page = examplePage(level);
      expect(page.levelName).toBe(level);
      const output = await renderer.render([page]);
      const pdf = readPdf(output.pdf);
      if (typeof pdf === "string") throw new Error(pdf);
      const signature = SHARED_REGIONS.map(role => {
        const regions = page.regions.filter(region => region.role === role);
        expect(regions.length, `Level ${level} ${role} regions`).toBeGreaterThan(0);
        return regions.map(region => {
          const marks = pdf[0].ink.filter(ink => sharedInk(ink, region.rect));
          expect(marks.length, `Level ${level} printed ${role}`).toBeGreaterThan(0);
          if (role === "example") {
            expect(marks.some(ink => ink.kind === "outline")).toBe(true);
            expect(marks.filter(ink => ink.kind === "text").map(ink => ink.text).join("")).toContain("Solution");
          }
          // The topic code changes. Preserve its font and geometry in the comparison.
          return marks.map(ink => role === "heading" && ink.kind === "text" && sharedInk(ink, region.ink[0].rect)
            ? { ...ink, text: "" } : ink);
        });
      });
      signatures.push({ level, signature });
    }
    const [reference, ...otherLevels] = signatures;
    for (const { level, signature } of otherLevels) {
      expect(signature, `Level ${level} shared print style`).toEqual(reference.signature);
    }
  }, 30_000);
});
