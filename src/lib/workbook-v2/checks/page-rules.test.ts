import { describe, expect, it } from "vitest";
import { contentLeft, mathToken, notationToken, wordToken, type BookItem, type FlowToken, type Ink, type PageModel, type Region, type RegionRole } from "../contract";
import { divisionBook, exampleSheetBook, factsBook, goodBook, inventedBook, placesBook, shortFactsBook, type GoodBook } from "../testing/sample";
import { checkPage } from "./page-rules";
import { pageCoverageProblems } from "./page-coverage";
import { planBook } from "../build/build-book";
import carrySnapshot from "../fixtures/snapshot.json";
import carryRequest from "../fixtures/book.json";

const find = (page: PageModel, role: RegionRole, index = 0): Region => {
  const region = page.regions.filter((r) => r.role === role)[index];
  if (!region) throw new Error(`no ${role} ${index}`);
  return region;
};
const move = (region: Region, dx: number, dy: number) => {
  region.rect = { ...region.rect, x: region.rect.x + dx, y: region.rect.y + dy };
  region.ink = region.ink.map((i): Ink => ({ ...i, rect: { ...i.rect, x: i.rect.x + dx, y: i.rect.y + dy } }));
};
const sayInstead = (region: Region, text: string) => {
  region.ink = region.ink.map((i): Ink => (i.kind === "text" ? { ...i, text } : i));
};
const remove = (page: PageModel, role: RegionRole) => { page.regions = page.regions.filter((r) => r.role !== role); };
const problemsOf = (book: GoodBook, index = 0) => checkPage(book.pages[index], book.items);

it("the pages of the example book break no rule", () => {
  const book = goodBook();
  expect(book.pages.flatMap((p) => checkPage(p, book.items))).toEqual([]);
});

it("full-page checks count questions and writing areas rather than headings or empty slots", () => {
  const { pages: [full], items } = goodBook();
  expect(checkPage(full, items, true)).toEqual([]);
  const leftTop = new Set(full.regions.filter(region => region.role === "slot").filter(region => region.rect.x === 112).slice(0, 2).map(region => region.item));
  const page = { ...full, regions: full.regions.filter(region => region.item === null || leftTop.has(region.item)) };
  const problems = checkPage(page, items.filter(item => leftTop.has(item.id)), true);
  expect(problems).toContain(`Page ${page.page}: the questions leave a large unused side margin.`);
  expect(problems).toContain(`Page ${page.page}: the questions leave a large unused band above or below the work.`);
});

it("compact stacked fractions can leave the right quarter open while reaching the left and lower quarters", () => {
  const { pages: [page] } = goodBook();
  const left = contentLeft(page.side);
  const slots = page.regions.filter((region) => region.role === "slot").slice(0, 2);
  const answers = page.regions.filter((region) => region.role === "answer").slice(0, 2).map((region, i) => ({
    ...region, rect: { x: left + 60, y: 120 + 510 * i, w: 60, h: 34 },
  }));
  const compact = { ...page, template: "book-guided-fractions", regions: [...slots, ...answers] };
  expect(pageCoverageProblems(compact)).toEqual([]);
  expect(pageCoverageProblems({ ...compact, template: "guided-fractions-1x6" })).toEqual([
    "the questions leave a large unused side margin",
  ]);
  for (const answer of answers) move(answer, 170, 0);
  move(answers[1], 0, -300);
  expect(pageCoverageProblems(compact)).toEqual([
    "the questions leave a large unused side margin",
    "the questions leave a large unused band above or below the work",
  ]);
});

it("rejects a facts page that leaves the other half unused", () => {
  const { pages: [full], items } = factsBook();
  const firstColumn = new Set(items.filter((item) => item.id.startsWith(`${full.id}/`)).slice(0, 10).map((item) => item.id));
  const page = { ...full, regions: full.regions.filter((region) => region.item === null || firstColumn.has(region.item)) };
  expect(checkPage(page, items.filter((item) => firstColumn.has(item.id)))).toEqual([
    `Page ${page.page}: the facts leave a large unused side margin.`,
  ]);
});

const FACT_GRIDS = ["facts-2x10", "facts-2x10-open", "facts-2x8", "facts-2x8-open", "example-facts-2x7", "example-facts-2x7-open", "example-facts-2x6", "example-facts-2x6-open"];

it.each(FACT_GRIDS)("rejects a page of %s with its two facts in one column", (template) => {
  const { pages: [page], items } = shortFactsBook(template);
  expect(checkPage(page, items)).toEqual([]);
  // The second fact goes from the top of the right column to the row below the first one.
  const [first, second] = page.regions.filter((r) => r.role === "slot");
  const [dx, dy] = [first.rect.x - second.rect.x, first.rect.y + first.rect.h - second.rect.y];
  for (const region of page.regions.filter((r) => r.item === second.item)) move(region, dx, dy);
  expect(checkPage(page, items)).toEqual([`Page ${page.page}: the facts leave a large unused side margin.`]);
});

describe("a page that breaks a rule", () => {
  it.each<[string, (p: PageModel) => unknown, RegExp]>([
    ["an answer area in the spine zone", (p) => move(find(p, "answer"), -60, 0), /"answer-1" enters the spine zone/],
    // A blank slot and reach may enter the spine zone, and still keep 0.5 inch from the edge of the paper.
    ["a blank slot and reach that run to the edge of the paper", (p) => { for (const role of ["slot", "reach"] as const) { const g = find(p, role); g.rect = { ...g.rect, x: 20, w: g.rect.x + g.rect.w - 20 }; } }, /"slot-1" enters the 0\.5 inch outer margin[\s\S]*"reach-1" enters the 0\.5 inch outer margin|"reach-1" enters the 0\.5 inch outer margin[\s\S]*"slot-1" enters the 0\.5 inch outer margin/],
    ["a scan mark, which the approved page does not have", (p) => { p.regions.push({ id: `${p.id}/mark-tl`, role: "scan-mark", rect: { x: 112, y: 34.5, w: 13.5, h: 13.5 }, item: null, part: null, ink: [] }); }, /the page prints 1 scan marks, and the approved page has none/],
    ["a work area in the outer margin", (p) => move(find(p, "work", 1), 29, 0), /"work-2" enters the 0.5 inch outer margin/],
    ["a heading in the top margin", (p) => move(find(p, "heading"), 0, -5), /"heading" enters the 0.5 inch outer margin/],
    ["a QR code in the bottom margin", (p) => move(find(p, "qr"), 0, 2), /"qr" enters the 0.5 inch outer margin/],
    ["two answer areas on top of each other", (p) => { find(p, "answer", 2).rect = { ...find(p, "answer").rect }; }, /"answer-1" and "answer-3" overlap/],
    ["a heading over the instruction", (p) => move(find(p, "instruction"), 0, -10), /"heading" and "instruction" overlap/],
    ["a footer over the QR code", (p) => { const g = find(p, "footer"); g.rect = { ...g.rect, x: 380 }; }, /"footer" and "qr" overlap|"qr" and "footer" overlap/],
    ["two slots on top of each other", (p) => move(find(p, "slot", 2), 0, -20), /"slot-1" and "slot-3" overlap/],
    ["a slot over the instruction", (p) => move(find(p, "slot"), 0, -35), /"slot-1" and "instruction" overlap|"instruction" and "slot-1" overlap/],
    ["a part outside its slot", (p) => move(find(p, "label"), 0, -16), /"label-1" is not inside "slot-1"/],
    ["ink outside its rectangle", (p) => { const i = find(p, "question").ink[0]; i.rect = { ...i.rect, y: i.rect.y - 5 }; }, /ink of "question-1" is outside it/],
    ["a work area inside a reach", (p) => move(find(p, "work"), -10, 0), /"work-1" enters the reach "reach-1"/],
    ["a question inside a reach", (p) => move(find(p, "question"), 0, 4), /"question-1" enters the reach "reach-1"/],
    ["a reach that is too small on the right", (p) => { const g = find(p, "reach"); g.rect = { ...g.rect, w: g.rect.w - 1 }; }, /"reach-1" does not leave enough space on the right of "answer-1"/],
    ["a reach that is too small on the left", (p) => { const g = find(p, "reach"); g.rect = { ...g.rect, x: g.rect.x + 1, w: g.rect.w - 1 }; }, /"reach-1" does not leave enough space on the left of "answer-1"/],
    ["a reach that is too small above", (p) => { const g = find(p, "reach"); g.rect = { ...g.rect, y: g.rect.y + 1, h: g.rect.h - 1 }; }, /"reach-1" does not leave enough space above "answer-1"/],
    ["a reach that is too small below", (p) => { const g = find(p, "reach"); g.rect = { ...g.rect, h: g.rect.h - 1 }; }, /"reach-1" does not leave enough space below "answer-1"/],
    ["an answer area out of its column", (p) => { move(find(p, "answer", 2), 3, 0); move(find(p, "reach", 2), 3, 0); }, /3 answer columns/],
    ["an answer area of another width", (p) => { const g = find(p, "answer", 2); g.rect = { ...g.rect, w: 70 }; }, /"answer-3" is 70 by 40 points and needs 72 by 40/],
    ["an answer area that is too low", (p) => { const g = find(p, "answer"); g.rect = { ...g.rect, h: 39 }; }, /"answer-1" is 80.21 by 39 points and needs 72 by 40/],
    ["an answer area far from its question", (p) => { move(find(p, "answer"), 0, 8); move(find(p, "reach"), 0, 8); move(find(p, "question"), 0, -14); }, /"answer-1" is not directly below its question/],
    ["an answer area with no question above it", (p) => { p.regions = p.regions.filter((g) => g.id !== find(p, "question").id); }, /question 1 has no "question" rectangle/],
    ["no work area", (p) => remove(p, "work"), /question 1 has no "work" rectangle/],
    ["a question that prints other numbers", (p) => { const i = find(p, "question").ink[0]; if (i.kind === "text") i.text = i.text === "1" ? "2" : "1"; }, /question 1 prints/],
    ["a question number that is wrong", (p) => sayInstead(find(p, "label"), "9"), /question 1 has the label "9"/],
    ["a printed answer", (p) => { const g = find(p, "answer"); g.ink.push({ kind: "text", rect: g.rect, role: "instruction", text: "72", align: "center" }); }, /"answer-1" must be empty/],
    ["a character that the fonts do not hold", (p) => sayInstead(find(p, "label"), "二"), /"label-1" has the text "二", which the fonts cannot print/],
    ["a fraction sign that is not in the list", (p) => { p.topicTitle = "Adding ⅓"; sayInstead(find(p, "heading"), "3-20 · Adding ⅓"); }, /"heading" has the text "3-20 · Adding ⅓", which the fonts cannot print/],
    ["a digit over another digit", (p) => { const { ink } = find(p, "question"); ink[0].rect = { ...ink[1].rect }; }, /the text ".*" of "question-1" is over other ink/],
    ["a digit over the line", (p) => { const { ink } = find(p, "question"); ink[4].rect = { ...ink[4].rect, y: ink[3].rect.y }; }, /the text ".*" of "question-1" is over other ink/],
    ["no heading", (p) => remove(p, "heading"), /there must be one heading, not 0/],
    ["a heading with no topic code", (p) => { find(p, "heading").ink.shift(); }, /the heading must be "3-20 Multiplying 2 digits by 1 digit"/],
    ["a heading at the bottom", (p) => { const g = find(p, "heading"); g.rect = { ...g.rect, y: 668 }; }, /the heading must be above/],
    ["an empty instruction", (p) => { p.instruction = " "; sayInstead(find(p, "instruction"), " "); }, /the instruction must contain text in "instruction" at/],
    ["no instruction", (p) => remove(p, "instruction"), /there must be one instruction, not 0/],
    ["a long instruction", (p) => { p.instruction = "x".repeat(81); sayInstead(find(p, "instruction"), p.instruction); }, /the instruction has 81 characters and the limit is 80/],
    ["an instruction on two lines", (p) => { const g = find(p, "instruction"); g.rect = { ...g.rect, h: 26 }; }, /the instruction must be one line/],
    ["an instruction below a question", (p) => { const g = find(p, "instruction"); g.rect = { ...g.rect, y: 670 }; }, /the instruction must be above/],
    ["no footer", (p) => remove(p, "footer"), /there must be one footer, not 0/],
    ["a footer with the level, which the approved page does not print", (p) => sayInstead(find(p, "footer"), "Level 3 · Page 381"), /the footer must be "Page 381" and it is "Level 3 · Page 381"/],
    ["a repeated sheet with no attempt mark", (p) => { p.attempt = 2; }, /the footer must be "Page 381 · #2" and it is "Page 381"/],
    ["a first attempt with an attempt mark", (p) => sayInstead(find(p, "footer"), "Page 381 · #1"), /the footer must be "Page 381" and it is "Page 381 · #1"/],
    ["the mark of another attempt", (p) => { p.attempt = 3; sayInstead(find(p, "footer"), "Page 381 · #2"); }, /the footer must be "Page 381 · #3"/],
    ["a footer at the top", (p) => { const g = find(p, "footer"); g.rect = { ...g.rect, y: 20 }; }, /the footer must be below/],
    ["an even page number on a front", (p) => { p.page = 382; sayInstead(find(p, "footer"), "Page 382"); }, /a front page must have an odd number/],
    ["no QR code", (p) => remove(p, "qr"), /there must be one qr, not 0/],
    ["a QR code in the inner corner", (p) => move(find(p, "qr"), -380, 0), /the QR code must be in the bottom right corner/],
    ["a QR code at the top", (p) => move(find(p, "qr"), 0, -600), /the QR code must be in the bottom right corner/],
    ["a QR code that is too small", (p) => { const g = find(p, "qr"); g.rect = { x: g.rect.x + 15, y: g.rect.y + 15, w: 42.6, h: 42.6 }; }, /the QR code is smaller than 0.6 inch/],
    ["a QR module in the quiet zone", (p) => { const qr = find(p, "qr"); const first = qr.ink[0]; qr.ink.push({ ...first, rect: { ...first.rect, x: qr.rect.x } }); }, /ink enters the quiet zone of "qr" at/],
    ["a QR row of another height", (p) => { const row = find(p, "qr").ink[1]; row.rect = { ...row.rect, h: row.rect.h + 0.5 }; }, /"qr" at .* must print rows of equal-sized QR modules/],
    ["a QR code with no squares", (p) => { find(p, "qr").ink = []; }, /the QR code has no squares/],
    ["coloured ink", (p) => { const [ink] = find(p, "answer").ink; if (ink.kind === "outline") ink.color = "red"; }, /"answer-1" has ink that is not black/],
    ["a text in a role that is not in the type table", (p) => { const [ink] = find(p, "instruction").ink; if (ink.kind === "text") Object.assign(ink, { role: "caption-14" }); }, /"instruction" has the text "[^"]+" in the role "caption-14", which is not in the type table/],
    ["a template page of another size", (p) => { p.size = { w: 595, h: 842 }; }, /the paper must be 612 by 792 points/],
  ])("%s", (_name, breakPage, problem) => {
    const book = goodBook();
    const [front] = book.pages;
    breakPage(front);
    const problems = problemsOf(book);
    expect(problems.join("\n")).toMatch(problem);
    expect(problems.every((p) => p.startsWith("Page 38"))).toBe(true);
  });

  it.each<[string, (p: PageModel) => unknown, RegExp]>([
    ["content in the spine zone, which is on the right", (p) => move(find(p, "work", 1), 1, 0), /"work-2" enters the spine zone/],
    ["a blank reach that runs to the edge of the paper on the spine side", (p) => { const g = p.regions.filter((r) => r.role === "reach").sort((a, b) => b.rect.x + b.rect.w - (a.rect.x + a.rect.w))[0]; g.rect = { ...g.rect, w: 600 - g.rect.x }; }, /"reach-\d+" enters the 0\.5 inch outer margin/],
    ["content in the outer margin, which is on the left", (p) => move(find(p, "label"), -33, 0), /"label-1" enters the 0.5 inch outer margin/],
    ["a QR code in the bottom right corner", (p) => move(find(p, "qr"), 380, 0), /the QR code must be in the bottom left corner/],
    ["an odd page number", (p) => { p.page = 383; }, /a back page must have an even number/],
  ])("on the back: %s", (_name, breakPage, problem) => {
    const book = goodBook();
    breakPage(book.pages[1]);
    expect(problemsOf(book, 1).join("\n")).toMatch(problem);
  });
});

