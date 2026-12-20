import { expect, it } from "vitest";
import { checkPdf } from "../checks/pdf";
import { readPdf } from "../checks/pdf-file";
import { checkFit } from "../checks/fit";
import { placeTexts } from "../checks/texts";
import { notationToken, tokenText, wordToken, type Ink, type PageModel } from "../contract";
import { openRenderer } from "../render/typst";
import { pagesPdf } from "../testing/fake-pdf";
import { reportedTexts } from "../testing/fake-typesetter";
import { goodPages } from "../testing/sample";
import { skipTypstTests, testAssets } from "../testing/typst";
import { PRINTED_ROLES } from "../type-roles";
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

it("keeps a printed story amount and unit in one token", () => {
  const page = pageWith("7");
  const base = page.regions[0];
  const words = "They travel 10 km/h and then use 25 g of clay.";
  const question = { ...base, role: "question" as const, ink: [{
    kind: "flow" as const, role: PRINTED_ROLES.story, rect: base.rect, tokens: words.split(" ").map(wordToken),
  }] };
  const [printed] = printedMathPages([{ ...page, printSymbols: true, regions: [question] }]);
  const flow = printed.regions[0].ink[0];
  if (flow.kind !== "flow") throw new Error("Expected story text");
  expect(flow.tokens.map(tokenText)).toEqual(["They", "travel", "10\u00a0km/h", "and", "then", "use", "25\u00a0g", "of", "clay."]);
  expect(printedMathPages([{ ...page, regions: [question] }])[0].regions[0].ink).toEqual(question.ink);
});

it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("wraps a raised expression with its entire area unit", async () => {
  const page = pageWith("7");
  const base = page.regions[0];
  const rect = { ...base.rect, w: 186, h: 56 };
  const expression = notationToken({ kind: "power", base: { kind: "var", name: "x" }, exponent: { kind: "num", text: "2" } });
  const question = { ...base, rect, role: "question" as const, ink: [{
    kind: "flow" as const, rect, role: PRINTED_ROLES.story,
    tokens: [..."The rectangle has an area of".split(" ").map(wordToken), expression, wordToken("square"), wordToken("centimetres.")],
  }] };
  const pages = printedMathPages([{ ...page, printSymbols: true, regions: [question] }]);
  const renderer = await openRenderer(testAssets());
  const drawn = await renderer.render(pages);
  const placed = placeTexts(pages, drawn.texts);
  expect(placed.problems).toEqual([]);
  expect(checkFit(placed)).toEqual([]);
  const pieces = placed.flows[0].pieces;
  expect(pieces.at(-1)?.text).toBe("square\u00a0centimetres.");
  expect(pieces.at(-1)?.drawn.start.y).toBe(pieces.at(-2)?.drawn.start.y);
  expect(pieces.at(-2)?.drawn.start.y).toBeGreaterThan(pieces.at(-3)!.drawn.start.y);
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

it("prints true minus signs in symbolic sentences and story flows", () => {
  const original = pageWith("At x = -5, simplify 3x^2 - 3x.");
  const sample = original.regions[0];
  const story = "A cube-shaped box has a change of -5 g.";
  const question = { ...sample, role: "question" as const, ink: [{
    kind: "flow" as const, role: PRINTED_ROLES.story, rect: sample.rect, tokens: story.split(" ").map(wordToken),
  }] };
  const note = { ...question, role: "note" as const, ink: [{
    ...question.ink[0], tokens: ["Factor", "2x(x+5)-5(x+5)."].map(wordToken),
  }] };
  const [page] = printedMathPages([{ ...original, printSymbols: true, regions: [sample, question, note] }]);
  expect(printedMathPages([{ ...original, regions: [note] }])[0].regions[0]).toEqual(note);
  const joined = page.regions.map(region => region.ink.map(ink => ink.kind === "flow"
    ? ink.tokens.map(tokenText).join(" ") : ink.kind === "text" ? ink.text : "").join(""));
  expect(joined[0]).toContain("−5");
  expect(joined[0]).toContain(" − 3x");
  expect(joined[1]).toBe("A cube-shaped box has a change of −5\u00a0g.");
  expect(joined[2]).toBe("Factor 2x(x+5)−5(x+5).");
  const [worked] = printedMathPages([{ ...pageWith("Subtract: -y-z = -1."), printSymbols: true }]);
  expect(worked.regions[0].ink[0]).toMatchObject({ text: "Subtract: −y−z = −1." });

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
