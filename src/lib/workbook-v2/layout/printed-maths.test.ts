import { expect, it } from "vitest";
import { checkPdf } from "../checks/pdf";
import { readPdf } from "../checks/pdf-file";
import { placeTexts } from "../checks/texts";
import type { Ink, PageModel } from "../contract";
import { openRenderer } from "../render/typst";
import { pagesPdf } from "../testing/fake-pdf";
import { reportedTexts } from "../testing/fake-typesetter";
import { goodPages } from "../testing/sample";
import { skipTypstTests, testAssets } from "../testing/typst";
import { printedMathPages } from "./printed-maths";

function pageWith(text: string): PageModel {
  const [page] = goodPages();
  const ink: Ink = { kind: "text", rect: { x: 130, y: 120, w: 380, h: 28 }, role: "example-maths", align: "left", text };
  return { ...page, regions: [{
    id: "example", role: "example", rect: ink.rect, item: null, part: null, ink: [ink],
  }] };
}

it.each(["x^2", "sqrt(9)"])("refuses %s even when the PDF and page model agree", (text) => {
  const pages = [pageWith("2 + 2"), { ...pageWith(text), page: 382 }];
  const placed = placeTexts(pages, reportedTexts(pages));
  const pdf = pagesPdf(pages);
  expect(checkPdf(pages, placed, pdf)).toEqual([]);
  expect(checkPdf(pages, placed, pdf, { typesetMath: true }))
    .toEqual([expect.stringMatching(/^Page 382: the PDF text layer prints raw math/)]);
});

it("keeps the variable outside its fractional coefficient", () => {
  const [page] = printedMathPages([pageWith("(1/2x)^2")]);
  expect(page.regions[0].ink[0]).toMatchObject({
    kind: "math",
    notation: {
      kind: "power",
      base: { kind: "group", body: { kind: "row", items: [
        { kind: "frac", form: "inline", num: { kind: "num", text: "1" }, den: { kind: "num", text: "2" } },
        { kind: "var", name: "x" },
      ] } },
    },
  });
});

it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("prints textbook powers and roots from legacy working", async () => {
  const pages = printedMathPages([pageWith("(y^4)/(y^7) = 1/y^3"), pageWith("Simplify sqrt(9) = 3")]);
  const renderer = await openRenderer(testAssets());
  const drawn = await renderer.render(pages);
  expect(checkPdf(pages, placeTexts(pages, drawn.texts), drawn.pdf)).toEqual([]);
  const pdf = readPdf(drawn.pdf);
  if (typeof pdf === "string") throw new Error(pdf);
  const text = pdf.map(page => page.ink.flatMap(mark => mark.kind === "text" ? [mark.text] : []).join(""));
  expect(text[0]).toContain("4");
  expect(text[1]).toContain("√");
  expect(text.join(" ")).not.toMatch(/\^|sqrt\s*\(/);
});