it("lets a blank slot and reach enter the spine zone while they keep 0.5 inch from the edge of the paper", () => {
  const book = goodBook();
  const [front] = book.pages;
  for (const role of ["slot", "reach"] as const) { const g = find(front, role); g.rect = { ...g.rect, x: 40, w: g.rect.x + g.rect.w - 40 }; }
  expect(problemsOf(book).filter((p) => /"(slot|reach)-1" enters/.test(p))).toEqual([]);
});

describe("a question with blanks", () => {
  // Page 8 has four sequences, and the first one has three blanks. Page 6 has a blank inside each line, page 1 one at the end.
  const good = factsBook();
  type Change = (page: PageModel, items: GoodBook["items"]) => unknown;
  const problemsAfter = (index: number, change: Change): string => {
    const { pages, items } = structuredClone(good);
    change(pages[index], items.filter((i) => i.id.startsWith(`${pages[index].id}/`)));
    return checkPage(pages[index], items).join("\n");
  };
  const named = (page: PageModel, name: string): Region => {
    const found = page.regions.find((r) => r.id.endsWith(`/${name}`));
    if (!found) throw new Error(`no ${name}`);
    return found;
  };
  const drop = (page: PageModel, name: string) => { page.regions = page.regions.filter((r) => !r.id.endsWith(`/${name}`)); };
  const exchange = (page: PageModel, one: string, two: string) => {
    const [a, b] = [named(page, one), named(page, two)];
    [a.rect, b.rect, a.ink, b.ink] = [b.rect, a.rect, b.ink, a.ink];
  };
  const write = (region: Region, text: string) => region.ink.push({ kind: "text", rect: region.rect, role: "body-large", text, align: "center" });

  it("breaks no rule on any page of the example book of facts, with full sides", () => {
    expect(good.pages.flatMap((p) => checkPage(p, good.items))).toEqual([]);
    expect(good.pages.map((p) => [p.template, p.regions.filter((r) => r.role === "slot").length])).toEqual([
      ["facts-2x10", 20], ["facts-2x10", 20], ["facts-2x10", 20], ["facts-2x10", 20], ["sums-1x10", 10], ["blanks-1x10", 10], ["blanks-1x10", 10], ["sequences-2x2", 4], ["sequences-2x1", 2], ["sequences-2x1", 2],
    ]);
    expect(good.items.find((i) => i.id === `${good.pages[7].id}/1`)?.answer.parts.map((p) => p.name)).toEqual(["blank-1", "blank-2", "blank-3"]);
  });

  it.each<[string, number, Change, RegExp]>([
    ["a part with no answer area", 7, (p) => drop(p, "answer-1-blank-2"), /question 1 has no "answer" rectangle for the part "blank-2"/],
    ["a part with no reach", 7, (p) => drop(p, "reach-1-blank-2"), /question 1 has no "reach" rectangle for the part "blank-2"/],
    ["two parts with one area", 7, (p) => { named(p, "answer-1-blank-2").rect = { ...named(p, "answer-1-blank-1").rect }; }, /"answer-1-blank-1" and "answer-1-blank-2" overlap/],
    ["two areas for one part", 7, (p) => { named(p, "answer-1-blank-2").part = "blank-1"; }, /question 1 has 2 "answer" rectangles for the part "blank-1"/],
    ["areas in another order than the parts", 7, (p) => { exchange(p, "answer-1-blank-1", "answer-1-blank-2"); exchange(p, "reach-1-blank-1", "reach-1-blank-2"); }, /"answer-1-blank-2" must come after "answer-1-blank-1"/],
    ["parts in another order than the blanks", 7, (_p, items) => items[0].answer.parts.reverse(), /question 1 has the blanks blank-1, blank-2, blank-3 and the answer parts blank-3, blank-2, blank-1/],
    ["a part too many", 7, (_p, items) => items[0].answer.parts.push({ name: "blank-4", kind: "whole-number", value: "5" }), /question 1 has no "answer" rectangle for the part "blank-4"/],
    ["two parts with one name", 7, (_p, items) => { items[0].answer.parts[1].name = "blank-1"; }, /question 1 has two answer parts with one name/],
    ["no part", 0, (_p, items) => { items[0].answer.parts = []; }, /question 1 has no answer part/],
    ["an area of no part", 7, (p) => { named(p, "answer-1-blank-2").part = null; }, /"answer-1-blank-2" belongs to no answer part/],
    ["a whole answer of no question", 7, (p) => p.regions.push({ id: `${p.id}/answer-9`, role: "answer", rect: { x: 300, y: 702, w: 72, h: 20 }, item: null, part: "ghost", ink: [] }), /"answer-9" belongs to no question of this page/],
    ["a reach of no question", 7, (p) => p.regions.push({ id: `${p.id}/reach-9`, role: "reach", rect: { x: 300, y: 702, w: 72, h: 20 }, item: null, part: "ghost", ink: [] }), /"reach-9" belongs to no question of this page/],
    ["a label of no question", 7, (p) => { named(p, "label-1").item = null; }, /"label-1" belongs to no question of this page/],
    ["a work area of a question on another page", 7, (p) => { const label = named(p, "label-1"); p.regions.push({ ...label, id: `${p.id}/work-1`, role: "work", item: "x", ink: [], rect: { x: 300, y: 702, w: 72, h: 20 } }); }, /"work-1" belongs to no question of this page/],
    ["a footer that belongs to a question", 7, (p, items) => { named(p, "footer").item = items[0].id; }, /"footer" must belong to no question/],
    ["a heading with a part", 7, (p) => { named(p, "heading").part = "answer"; }, /"heading" must belong to no question/],
    ["an area with the id of another page", 7, (p) => { const area = named(p, "answer-1-blank-2"); area.id = `foreign/${area.id}`; }, /"foreign\/[^"]*\/answer-1-blank-2" must be named "missing-numbers\/1\/back\/answer-1-blank-2"/],
    ["a label with the id of another page", 7, (p) => { named(p, "label-1").id = "other/label-1"; }, /"other\/label-1" must be named "missing-numbers\/1\/back\/label-1"/],
    ["a heading with the id of another page", 7, (p) => { named(p, "heading").id = "other/heading"; }, /"other\/heading" must be named "missing-numbers\/1\/back\/heading"/],
    ["an answer area with no outline", 7, (p) => { named(p, "answer-1-blank-2").ink = []; }, /"answer-1-blank-2" must have one outline, which is its rectangle/],
    ["an answer area of a line with no outline", 0, (p) => { named(p, "answer-1").ink = []; }, /"answer-1" must have one outline, which is its rectangle/],
    ["an answer area with two outlines", 5, (p) => { const { ink } = named(p, "answer-1"); ink.push(structuredClone(ink[0])); }, /"answer-1" must have one outline, which is its rectangle/],
    ["an outline that is smaller than its area", 5, (p) => { const [line] = named(p, "answer-1").ink; line.rect = { ...line.rect, w: line.rect.w - 2 }; }, /"answer-1" must have one outline, which is its rectangle/],
    ["a thin outline", 5, (p) => { const [line] = named(p, "answer-1").ink; if (line.kind === "outline") line.width = 0.1; }, /"answer-1" must have one outline, which is its rectangle/],
    ["an outline with square corners", 5, (p) => { const [line] = named(p, "answer-1").ink; if (line.kind === "outline") delete line.radius; }, /"answer-1" must have one outline, which is its rectangle with round corners of 3 points/],
    ["an area of a part that is not there", 7, (p) => { named(p, "reach-1-blank-2").part = "quotient"; }, /"reach-1-blank-2" belongs to the answer part "quotient"/],
    ["a question with a part", 7, (p) => { named(p, "question-1").part = "blank-1"; }, /"question-1" belongs to the answer part "blank-1"/],
    ["an area with the name of another part", 7, (p) => { const area = named(p, "answer-1-blank-2"); area.id = area.id.replace("blank-2", "blank-9"); }, /answer-1-blank-9" must be named "missing-numbers\/1\/back\/answer-1-blank-2"/],
    ["an area whose name does not say its part", 7, (p) => { const area = named(p, "answer-1-blank-2"); area.id = area.id.replace("-blank-2", ""); }, /\/answer-1" must be named "missing-numbers\/1\/back\/answer-1-blank-2"/],
    ["two rectangles with one name", 7, (p) => { named(p, "answer-1-blank-2").id = named(p, "answer-1-blank-1").id; }, /two rectangles are named "answer-1-blank-1"/],
    ["an answer area in the reach of another blank", 7, (p) => { const area = named(p, "answer-1-blank-2"); area.rect = { ...area.rect, y: area.rect.y - 12 }; }, /"answer-1-blank-2" enters the reach "reach-1-blank-1"/],
    ["a reach over another reach", 7, (p) => { const reach = named(p, "reach-1-blank-1"); reach.rect = { ...reach.rect, h: reach.rect.h + 2 }; }, /"reach-1-blank-\d" enters the reach "reach-1-blank-\d"/],
    ["a term over a reach", 7, (p) => { const term = named(p, "question-1").ink.find((i) => i.kind === "text" && i.text === "10"); if (term) term.rect = { ...term.rect, y: term.rect.y + 20 }; }, /"question-1" enters the reach "reach-1-blank-1"|"question-1" and "answer-1-blank-1" overlap/],
    ["a number over a reach inside a line", 5, (p) => { const { ink } = named(p, "question-1"); ink[1].rect = { ...ink[1].rect, x: ink[1].rect.x + 4 }; }, /"question-1" enters the reach "reach-1"/],
    ["an answer in a blank", 7, (p) => write(named(p, "answer-1-blank-2"), "20"), /"answer-1-blank-2" must be empty/],
    ["an answer in the blank of a line", 5, (p) => write(named(p, "answer-1"), "1"), /"answer-1" must be empty/],
    ["an answer area that is too small for its own part", 7, (_p, items) => { items[0].answer.parts[1].value = "123456"; }, /"answer-1-blank-2" is 72 by 40 points and needs 100\.8 by 40/],
    ["a reach that is too small", 5, (p) => { const reach = named(p, "reach-1"); reach.rect = { ...reach.rect, w: reach.rect.w - 1 }; }, /"reach-1" does not leave enough space on the right of "answer-1"/],
    ["an answer area below its line", 0, (p) => { for (const name of ["answer-1", "reach-1"]) move(named(p, name), 0, 30); }, /"answer-1" is not in the line of its question/],
    ["an answer area far after its line", 0, (p) => { const question = named(p, "question-1"); question.rect = { ...question.rect, w: question.rect.w - 20 }; question.ink = question.ink.slice(0, 3); }, /"answer-1" is not in the line of its question/],
    ["an answer area before its line", 0, (p) => { const [question, answer] = [named(p, "question-1"), named(p, "answer-1")]; question.rect = { ...question.rect, x: answer.rect.x + answer.rect.w + 4, w: 10 }; question.ink = []; }, /"answer-1" is not in the line of its question/],
    ["three columns of blanks", 7, (p) => { for (const name of ["answer-1-blank-3", "reach-1-blank-3"]) move(named(p, name), 5, 0); }, /there are 3 answer columns and the limit is 2\. The extra column starts at "answer-1-blank-3" at \(/],
    ["a question that prints another sign", 0, (p) => { const ink = named(p, "question-1").ink[1]; if (ink.kind === "text") ink.text = "+"; }, /question 1 prints "5\+1=" and must print "5×1="/],
    ["a blank that the face does not have", 0, (_p, items) => { items[0].face = { kind: "equation", tokens: [{ text: "5" }, { text: "×" }, { text: "1" }, { text: "=" }] }; }, /question 1 has the blanks  and the answer parts answer/],
    ["one answer part named like two blanks joined with a comma", 7, (_p, items) => { items[0].answer.parts = [{ name: "blank-1,blank-2,blank-3", kind: "whole-number", value: "15" }]; }, /question 1 has the blanks blank-1, blank-2, blank-3 and the answer parts blank-1,blank-2,blank-3/],
    ["a work area on a question worked in the head", 0, (p) => { const slot = named(p, "slot-1"); p.regions.push({ id: `${p.id}/work-1`, role: "work", rect: { x: slot.rect.x + 2, y: slot.rect.y + 2, w: 10, h: 10 }, item: slot.item, part: null, ink: [] }); }, /question 1 is worked in the head and must have no "work" rectangle/],
  ])("%s", (_name, index, change, problem) => {
    expect(problemsAfter(index, change)).toMatch(problem);
  });

  it("is the same in a stack: one outline, which is the rectangle of the area", () => {
    const book = goodBook();
    find(book.pages[0], "answer").ink = [];
    expect(problemsOf(book)).toEqual(['Page 381: "answer-1" must have one outline, which is its rectangle with round corners of 3 points.']);
  });

  it("is the same in a stack: one area with the name of no other part", () => {
    const book = goodBook();
    find(book.pages[0], "answer").part = "quotient";
    expect(problemsOf(book).join("\n")).toMatch(/question 1 has no "answer" rectangle for the part "answer"[^]*"answer-1" belongs to the answer part "quotient"/);
  });
});

describe("flow text on a page", () => {
  const problemsWith = (tokens: FlowToken[], overOther = false): string => {
    const book = goodBook();
    const question = find(book.pages[0], "question");
    const { rect } = question;
    const ink: Ink = { kind: "flow", rect: { ...rect, h: 20 }, role: "body-large", tokens };
    question.ink = overOther ? [...question.ink, ink] : [ink];
    return problemsOf(book).join("\n");
  };

  it("with good tokens breaks only the rules that this question prints something else", () => {
    expect(problemsWith([wordToken("Mia"), wordToken("hand-woven"), mathToken("12 - 5")])).toMatch(/^Page 381: question 1 prints "Mia hand-woven 12 - 5" and must print "[^"]*"\.\n(Page 381: question 1 must print [^\n]*\n)+Page 381: question 1 prints flow text that its face does not have there\.$/);
  });

  it.each<[string, FlowToken[], RegExp]>([
    ["a character that the fonts do not hold", [wordToken("二")], /"question-1" has the text "二", which the fonts cannot print/],
    ["a word that is split in another place", [{ kind: "word", pieces: ["wo", "ven"] }], /"question-1" has the token "woven", which may not be split like that/],
    ["a word that is not split after its hyphen", [{ kind: "word", pieces: ["hand-woven"] }], /the token "hand-woven", which may not be split like that/],
    ["a word with a space", [wordToken("two words")], /the token "two words", which may not be split like that/],
    ["math in two pieces", [{ kind: "math", pieces: ["5 +", " 5"] }], /the token "5 \+ 5", which may not be split like that/],
    ["math with a space at its end", [mathToken("5 + ")], /the token "5 \+ ", which may not be split like that/],
    ["an empty word", [wordToken("")], /the token "", which may not be split like that/],
    ["a token with no piece", [{ kind: "math", pieces: [] }], /the token "", which may not be split like that/],
    ["no token", [], /"question-1" has flow text with no token/],
  ])("%s is a problem", (_name, tokens, problem) => expect(problemsWith(tokens)).toMatch(problem));

  it("over other ink is a problem", () => expect(problemsWith([wordToken("Mia")], true)).toMatch(/the text "Mia" of "question-1" is over other ink/));

  it("compares notation with the text of the question, and wants only the words round it in the text fonts", () => {
    const told = problemsWith([wordToken("Mia"), notationToken({ kind: "frac", form: "stacked", num: { kind: "num", text: "1" }, den: { kind: "num", text: "2" } })]);
    expect(told).toMatch(/question 1 prints "Mia 1⁄2" and must print/);
    expect(told).not.toMatch(/cannot print/);
  });
});

describe("a question in a bracket", () => {
  // Page 7 has brackets with a remainder and two lines of work, page 5 facts, page 14 six lines of work.
  const good = divisionBook();
  const named = (page: PageModel, name: string): Region => {
    const found = page.regions.find((r) => r.id.endsWith(`/${name}`));
    if (!found) throw new Error(`no ${name}`);
    return found;
  };
  const problemsAfter = (number: number, change: (page: PageModel, items: GoodBook["items"]) => unknown): string => {
    const page = structuredClone(good.pages[number - 1]);
    const items = structuredClone(good.items.filter((i) => i.id.startsWith(`${page.id}/`)));
    change(page, items);
    return checkPage(page, items).join("\n");
  };
  /** The texts of the question: R, the number outside, the sign and the digits inside. */
  const textAt = (page: PageModel, index: number) => {
    const ink = named(page, "question-1").ink.filter((i) => i.kind === "text")[index];
    if (ink?.kind !== "text") throw new Error("no text");
    return ink;
  };
  const both = (page: PageModel, part: string, dx: number, dy: number) => ["answer", "reach"].forEach((role) => move(named(page, `${role}-1-${part}`), dx, dy));

  it("breaks no rule on any page of the example book of divisions, with full sides", () => {
    expect(good.pages.flatMap((p) => checkPage(p, good.items))).toEqual([]);
    const sides = (page: PageModel) => `${page.template} ${page.regions.filter((r) => r.role === "slot").length}`;
    expect(good.pages.filter((p) => p.side === "front").map(sides)).toEqual(["facts-2x10 20", "remainders-1x10 10", "brackets-2x6 12", "brackets-1x4 4", "brackets-2x4 8", "brackets-2x3 6", "brackets-1x3 3", "facts-2x8 16"]);
    expect(good.pages.filter((p) => p.side === "back").map(sides)).toEqual(["facts-2x10 20", "remainders-1x10 10", "brackets-1x4 4", "brackets-2x6 12", "brackets-2x3 6", "brackets-2x4 8", "brackets-1x3 3", "facts-2x8 16"]);
  });

  it("has its areas in one or two columns and in one line, and a work area with room for its lines", () => {
    for (const [i, columns] of [[2, 2], [4, 2], [6, 2], [8, 2], [10, 2], [12, 2]]) expect(new Set(good.pages[i].regions.filter((r) => r.role === "answer").map((r) => r.rect.x)).size).toBe(columns);
    expect(good.pages[4].regions.filter((r) => r.role === "work")).toEqual([]);
    for (const page of [good.pages[12], good.pages[13]]) for (const { rect } of page.regions.filter((r) => r.role === "work")) expect(rect.h).toBeGreaterThanOrEqual(6 * 18);
  });

  it.each<[string, number, (page: PageModel, items: GoodBook["items"]) => unknown, RegExp]>([
    ["no work area", 7, (p) => { p.regions = p.regions.filter((r) => !r.id.endsWith("/work-1")); }, /question 1 has no "work" rectangle/],
    ["two work areas", 7, (p) => p.regions.push({ ...named(p, "work-1") }), /question 1 has 2 "work" rectangles/],
    ["a work area that is too low for its lines", 7, (p) => { const w = named(p, "work-1"); w.rect = { ...w.rect, h: 35 }; }, /"work-1" is 35 points high and 2 lines of work need 36/],
    ["a work area that is too low for six lines", 14, (p) => { const w = named(p, "work-3"); w.rect = { ...w.rect, h: 107 }; }, /"work-3" is 107 points high and 6 lines of work need 108/],
    ["a work area of one point", 7, (p) => { const w = named(p, "work-1"); w.rect = { ...w.rect, w: 1 }; }, /"work-1" does not stand below all digits of its question/],
    ["a work area that starts after the first digit", 7, (p) => { const w = named(p, "work-1"); w.rect = { ...w.rect, x: textAt(p, 2).rect.x + 1, w: 200 }; }, /"work-1" does not stand below all digits of its question/],
    ["a work area that ends before the last digit", 14, (p) => { const w = named(p, "work-3"); w.rect = { ...w.rect, w: 100 }; }, /"work-3" does not stand below all digits of its question/],
    ["a work area far below the question", 7, (p) => { const w = named(p, "work-1"); w.rect = { ...w.rect, y: w.rect.y + 25, h: 36 }; }, /"work-1" is not below its question/],
    ["a work area beside the question", 7, (p) => { const w = named(p, "work-1"); w.rect = { x: 400, y: w.rect.y - 60, w: 80, h: 60 }; }, /"work-1" is not below its question/],
    ["a work area in a reach", 7, (p) => { const w = named(p, "work-1"); w.rect = { ...w.rect, y: w.rect.y - 70 }; }, /"work-1" enters the reach "reach-1-quotient"/],
    ["ink in the work area", 7, (p) => named(p, "work-1").ink.push({ kind: "fill", rect: named(p, "work-1").rect, color: "black" }), /"work-1" must be empty/],
    ["a digit that is not below its area", 7, (p) => { const t = textAt(p, 4); t.rect = { ...t.rect, x: t.rect.x + 60 }; }, /question 1 must print "\d" at \([\d., ]+, 24 by 28\)/],
    ["a digit left of its area", 7, (p) => { const t = textAt(p, 3); t.rect = { ...t.rect, x: t.rect.x - 5 }; }, /question 1 must print "\d" at \([\d., ]+, 24 by 28\)/],
    ["an area far above the number", 7, (p) => [3, 4].forEach((i) => { const t = textAt(p, i); t.rect = { ...t.rect, y: t.rect.y + 13 }; }), /question 1 must print "\d" at \([\d., ]+, 24 by 28\)/],
    ["more digits inside than stand below the area", 7, (_p, [item]) => { if (item.face.kind === "bracket") item.face.inside = "1234"; }, /"answer-1-quotient" is not directly above the number in its bracket/],
    ["the area of the remainder in another line", 7, (p) => both(p, "remainder", 0, 4), /"answer-1-remainder" is not in the line of "answer-1-quotient"/],
    ["the areas in the other order", 7, (p) => { const [a, b] = ["answer-1-quotient", "answer-1-remainder"].map((n) => named(p, n)); [a.rect, b.rect] = [b.rect, a.rect]; }, /"answer-1-remainder" must come after "answer-1-quotient"/],
    ["no area of the remainder", 7, (p) => { p.regions = p.regions.filter((r) => !r.id.endsWith("/answer-1-remainder")); }, /question 1 has no "answer" rectangle for the part "remainder"/],
    ["the letter R in a reach", 7, (p) => { const t = textAt(p, 0); t.rect = { ...t.rect, x: t.rect.x - 12 }; }, /"question-1" enters the reach "reach-1-quotient"/],
    ["no letter R", 7, (p) => { textAt(p, 0).text = " "; }, /question 1 prints " \d\)\d\d" and must print "R\d\)\d\d"/],
    ["another sign", 7, (p) => { textAt(p, 2).text = "("; }, /and must print "R\d\)\d\d"/],
    ["two digits exchanged", 7, (p) => { const [a, b] = [textAt(p, 3), textAt(p, 4)]; a.text = `${a.text}${b.text}`; b.text = "1"; }, /question 1 prints/],
    ["blanks that are not the parts", 7, (_p, [item]) => { item.answer.parts.reverse(); }, /question 1 has the blanks quotient, remainder and the answer parts remainder, quotient/],
    ["a face that has no remainder", 7, (_p, [item]) => { if (item.face.kind === "bracket") item.face.above.length = 1; }, /has the blanks quotient and the answer parts quotient, remainder/],
    ["a third column of areas", 7, (p) => both(p, "remainder", 6, 0), /3 answer columns/],
    ["an area that is too narrow", 5, (p) => { const a = named(p, "answer-1"); a.rect = { ...a.rect, w: 71 }; }, /"answer-1" is 71 by 40 points and needs 72 by 40/],
  ])("%s stops the page", (_name, number, change, problem) => expect(problemsAfter(number, change)).toMatch(problem));

  it("needs no work area when it is worked in the head", () => {
    expect(problemsAfter(5, (p, [item]) => { if (item.face.kind === "bracket") item.face.workLines = 1; })).toMatch(/question 1 has no "work" rectangle/);
  });
});

describe("a question of fields", () => {
  // Page 1 has questions of 2 rows, page 3 of 3 rows and page 4 of 4 rows, two of them below another one.
  const good = placesBook();
  const named = (page: PageModel, name: string): Region => {
    const found = page.regions.find((r) => r.id.endsWith(`/${name}`));
    if (!found) throw new Error(`no ${name}`);
    return found;
  };
  const problemsAfter = (number: number, change: (page: PageModel, items: GoodBook["items"]) => unknown): string => {
    const page = structuredClone(good.pages[number - 1]);
    const items = structuredClone(good.items.filter((i) => i.id.startsWith(`${page.id}/`)));
    change(page, items);
    return checkPage(page, items).join("\n");
  };
  /** The prompt is the first text of a question, then the label of each row. */
  const textAt = (page: PageModel, name: string, index: number) => {
    const ink = named(page, name).ink.filter((i) => i.kind === "text")[index];
    if (ink?.kind !== "text") throw new Error("no text");
    return ink;
  };
  const both = (page: PageModel, part: string, dx: number, dy: number) => ["answer", "reach"].forEach((role) => move(named(page, `${role}-1-${part}`), dx, dy));
  const face = (items: GoodBook["items"], number = 1) => {
    const found = items.find((i) => i.number === number)?.face;
    if (found?.kind !== "fields") throw new Error("no fields");
    return found;
  };

  it("breaks no rule on any page of the example book of place value, with full sides", () => {
    expect(good.pages.flatMap((p) => checkPage(p, good.items))).toEqual([]);
    expect(good.pages.map((p) => `${p.template} ${p.regions.filter((r) => r.role === "slot").length}`)).toEqual(["places-2x3 6", "places-2x3 6", "places-2x2 4", "places-2x2 4"]);
  });

  it.each<[string, number, (page: PageModel, items: GoodBook["items"]) => unknown, RegExp]>([
    ["an empty label", 1, (p, items) => { face(items).rows[0].label = ""; textAt(p, "question-1", 1).text = ""; }, /question 1 has an empty label in the row of "tens"/],
    ["a label of spaces", 1, (p, items) => { face(items).rows[1].label = "  "; textAt(p, "question-1", 2).text = "  "; }, /question 1 has an empty label in the row of "ones"/],
    ["an empty prompt", 1, (p, items) => { face(items).prompt = ""; textAt(p, "question-1", 0).text = ""; }, /question 1 has an empty prompt/],
    ["a label of another row", 3, (p) => { const [a, b] = [textAt(p, "question-1", 1), textAt(p, "question-1", 2)]; [a.text, b.text] = [b.text, a.text]; }, /question 1 prints "\d+tenshundredsones" and must print "\d+hundredstensones"/],
    ["a label that the face does not have", 1, (p) => { textAt(p, "question-1", 1).text = "ten"; }, /question 1 prints "\d+tenones" and must print "\d+tensones"/],
    ["a label in the reach", 1, (p) => { const t = textAt(p, "question-1", 1); t.rect = { ...t.rect, w: t.rect.w + 6 }; }, /"question-1" enters the reach "reach-1-tens"/],
    ["a label in another line than its area", 1, (p) => { const t = textAt(p, "question-1", 2); t.rect = { ...t.rect, y: t.rect.y + 4 }; }, /question 1 must print "ones" at/],
    ["a prompt far above the rows", 1, (p) => { const t = textAt(p, "question-1", 0); t.rect = { ...t.rect, y: t.rect.y - 4 }; }, /question 1 must print "\d+" at/],
    ["no line above a question below another one", 4, (p) => { const q = named(p, "question-3"); q.ink = q.ink.filter((i) => i.kind !== "fill"); }, /question 3 must print a line at/],
    ["a line above the first question", 4, (p) => { const q = named(p, "question-1"); q.ink.unshift({ kind: "fill", rect: { ...q.rect, h: 1.2 }, color: "black" }); }, /question 1 prints a line that its face does not have there/],
    ["the areas in the other order", 3, (p) => { const [a, b] = ["answer-1-hundreds", "answer-1-tens"].map((n) => named(p, n)); [a.rect, b.rect] = [b.rect, a.rect]; }, /"answer-1-tens" must come after "answer-1-hundreds"/],
    ["blanks that are not the parts", 3, (_p, [item]) => { item.answer.parts.reverse(); }, /question 1 has the blanks hundreds, tens, ones and the answer parts ones, tens, hundreds/],
    ["no area of a row", 4, (p) => { p.regions = p.regions.filter((r) => !r.id.endsWith("/answer-1-ones")); }, /question 1 has no "answer" rectangle for the part "ones"/],
    ["an area below its question", 1, (p) => both(p, "ones", 0, 60), /"answer-1-ones" is not in the line of its question/],
    ["a third column of areas", 1, (p) => both(p, "ones", -6, 0), /3 answer columns/],
    ["an area that is too narrow", 4, (p) => { const a = named(p, "answer-1-thousands"); a.rect = { ...a.rect, w: 71 }; }, /"answer-1-thousands" is 71 by 40 points and needs 72 by 40/],
    ["an area that is too low", 2, (p) => { const a = named(p, "answer-2-ones"); a.rect = { ...a.rect, h: 39 }; }, /"answer-2-ones" is 72 by 39 points and needs 72 by 40/],
    ["a reach that is too small on the left", 3, (p) => { const g = named(p, "reach-1-tens"); g.rect = { ...g.rect, x: g.rect.x + 1, w: g.rect.w - 1 }; }, /"reach-1-tens" does not leave enough space on the left of "answer-1-tens"/],
    ["a label that the fonts cannot print", 1, (p, items) => { face(items).rows[0].label = "tens✓"; textAt(p, "question-1", 1).text = "tens✓"; }, /"question-1" has the text "tens✓", which the fonts cannot print/],
    ["a label in another role", 1, (p) => { textAt(p, "question-1", 1).role = "small-body"; }, /question 1 must print "tens" at/],
    ["a label that is aligned to the left", 1, (p) => { textAt(p, "question-1", 1).align = "left"; }, /question 1 must print "tens" at/],
    ["a prompt that is aligned to the right", 1, (p) => { textAt(p, "question-1", 0).align = "right"; }, /question 1 must print "\d+" at/],
  ])("%s stops the page", (_name, number, change, problem) => expect(problemsAfter(number, change)).toMatch(problem));
});

describe("a bar model", () => {
  // Page 3 has 2 or 3 bars, then 4 to 6; page 4 has 2 to 4 bars, then 5 or 6.
  const good = inventedBook();
  const named = (page: PageModel, name: string): Region => {
    const found = page.regions.find((r) => r.id.endsWith(`/${name}`));
    if (!found) throw new Error(`no ${name}`);
    return found;
  };
  const problemsAfter = (number: number, change: (page: PageModel, items: GoodBook["items"]) => unknown): string => {
    const page = structuredClone(good.pages[number - 1]);
    const items = structuredClone(good.items.filter((i) => i.id.startsWith(`${page.id}/`)));
    change(page, items);
    return checkPage(page, items).join("\n");
  };
  const face = (items: GoodBook["items"], number = 1) => {
    const found = items.find((i) => i.number === number)?.face;
    if (found?.kind !== "figure") throw new Error("no figure");
    return found;
  };
  const inkOf = (page: PageModel, kind: Ink["kind"], index: number, name = "question-1") => {
    const ink = named(page, name).ink.filter((i) => i.kind === kind)[index];
    if (!ink) throw new Error(`no ${kind} ${index}`);
    return ink;
  };
  const textAt = (page: PageModel, index: number) => {
    const ink = inkOf(page, "text", index);
    if (ink.kind !== "text") throw new Error("no text");
    return ink;
  };
  const bars = (items: GoodBook["items"]) => face(items).figure.parts.length;

  it("breaks no rule on any page of the invented book, with full sides of one answer column", () => {
    expect(good.pages.flatMap((p) => checkPage(p, good.items))).toEqual([]);
    expect(good.pages.slice(2).map((p) => `${p.template} ${p.regions.filter((r) => r.role === "slot").length} ${new Set(p.regions.filter((r) => r.role === "answer").map((r) => r.rect.x)).size}`)).toEqual(["figures-1x4 4 1", "figures-1x4 4 1", "stories-1x3 3 1", "stories-1x3 3 1"]);
  });

  it.each<[string, number, (page: PageModel, items: GoodBook["items"]) => unknown, RegExp]>([
    ["an empty part", 3, (p, items) => { face(items).figure.parts[0] = ""; textAt(p, 0).text = ""; }, /question 1 has an empty part in bar 1/],
    ["a part of spaces", 3, (p, items) => { face(items).figure.parts[1] = "  "; textAt(p, 1).text = "  "; }, /question 1 has an empty part in bar 2/],
    ["an empty label of the total", 3, (p, items) => { const f = face(items); textAt(p, f.figure.parts.length).text = ""; f.figure.totalLabel = ""; }, /question 1 has an empty label of the total/],
    ["an empty prompt", 3, (p, items) => { const f = face(items); textAt(p, f.figure.parts.length + 1).text = ""; f.prompt = ""; }, /question 1 has an empty prompt/],
    ["a figure with no bar", 3, (p, items) => { const f = face(items); const q = named(p, "question-1"); q.ink = q.ink.slice(2 * f.figure.parts.length); f.figure.parts = []; }, /question 1 has a figure with no bar/],
    ["a bar that is wider than the others", 3, (p) => { const [one, two] = [inkOf(p, "outline", 0), inkOf(p, "outline", 1)]; one.rect = { ...one.rect, w: one.rect.w + 4 }; two.rect = { ...two.rect, x: two.rect.x + 4, w: two.rect.w - 4 }; }, /question 1 must print an outline at/],
    ["a bar with no outline", 3, (p) => { const q = named(p, "question-1"); q.ink = q.ink.filter((i) => i !== inkOf(p, "outline", 0)); }, /question 1 must print an outline at/],
    ["a bar too many", 4, (p) => { const q = named(p, "question-1"); const bar = inkOf(p, "outline", 0); q.ink.push({ ...bar, rect: { ...bar.rect, y: bar.rect.y + 0 } }); }, /question 1 prints an outline that its face does not have there/],
    ["a part in another bar", 3, (p, items) => { const t = textAt(p, 0); const w = 288 / bars(items); t.rect = { ...t.rect, x: t.rect.x + w }; }, /question 1 must print "\d+" at|over other ink/],
    ["a part on the border of its bar", 3, (p) => { const t = textAt(p, 0); t.rect = { ...t.rect, x: t.rect.x - 4, w: t.rect.w + 4 }; }, /the text "\d+" of "question-1" is over other ink/],
    ["a part at the left of its bar", 3, (p) => { textAt(p, 0).align = "left"; }, /question 1 must print "\d+" at/],
    ["no tick at the left end of the bracket", 3, (p) => { const q = named(p, "question-1"); q.ink = q.ink.filter((i) => i !== inkOf(p, "fill", 0)); }, /question 1 must print a line at/],
    ["a bracket line that is too short", 3, (p) => { const l = inkOf(p, "fill", 2); l.rect = { ...l.rect, w: l.rect.w - 10 }; }, /question 1 must print a line at/],
    ["a bracket that touches the bars", 3, (p) => { for (const i of [0, 1, 2]) { const l = inkOf(p, "fill", i); l.rect = { ...l.rect, y: l.rect.y - 4 }; } }, /question 1 must print a line at/],
    ["the label of the total at the left", 3, (p, items) => { const t = textAt(p, bars(items)); t.rect = { ...t.rect, x: t.rect.x - 100 }; }, /question 1 must print "\?" at/],
    ["the prompt at the left", 3, (p, items) => { textAt(p, bars(items) + 1).align = "left"; }, /question 1 must print "Total =" at/],
    ["the prompt in the reach", 3, (p, items) => { const t = textAt(p, bars(items) + 1); t.rect = { ...t.rect, w: t.rect.w + 6 }; }, /"question-1" enters the reach "reach-1"|must print "Total =" at/],
    ["the bars in the line of the total", 3, (p, items) => { for (let i = 0; i < bars(items); i++) { const [o, t] = [inkOf(p, "outline", i), textAt(p, i)]; o.rect = { ...o.rect, y: o.rect.y + 50 }; t.rect = { ...t.rect, y: t.rect.y + 50 }; } }, /question 1 must print an outline at/],
    ["an area that is too narrow", 3, (p) => { const a = named(p, "answer-1"); a.rect = { ...a.rect, w: 71 }; a.ink = [{ ...a.ink[0], rect: a.rect }]; }, /"answer-1" is 71 by 40 points and needs 72 by 40/],
    ["an area out of the column of the others", 3, (p) => { for (const n of ["answer-2", "reach-2"]) move(named(p, n), -6, 0); }, /there are 2 answer columns and the limit is 1\. The extra column starts at "answer-2" at \(/],
    ["a whole question shifted left into a second answer column", 3, (p) => { for (const n of ["answer-2", "reach-2", "question-2"]) move(named(p, n), -8, 0); }, /there are 2 answer columns and the limit is 1/],
    ["a work area on a bar model", 3, (p) => { const slot = named(p, "slot-1"); p.regions.push({ id: `${p.id}/work-1`, role: "work", rect: { x: slot.rect.x + 2, y: slot.rect.y + 2, w: 10, h: 10 }, item: slot.item, part: null, ink: [] }); }, /question 1 is worked in the head and must have no "work" rectangle/],
    ["a bar part containing the row separator", 3, (p, items) => { face(items).figure.parts[0] = "19 | 19"; textAt(p, 0).text = "19 | 19"; }, /question 1 has "\|" in bar 1/],
    ["a total label containing the row separator", 3, (p, items) => { const f = face(items); f.figure.totalLabel = "? | ?"; textAt(p, f.figure.parts.length).text = "? | ?"; }, /question 1 has "\|" in the label of the total/],
    ["a prompt containing the row separator", 3, (p, items) => { const f = face(items); f.prompt = "Total | ="; textAt(p, f.figure.parts.length + 1).text = "Total | ="; }, /question 1 has "\|" in the prompt/],
    ["a label of the question beside the total", 3, (p) => move(named(p, "label-1"), 0, 60), /question 1: its label is at/],
    ["a part that the fonts cannot print", 3, (p, items) => { face(items).figure.parts[0] = "1✓"; textAt(p, 0).text = "1✓"; }, /"question-1" has the text "1✓", which the fonts cannot print/],
  ])("%s stops the page", (_name, number, change, problem) => expect(problemsAfter(number, change)).toMatch(problem));
});

describe("a word problem", () => {
  // Pages 5 and 6 of the invented book: three word problems a side.
  const good = inventedBook();
  const problemsAfter = (number: 5 | 6, change: (page: PageModel, items: GoodBook["items"]) => unknown): string => {
    const page = structuredClone(good.pages[number - 1]);
    const items = structuredClone(good.items.filter((i) => i.id.startsWith(`${page.id}/`)));
    change(page, items);
    return checkPage(page, items).join("\n");
  };
  const named = (page: PageModel, name: string): Region => page.regions.find((r) => r.id.endsWith(`/${name}`))!;
  const flowOf = (page: PageModel, name = "question-1") => named(page, name).ink.find((i): i is Extract<Ink, { kind: "flow" }> => i.kind === "flow")!;
  const unitOf = (page: PageModel) => named(page, "question-1").ink.find((i): i is Extract<Ink, { kind: "text" }> => i.kind === "text")!;
  const story = (items: GoodBook["items"]) => {
    const face = items.find((i) => i.number === 1)?.face;
    if (face?.kind !== "story") throw new Error("no story");
    return face;
  };

  it("breaks no rule on either side", () => {
    expect([5, 6].map((n) => problemsAfter(n as 5 | 6, () => {}))).toEqual(["", ""]);
  });

  it.each<[string, 5 | 6, (page: PageModel, items: GoodBook["items"]) => unknown, RegExp]>([
    ["a work area that is too low", 5, (p) => { const w = named(p, "work-1"); w.rect = { ...w.rect, h: 80 }; }, /^Page 385: "work-1" is 229\.39 by 80 points and needs 220 by 88\.$/m],
    ["a work area that is too narrow", 6, (p) => { const w = named(p, "work-2"); w.rect = { ...w.rect, w: 200 }; }, /^Page 386: "work-2" is 200 by 88 points and needs 220 by 88\.$/m],
    ["no work area", 5, (p) => { p.regions = p.regions.filter((r) => !r.id.endsWith("/work-1")); }, /^Page 385: question 1 has no "work" rectangle\.$/m],
    ["a work area that starts in the text", 5, (p) => { const w = named(p, "work-1"); w.rect = { ...w.rect, y: w.rect.y - 10 }; }, /"question-1" and "work-1" overlap[^]*"work-1" is not below the text of its question/],
    ["ink of the question in its work area", 5, (p) => { const w = named(p, "work-1"); named(p, "question-1").ink.push({ kind: "fill", rect: { x: w.rect.x + 10, y: w.rect.y + 10, w: 4, h: 4 }, color: "black" }); }, /"question-1" and "work-1" overlap[^]*question 1 prints a line that its face does not have there/],
    ["ink in the work area itself", 5, (p) => { const w = named(p, "work-1"); w.ink = [{ kind: "fill", rect: { ...w.rect, w: 2, h: 2 }, color: "black" }]; }, /"work-1" must be empty/],
    ["a work area in the reach of the answer area", 5, (p) => { const w = named(p, "work-1"); w.rect = { ...w.rect, w: 250 }; }, /"work-1" enters the reach "reach-1"/],
    ["a second column of answer areas", 6, (p) => { for (const name of ["answer-2", "reach-2"]) move(named(p, name), -30, 0); }, /there are 2 answer columns and the limit is 1/],
    ["a unit in another place", 5, (p) => { const u = unitOf(p); u.rect = { ...u.rect, y: u.rect.y + 6 }; }, /^Page 385: question 1 must print "muffins" at \(474\.49, 219\.5, 79\.51 by 51\)\.$/m],
    ["a unit that is not the unit of the face", 5, (p) => { unitOf(p).text = "boxes"; }, /question 1 prints ".*boxes" and must print ".*muffins"/],
    ["an empty unit", 5, (p, items) => { story(items).unit = " "; unitOf(p).text = " "; }, /^Page 385: question 1 has an empty unit\.$/m],
    ["no text", 5, (p, items) => { story(items).tokens = []; flowOf(p).tokens = []; }, /"question-1" has flow text with no token[^]*question 1 has no text/],
    ["a word that is split in its middle", 5, (p, items) => { for (const tokens of [story(items).tokens, flowOf(p).tokens]) tokens[0] = { kind: "word", pieces: ["Th", "ere"] }; }, /"question-1" has the token "There", which may not be split like that/],
    ["a text that is not the text of the face", 5, (p) => { flowOf(p).tokens[0] = wordToken("Where"); }, /question 1 prints "Where .*" and must print "There .*"[^]*question 1 must print its flow text at/],
    ["a text in another role", 5, (p) => { flowOf(p).role = "small-body"; }, /^Page 385: question 1 must print its flow text at \(141\.6, 115\.43, 412\.4 by 91\.9\)\.$/m],
    ["a text that is moved down", 5, (p) => { const f = flowOf(p); f.rect = { ...f.rect, y: f.rect.y + 2 }; }, /question 1 must print its flow text at \(141\.6, 115\.43, 412\.4 by 91\.9\)/],
    ["a number that is not beside the first line", 6, (p) => move(named(p, "label-3"), 0, 4), /^Page 386: question 3: its label is at \(58, 516\.74, 29\.6 by 15\) and must be at \(58, 512\.74, 29\.6 by 15\)\.$/m],
  ])("%s stops the page", (_name, number, change, problem) => expect(problemsAfter(number, change)).toMatch(problem));
});

describe("the time log", () => {
  // Sheet 1 of the invented book starts a day; sheet 2 does not.
  const good = inventedBook();
  const [first, back, other] = good.pages;
  const log = (page: PageModel) => page.regions.find((r) => r.role === "capture");
  const problemsAfter = (page: PageModel, change: (page: PageModel) => unknown): string => {
    const changed = structuredClone(page);
    change(changed);
    return checkPage(changed, good.items).join("\n");
  };
  /** The printed texts of the time field: "Time", ":", "to" and ":". */
  const wordOf = (page: PageModel, index: number) => {
    const ink = log(page)!.ink.filter((i) => i.kind === "text")[index];
    if (ink?.kind !== "text") throw new Error("no text");
    return ink;
  };
  /**
   * The time log of the first page, put on another page with the names of that page. The heading line of that page then
   * ends before the time field, as on the first page.
   */
  const copyTo = (page: PageModel) => {
    const capture = first.captures[0];
    const id = `${page.id}/time-log`;
    page.captures = [{ ...structuredClone(capture), id }];
    page.regions.push({ ...structuredClone(log(first)!), id });
    const [heading, firstHeading] = [page, first].map((p) => p.regions.find((r) => r.role === "heading")!);
    heading.rect = { ...heading.rect, w: firstHeading.rect.w };
    heading.ink = heading.ink.map((ink, i) => (i === 1 ? { ...ink, rect: { ...ink.rect, w: firstHeading.ink[1].rect.w } } : ink));
  };

  it("is on the front page of the first sheet of a day only, on the line of the heading, with a start and a finish field round its colons", () => {
    expect(good.pages.map((p) => p.captures.length)).toEqual([1, 0, 0, 0, 1, 0]);
    const close = (n: number) => Math.round(n * 1000) / 1000;
    const rounded = (rect: { x: number; y: number; w: number; h: number }) => ({ x: close(rect.x), y: close(rect.y), w: close(rect.w), h: close(rect.h) });
    const [capture] = first.captures;
    expect(capture).toMatchObject({ id: `${first.id}/time-log`, kind: "time-log" });
    expect(rounded(capture.rect)).toEqual({ x: 378, y: 36, w: 176, h: 21.5 });
    expect(capture.fields.map((f) => [f.name, rounded(f.rect), rounded(f.reach)])).toEqual([
      ["start", { x: 403.6, y: 38, w: 56, h: 17.5 }, { x: 401.6, y: 36, w: 60, h: 21.5 }],
      ["finish", { x: 483.9, y: 38, w: 56, h: 17.5 }, { x: 481.9, y: 36, w: 60, h: 21.5 }],
    ]);
    expect(log(first)?.ink.map((i) => (i.kind === "text" ? i.text : i.kind))).toEqual(["Time", ":", "to", ":", "fill"]);
    expect(log(first)).toMatchObject({ id: `${first.id}/time-log`, role: "capture", item: null, part: null });
  });

  it("is never an answer: no item, no answer area and no answer column holds it", () => {
    const columns = (page: PageModel) => new Set(page.regions.filter((r) => r.role === "answer").map((r) => r.rect.x)).size;
    expect(columns(first)).toBe(columns(back));
    expect(JSON.stringify(good.items)).not.toMatch(/time-log|Start|Finish/);
    expect(first.regions.filter((r) => r.role === "answer" || r.role === "reach").some((r) => r.id.includes("time-log"))).toBe(false);
  });

  it.each<[string, PageModel, (p: PageModel) => unknown, RegExp]>([
    ["a time log on a back page", back, copyTo, /a back page has no time log/],
    ["a time log on a front page that does not start a day passes", other, copyTo, /^$/],
    ["two time logs", first, (p) => { p.captures.push({ ...p.captures[0], id: `${p.id}/time-log-2` }); }, /the page has 2 captures and may have one time log/],
    ["a capture of another kind", first, (p) => { (p.captures[0] as { kind: string }).kind = "score"; }, /the time log has the kind "score"/],
    ["a capture with another id", first, (p) => { p.captures[0].id = `${p.id}/times`; }, /the time log is named ".*\/times" and must be named ".*\/time-log"/],
    ["the fields in the other order", first, (p) => p.captures[0].fields.reverse(), /the time log has the fields finish, start and must have start, finish, in this order/],
    ["one field named start,finish in the spine zone", first, (p) => { p.captures[0].fields = [{ name: "start,finish", rect: { x: 10, y: 705, w: 72, h: 26 }, reach: { x: 5, y: 700, w: 82, h: 36 } }]; }, /the time log has the fields start,finish and must have start, finish, in this order[^]*the time log has the field "start" at \(10,/],
    ["no finish field", first, (p) => p.captures[0].fields.pop(), /the time log has the fields start and must have start, finish/],
    ["a colon that is not where its field is", first, (p) => { const c = wordOf(p, 1); c.rect = { ...c.rect, x: c.rect.x + 1 }; }, /the time log must print a text in the role "time-log" at the center in \(427\.1, 41\.63, 9 by 12\) saying ":"/],
    ["a capture that is not where the colon is", first, (p) => { const f = p.captures[0].fields[1]; f.rect = { ...f.rect, y: f.rect.y + 1 }; }, /the time log has the field "finish" at .* and it must be at \(483\.9, 38, 56 by 17\.5\)/],
    ["a reach that is too small", first, (p) => { const f = p.captures[0].fields[0]; f.reach = { ...f.reach, w: f.reach.w - 2 }; }, /the time log has the clear space of "start" at/],
    ["no rule", first, (p) => { log(p)!.ink = log(p)!.ink.filter((i) => i.kind !== "fill"); }, /the time log must print a line in \(378, 55\.5, 176 by 1\)/],
    ["a black rule", first, (p) => { log(p)!.ink = log(p)!.ink.map((i) => (i.kind === "fill" ? { ...i, color: "black" } : i)); }, /the time log prints its rule in "black", and the rule is grey/],
    ["the words in the other order", first, (p) => { const [a, b] = [wordOf(p, 0), wordOf(p, 2)]; [a.text, b.text] = [b.text, a.text]; }, /the time log must print a text in the role "time-log" at the left in \(378, 41\.63, 23 by 12\) saying "Time"/],
    ["the word rectangles swapped while keeping ink order", first, (p) => { const [a, b] = [wordOf(p, 0), wordOf(p, 2)]; [a.rect, b.rect] = [b.rect, a.rect]; }, /the time log must print a text in the role "time-log" at the left in \(378, 41\.63, 23 by 12\) saying "Time"/],
    ["a word in another role", first, (p) => { wordOf(p, 2).role = "instruction"; }, /the time log must print a text in the role "time-log" at the center in/],
    ["a word at the left", first, (p) => { wordOf(p, 2).align = "left"; }, /the time log must print a text in the role "time-log"/],
    ["a mark in a field", first, (p) => { log(p)!.ink.push({ kind: "fill", rect: { x: 420, y: 45, w: 4, h: 4 }, color: "black" }); }, /the time log prints a line that it does not have there/],
    ["a word in the clear space of a field", first, (p) => { const t = wordOf(p, 2); t.rect = { ...t.rect, x: t.rect.x - 12 }; }, /the time log must print a text in the role "time-log" at the center in \(468\.4, 41\.63, 12 by 12\) saying "to"/],
    ["a time log that is moved down into the questions", first, (p) => move(log(p)!, 0, 60), /the time log is at \(378, 96, 176 by 21\.5\) and must be at \(378, 36, 176 by 21\.5\)/],
    ["a time log in the spine zone", first, (p) => move(log(p)!, -280, 0), /"time-log" enters the spine zone/],
    ["a time log over the QR code", first, (p) => move(log(p)!, 0, 680), /"time-log" and "qr" overlap|"qr" and "time-log" overlap/],
    ["a time log with no capture", first, (p) => { p.captures = []; }, /time-log prints a capture that the page does not have/],
    ["a capture with no rectangle", first, (p) => { p.regions = p.regions.filter((r) => r.role !== "capture"); }, /the time log has no rectangle that prints it/],
    ["a time log that belongs to a question", first, (p) => { log(p)!.item = `${p.id}/1`; }, /"time-log" must belong to no question/],
  ])("%s", (name, page, change, problem) => {
    const found = problemsAfter(page, change);
    if (name.endsWith("passes")) expect(found).toBe("");
    else expect(found).toMatch(problem);
  });
});

describe("what a question prints", () => {
  // One question of each form of a face: the first one on each template, the forms with a blank in another place, and a
  // sequence that stands below another one.
  const books = [goodBook(), factsBook(), divisionBook(), placesBook(), inventedBook()];
  const formOf = ({ face }: BookItem) => (face.kind === "column" || face.kind === "story" ? face.kind : face.kind === "fields" ? "fields" : face.kind === "figure" ? `figure ${face.figure.parts.length < 4 ? "of few" : "of many"} bars` : `${face.kind} ${(face.kind === "bracket" ? face.above : face.tokens).map((t) => ("text" in t ? "t" : "_")).join("")}`);
  const linesOf = (page: PageModel, item: BookItem) => page.regions.find((r) => r.item === item.id && r.role === "question")!.ink.filter((i) => i.kind === "fill").length;
  const cases = new Map(books.flatMap(({ pages, items }) => pages.flatMap((page) => items.filter((i) => i.id.startsWith(`${page.id}/`)).map((item) => [`${page.template}, ${formOf(item)}, ${linesOf(page, item)} lines`, { page, item }] as const))).reverse());

  it("is looked at for each face, with and without its line", () => {
    const names = [...cases.keys()];
    expect(new Set([...cases.values()].map(({ item }) => item.face.kind))).toEqual(new Set(["column", "equation", "sequence", "bracket", "fields", "figure", "story"]));
    expect(names.filter((n) => n.startsWith("stories-1x3"))).toEqual(["stories-1x3, story, 0 lines"]);
    expect(names.filter((n) => n.startsWith("figures-1x4"))).toEqual(expect.arrayContaining(["figures-1x4, figure of few bars, 3 lines", "figures-1x4, figure of many bars, 3 lines"]));
    expect(names.filter((n) => n.startsWith("column") || n.startsWith("bracket")).every((n) => n.endsWith("1 lines"))).toBe(true);
    expect(["0 lines", "1 lines"].map((end) => names.some((n) => n.startsWith("sequences-2x2") && n.endsWith(end)))).toEqual([true, true]);
    expect(names).toEqual(expect.arrayContaining(["blanks-1x10, equation _tttt, 0 lines", "blanks-1x10, equation tt_tt, 0 lines", "remainders-1x10, equation tttt_t_, 0 lines", "brackets-1x3, bracket _t_, 1 lines", "brackets-2x6, bracket _, 1 lines",
      "places-2x3, fields, 0 lines", "places-2x3, fields, 1 lines", "places-2x2, fields, 0 lines", "places-2x2, fields, 1 lines"]));
  });

  /** Each change of one printed part. A change that leaves the part as it is gives null. */
  const CHANGES: readonly [string, (ink: Ink) => Ink | null][] = [
    ...([["right", 1, 0], ["left", -1, 0], ["down", 0, 1], ["up", 0, -1]] as const).map(([way, dx, dy]): [string, (ink: Ink) => Ink] => [`moved ${way}`, (ink) => ({ ...ink, rect: { ...ink.rect, x: ink.rect.x + dx, y: ink.rect.y + dy } })]),
    ["shorter on the right", (ink) => ({ ...ink, rect: { ...ink.rect, w: ink.rect.w - 1 } })],
    ["shorter on the left", (ink) => ({ ...ink, rect: { ...ink.rect, x: ink.rect.x + 1, w: ink.rect.w - 1 } })],
    ["thinner", (ink) => ({ ...ink, rect: { ...ink.rect, h: ink.rect.h - 0.6 } })],
    ["longer", (ink) => ({ ...ink, rect: { ...ink.rect, w: ink.rect.w + 1 } })],
    ...(["page-title", "small-body", "example-maths"] as const).map((role): [string, (ink: Ink) => Ink | null] => [`in the role "${role}"`, (ink) => (ink.kind === "text" && ink.role !== role ? { ...ink, role } : null)]),
    ["with a character less", (ink) => (ink.kind === "text" ? { ...ink, text: ink.text.slice(0, -1) } : null)],
    ["of another kind", (ink) => (ink.kind === "fill" ? { kind: "outline", rect: ink.rect, color: ink.color, width: 0.75 } : null)],
  ];

  /** The frame of both sides: the rectangle, and the page. */
  const FRAME = [0, 1].flatMap((index) => ["heading", "instruction", "footer"].map((name): [string, string, PageModel] => [goodBook().pages[index].side, name, goodBook().pages[index]]));
  const MORE: typeof CHANGES = [
    ["in another role", (ink) => (ink.kind === "text" ? { ...ink, role: ink.role === "small-body" ? "body-large" : "small-body" } : null)],
    ["at another end", (ink) => (ink.kind === "text" ? { ...ink, align: ink.align === "left" ? "right" : "left" } : null)],
  ];
  /** The changes of the ink of one rectangle that pass. */
  const passing = (page: PageModel, id: string, items: BookItem[]): string[] => {
    const after = (change: (ink: Ink[]) => Ink[]) => checkPage({ ...page, regions: page.regions.map((r) => (r.id === id ? { ...r, ink: change([...r.ink]) } : r)) }, items);
    const own = page.regions.find((r) => r.id === id)!;
    expect(after((ink) => ink)).toEqual([]);
    return own.ink.flatMap((ink, at) => [
      ...[...CHANGES, ...MORE].flatMap(([name, change]) => { const changed = change(ink); return changed && after((all) => all.with(at, changed)).length === 0 ? [`${name}: ${JSON.stringify(ink)}`] : []; }),
      ...(after((all) => all.toSpliced(at, 1)).length === 0 ? [`removed: ${JSON.stringify(ink)}`] : []),
      ...(after((all) => [...all, ink]).length === 0 ? [`twice: ${JSON.stringify(ink)}`] : []),
    ]);
  };

  it.each(FRAME)("is looked at in the frame too: %s, %s", (_side, name, page) => {
    const { items } = goodBook();
    expect(passing(page, `${page.id}/${name}`, items)).toEqual([]);
    // The whole rectangle in another place, or in another size, with its ink.
    for (const change of [(r: Region) => move(r, 1, 0), (r: Region) => move(r, 0, -1), (r: Region) => { r.rect = { ...r.rect, w: r.rect.w + 1 }; }]) {
      const changed = structuredClone(page);
      change(changed.regions.find((r) => r.id === `${page.id}/${name}`)!);
      expect(checkPage(changed, items)).not.toEqual([]);
    }
  });

  it("has all texts of an equation at most a little before its area", () => {
    const { pages, items } = factsBook();
    const after = (dx: number) => checkPage({ ...pages[0], regions: pages[0].regions.map((r) => (r.id.endsWith("/question-1") ? { ...r, rect: { ...r.rect, x: r.rect.x + dx }, ink: r.ink.map((i) => ({ ...i, rect: { ...i.rect, x: i.rect.x + dx } })) } : r)) }, items).filter((p) => p.includes("question 1 must print"));
    expect(after(0)).toEqual([]);
    for (const dx of [-1.5, -3, 2.5]) expect(after(dx).length).toBe(4);
  });

  it.each([...cases])("has its number beside its first line: %s", (_name, { page, item }) => {
    const items = books.flatMap((b) => b.items).filter((i) => i.id.startsWith(`${page.id}/`));
    const label = page.regions.find((r) => r.item === item.id && r.role === "label")!;
    expect(passing(page, label.id, items)).toEqual([]);
    for (const [dx, dy] of [[0, 4], [0, -4], [1, 0]]) {
      const changed = structuredClone(page);
      move(changed.regions.find((r) => r.id === label.id)!, dx, dy);
      expect(checkPage(changed, items).join()).toMatch(/its label is at/);
    }
  });

  it.each<[string, (p: PageModel) => unknown, RegExp]>([
    ["a title in the role of the unit code", (p) => { const [, ink] = find(p, "heading").ink; if (ink.kind === "text") ink.role = "unit-code"; }, /^Page 381: the heading must print a text in the role "page-title" at the left in \(156\.25, 35\.85, 397\.75 by 20\) saying "Multiplying 2 digits by 1 digit"\.$/m],
    ["a unit code at the place of the title", (p) => { const [code, title] = find(p, "heading").ink; code.rect = { ...title.rect }; }, /the heading must print a text in the role "unit-code" at the left in \(112, 35\.67, 37 by 20\) saying "3-20"/],
    ["an instruction that is drawn as a flow", (p) => { const r = find(p, "instruction"); r.ink = [{ kind: "flow", rect: r.rect, role: "body-large", tokens: p.instruction.split(" ").map(wordToken) }]; }, /the instruction prints flow text that it does not have there/],
    ["a label in another place of its slot", (p) => move(find(p, "label"), 0, 100), /^Page 381: question 1: its label is at \(116, 215\.44, 29\.6 by 18\) and must be at \(116, 115\.44, 29\.6 by 18\)\.$/m],
  ])("%s is a problem", (_name, change, problem) => {
    const book = goodBook();
    change(book.pages[0]);
    expect(problemsOf(book).join("\n")).toMatch(problem);
  });

  it.each([...cases])("must be there, at its place, in its size: %s", (_name, { page: good, item }) => {
    const items = books.flatMap((b) => b.items).filter((i) => i.id.startsWith(`${good.id}/`));
    const after = (change: (ink: Ink[]) => Ink[]): string[] => checkPage({ ...good, regions: good.regions.map((r) => (r.item === item.id && r.role === "question" ? { ...r, ink: change([...r.ink]) } : r)) }, items);
    const own = good.regions.find((r) => r.item === item.id && r.role === "question")!;
    expect(after((ink) => ink)).toEqual([]);
    const passed = own.ink.flatMap((ink, at) => [
      ...CHANGES.flatMap(([name, change]) => { const changed = change(ink); return changed && after((all) => all.with(at, changed)).length === 0 ? [`${name}: ${JSON.stringify(ink)}`] : []; }),
      ...(after((all) => all.toSpliced(at, 1)).length === 0 ? [`removed: ${JSON.stringify(ink)}`] : []),
      ...(after((all) => [...all, ink]).length === 0 ? [`twice: ${JSON.stringify(ink)}`] : []),
    ]);
    expect(passed).toEqual([]);
    // Two texts of one size that change places, in the same order of the ink.
    const texts = own.ink.flatMap((ink, at) => (ink.kind === "text" ? [{ ink, at }] : []));
    for (const [i, one] of texts.entries()) for (const two of texts.slice(i + 1)) {
      if (one.ink.text === two.ink.text || one.ink.rect.w !== two.ink.rect.w || one.ink.rect.h !== two.ink.rect.h) continue;
      expect(after((all) => all.with(one.at, { ...one.ink, rect: two.ink.rect }).with(two.at, { ...two.ink, rect: one.ink.rect }))).not.toEqual([]);
    }
    const { x, y, w } = own.rect;
    expect(after((all) => [...all, { kind: "fill", rect: { x, y, w, h: 0.1 }, color: "black" }]).join()).toMatch(/prints a line that its face does not have there/);
  });
});

describe("the work area of a stack", () => {
  it.each<[string, (w: Region) => unknown]>([["one point wide", (w) => { w.rect = { ...w.rect, w: 1 }; }], ["one point high", (w) => { w.rect = { ...w.rect, h: 1 }; }], ["a little too narrow", (w) => { w.rect = { ...w.rect, w: 37.9 }; }], ["a little too low", (w) => { w.rect = { ...w.rect, h: 119.9 }; }]])("may not be %s", (_name, change) => {
    const book = goodBook();
    change(find(book.pages[0], "work"));
    expect(problemsOf(book).join()).toMatch(/"work-1" is [\d.]+ by [\d.]+ points and needs 38 by 120/);
  });
});

describe("the answer-box test and the worked example", () => {
  const openPage = (strip: boolean) => {
    const book = goodBook();
    const page = { ...book.pages[0], template: `${book.pages[0].template}-open` };
    if (strip) page.regions = page.regions.map((r) => (r.role === "answer" ? { ...r, ink: [] } : r));
    return { page, items: book.items };
  };

  it("a page with no answer boxes prints nothing in its answer areas, and breaks no other rule", () => {
    const { page, items } = openPage(true);
    expect(checkPage(page, items)).toEqual([]);
    expect(checkPage(openPage(false).page, items).join("\n")).toMatch(/"answer-1" is on a page with no answer boxes and must print nothing/);
  });

  it("a page with answer boxes needs the box of each area", () => {
    const book = goodBook();
    const page = { ...book.pages[0], regions: book.pages[0].regions.map((r) => (r.role === "answer" ? { ...r, ink: [] } : r)) };
    expect(checkPage(page, book.items).join("\n")).toMatch(/"answer-1" must have one outline, which is its rectangle/);
  });

  /** The problems of the first page of an example sheet after a change to it or to its panel. */
  const examplePage = (change: (panel: Region, page: PageModel) => PageModel | void = () => undefined) => {
    const book = exampleSheetBook();
    const page = book.pages[0];
    return checkPage(change(find(page, "example"), page) ?? page, book.items).join("\n");
  };
  const resize = (panel: Region, size: Partial<Region["rect"]>) => {
    panel.rect = { ...panel.rect, ...size };
    panel.ink = panel.ink.map((i): Ink => (i.kind === "outline" ? { ...i, rect: panel.rect } : i));
  };
  /** A change to the caption, the second ink of the box: the working below it is the question's. */
  const recaption = (panel: Region, change: Partial<Extract<Ink, { kind: "text" }>>) => {
    panel.ink = panel.ink.map((i, at): Ink => (at === 1 && i.kind === "text" ? { ...i, ...change } : i));
  };

  it("an example sheet has its panel and breaks no rule, with and without answer boxes", () => {
    expect(examplePage()).toEqual("");
    const open = exampleSheetBook("example-columns-2x3-open");
    expect(open.pages.flatMap((p) => checkPage(p, open.items))).toEqual([]);
  });

  const CAPTION = /"example" at .* must print first its border with round corners and its caption \(role "example-caption", left, 16.25 points inside its left side\)/;
  it.each<[string, (panel: Region, page: PageModel) => PageModel | void, RegExp]>([
    ["is missing on an example sheet", (panel, page) => ({ ...page, regions: page.regions.filter((r) => r !== panel) }), /a page of the template "example-columns-2x3" must have one example, not 0/],
    ["stands on a sheet with no example", (_panel, page) => ({ ...page, template: "columns-2x4" }), /a page of the template "columns-2x4" must have no example, not 1/],
    ["is there twice", (panel, page) => ({ ...page, regions: [...page.regions, panel] }), /a page of the template "example-columns-2x3" must have one example, not 2/],
    ["is 40 points high", (panel) => resize(panel, { h: 40 }), /"example" at \(112.5, 96, 441 by 40\) must be 441 by 130 points at \(112.5, 96\)/],
    ["is narrower than the content", (panel) => resize(panel, { w: 400 }), /"example" at \(112.5, 96, 400 by 130\) must be 441 by 130 points at \(112.5, 96\)/],
    ["stands in the spine zone", (panel) => move(panel, -10, 0), /"example" at \(102.5, 96, 441 by 130\) must be 441 by 130 points at \(112.5, 96\)/],
    ["stands over the first questions", (panel) => move(panel, 0, 150), /"example" at \(112.5, 246, 441 by 130\) must be at least 8 points above the questions/],
    ["stands over the instruction", (panel) => move(panel, 0, -20), /"example" at \(112.5, 76, 441 by 130\) must be below the instruction/],
    ["has a caption in another role on the right", (panel) => recaption(panel, { role: "small-label", align: "right" }), CAPTION],
    ["has a caption in the role of a step label", (panel) => recaption(panel, { role: "example-label" }), CAPTION],
    ["has its caption lower in the box", (panel) => { const caption = panel.ink[1]; recaption(panel, { rect: { ...caption.rect, y: caption.rect.y + 10 } }); }, CAPTION],
    ["has an empty caption", (panel) => recaption(panel, { text: "" }), CAPTION],
    ["has no border", (panel) => { panel.ink = panel.ink.slice(1); }, CAPTION],
    ["prints its caption before its border", (panel) => { panel.ink = [panel.ink[1], panel.ink[0], ...panel.ink.slice(2)]; }, CAPTION],
    ["has square corners", (panel) => { panel.ink = panel.ink.map((i, at) => (at === 0 && i.kind === "outline" ? { ...i, radius: undefined } : i)); }, CAPTION],
    ["has round corners of the note", (panel) => { panel.ink = panel.ink.map((i, at) => (at === 0 && i.kind === "outline" ? { ...i, radius: 4.5 } : i)); }, /"example" has a round corner, and only a note, a worked example and an answer box have them/],
  ])("a worked example that %s is a problem", (_name, change, wanted) => expect(examplePage(change)).toMatch(wanted));
});

describe("the note of a side", () => {
  // A page of six stacks with a note after its last row: the grey panel with round corners and its words.
  const notePage = (change: (note: Region, page: PageModel) => PageModel | void = () => undefined) => {
    const snapshot = structuredClone(carrySnapshot);
    for (const row of snapshot.sheets[0].front.rows) row.items = 3;
    Object.assign(snapshot.sheets[0].front, { note: { text: "Line up the ones first." } });
    const plan = planBook({ snapshot, book: carryRequest });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const page = plan.pages[0];
    return checkPage(change(find(page, "note"), page) ?? page, plan.items).join("\n");
  };
  const repaint = (note: Region, change: Partial<Extract<Ink, { kind: "fill" }>>) => {
    note.ink = note.ink.map((i, at): Ink => (at === 0 && i.kind === "fill" ? { ...i, ...change } : i));
  };
  const PANEL = /"note" at .* must print its grey panel with round corners and its words after "Note:", then only its worked pair/;

  it("breaks no rule", () => expect(notePage()).toEqual(""));

  it.each<[string, (note: Region, page: PageModel) => PageModel | void, RegExp]>([
    ["is black", (note) => repaint(note, { color: "black" }), PANEL],
    ["has square corners", (note) => repaint(note, { radius: undefined }), PANEL],
    ["has the corners of a worked example", (note) => repaint(note, { radius: 2.25 }), /"note" .*has a round corner, and only a note, a worked example and an answer box have them/],
    ["has no lead", (note) => { note.ink = note.ink.map((i): Ink => (i.kind === "flow" ? { ...i, tokens: i.tokens.slice(1) } : i)); }, PANEL],
    ["prints more than its panel and words", (note) => { note.ink = [...note.ink, { ...note.ink[0] }]; }, PANEL],
    ["is 30 points high", (note) => { note.rect = { ...note.rect, h: 30 }; note.ink = note.ink.map((i): Ink => ({ ...i, rect: { ...i.rect, h: Math.min(i.rect.h, 30) } })); }, /"note" at .* must be 39 points high/],
    ["stands over the QR code", (note, page) => move(note, 0, find(page, "qr").rect.y - note.rect.y), /"note" at .* must be above the QR code/],
    ["stands in the spine zone", (note) => move(note, -100, 0), /"note" at .* must be inside the content/],
    ["is there twice", (note, page) => ({ ...page, regions: [...page.regions, { ...note, id: "note-2" }] }), /the page has 2 notes and may have one/],
  ])("a note that %s is a problem", (_name, change, wanted) => expect(notePage(change)).toMatch(wanted));

  it("refuses a round corner on any other part of the page", () => {
    expect(notePage((_note, page) => {
      const answer = find(page, "answer");
      answer.ink = answer.ink.map((i): Ink => (i.kind === "outline" ? { ...i, radius: 4.5 } : i));
    })).toMatch(/"answer-\S+" .*has a round corner, and only a note and a worked example have them|answer.* has a round corner/);
  });
});
