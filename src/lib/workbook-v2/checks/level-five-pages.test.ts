import { describe, expect, it } from "vitest";
import { contentLeft, PAPER, type Ink, type PageModel, type Rect, type Region } from "../contract";
import { BOOK_FRACTION_STORY_TEMPLATE } from "../layout/story-place";
import { LEVEL_FIVE_FRACTION_EXAMPLE } from "../layout/guided-fraction";
import { worksheetMathWidth } from "../layout/worksheet-math-ink";
import { PRINTED_ROLES } from "../type-roles";
import { levelFivePageProblems } from "./level-five-pages";
import { levelFiveRowCountFindings } from "./level-five-row-count";
import { pageCoverageProblems } from "./page-coverage";

const left = contentLeft("front");
function region(role: Region["role"], x: number, item: string | null, ink: Ink[] = [], h = 20): Region {
  return { id: `${role}/${item}`, role, item, part: null, rect: { x, y: 200, w: 60, h }, ink };
}

function text(value: string, x: number, w: number, role: Extract<Ink, { kind: "text" }>["role"] = PRINTED_ROLES.tokens): Extract<Ink, { kind: "text" }> {
  const rect: Rect = { x, y: 200, w, h: 18 };
  return { kind: "text", text: value, rect, role, align: "left" };
}

function sample(): PageModel {
  const rows = ["one", "two"].flatMap(item => [
    region("label", left, item, [text("(1)", left, 36)]), region("answer", left + 77.18, item, [], 62),
    region("question", left + 40, item, [text("2", left + 40, 10), text("=", left + 54, 20)]),
  ]);
  return {
    id: "example/1/front", sheetId: "example", attempt: 1, side: "front", page: 3, levelName: "5", topicCode: "5-2",
    topicTitle: "Fractions", instruction: "Add.", template: LEVEL_FIVE_FRACTION_EXAMPLE, rowFit: "balanced",
    size: PAPER, qr: "example", captures: [],
    regions: [...rows, region("example", left, null, [text("Solution", left, 60, PRINTED_ROLES.exampleCaption), text("1/3 + 1/3 = 2/3", left, 120)])],
  };
}

describe("Level 5 print gate", () => {
  it("accepts a compact single-column opener on physical page three", () => {
    expect(levelFivePageProblems([sample()])).toEqual([]);
  });

  it.each([3, 4, 6, 8])("compares %i ordinary fraction items to the eight-item reference", count => {
    const page = sample();
    page.regions.push(...Array.from({ length: count }, (_, i) => region("slot", left, String(i))));
    const findings = levelFiveRowCountFindings([page], [{ sheet: { id: page.sheetId, firstPage: 101 } }]);
    if (count === 8) expect(findings).toEqual([]);
    else expect(findings).toEqual([expect.objectContaining({ message: expect.stringContaining(`has ${count} items and needs 8`) })]);
  });

  it.each([["5-4", 61, 6, 67], ["5-4", 63, 7, 70]] as const)("keeps the guided %s reference on that sheet side", (topicCode, firstPage, count, physical) => {
    const page = { ...sample(), topicCode, side: firstPage === 63 ? "back" as const : "front" as const };
    const slots = Array.from({ length: count }, (_, i) => region("slot", left, String(i)));
    const sheets = [{ sheet: { id: page.sheetId, firstPage } }];
    page.regions.push(...slots);
    expect(levelFiveRowCountFindings([page], sheets)).toEqual([]);
    page.regions.pop();
    expect(levelFiveRowCountFindings([page], sheets)).toEqual([expect.objectContaining({
      message: `the page has ${count - 1} items and needs ${count} to match reference page ${physical}`,
    })]);
  });

  it("keeps the right-quarter exception for the compact mental-practice layout", () => {
    const page = sample();
    page.regions.push(region("slot", left, "one"), region("slot", left, "two"));
    const margin = "the questions leave a large unused side margin";
    expect(pageCoverageProblems(page)).not.toContain(margin);
    expect(pageCoverageProblems({ ...page, template: "fractions-1x6" })).toContain(margin);
  });

  it("refuses a fallback to the staggered fraction worksheet", () => {
    const page = sample();
    page.template = "fractions-1x6";
    expect(levelFivePageProblems([page])).toContain("Page 3: fraction practice must use the compact stacked worksheet.");
  });

  it("refuses a different type role in a compact arithmetic question", () => {
    const page = sample();
    const question = page.regions.find(region => region.role === "question")!;
    question.ink[0] = text("2", left + 40, 10, PRINTED_ROLES.story);
    expect(levelFivePageProblems([page])).toContain("Page 3: fraction and LCM questions must use the worksheet type.");
  });

  it("requires measured row spacing in two-column facts as well", () => {
    const page = sample();
    page.template = "example-book-facts-2x8";
    delete page.rowFit;
    expect(levelFivePageProblems([page])).toContain("Page 3: the rows must use measured equal gaps.");
  });

  it("rejects a right-column straggler, a distant answer box and a gap before equals", () => {
    const page = sample();
    page.regions.find(region => region.role === "label")!.rect.x += 200;
    page.regions.find(region => region.role === "answer")!.rect.x += 40;
    page.regions.find(region => region.role === "question")!.ink[0].rect.x -= 10;
    expect(levelFivePageProblems([page])).toEqual(expect.arrayContaining([
      expect.stringContaining("one left-aligned column"), expect.stringContaining("final answers must use one column"),
      expect.stringContaining("expression is too far"), expect.stringContaining("equals sign is too far"),
    ]));
  });

  it("fails the expression anchor check when a prompt is inset from its label", () => {
    const page = sample();
    page.leftAnchored = true;
    expect(levelFivePageProblems([page])).toEqual([]);
    page.regions.find(region => region.role === "question")!.ink[0].rect.x += 10;
    expect(levelFivePageProblems([page])).toContain("Page 3: each expression must match the reference gap after its question number.");
  });

  it("enforces the 4.33-point gap on each inline LCM row within 0.05 points", () => {
    const page = sample();
    page.template = "example-book-lcm-1x8";
    page.leftAnchored = true;
    const marks = page.regions.filter(region => region.role === "question").flatMap(region => region.ink);
    for (const mark of marks) mark.rect.x += 0.33;
    for (const answer of page.regions.filter(region => region.role === "answer")) Object.assign(answer.rect, { w: 72, h: 40 });
    expect(levelFivePageProblems([page])).toEqual([]);
    marks[0].rect.x += 0.06;
    expect(levelFivePageProblems([page])).toContain("Page 3: each expression must match the reference gap after its question number.");
  });

  it("rejects an oversized LCM answer box even when the boxes share a column", () => {
    const page = sample();
    page.template = "example-book-lcm-1x8";
    const answers = page.regions.filter(region => region.role === "answer");
    for (const answer of answers) Object.assign(answer.rect, { w: 72, h: 40 });
    expect(levelFivePageProblems([page])).toEqual([]);
    answers[0].rect.w = 145;
    expect(levelFivePageProblems([page])).toContain("Page 3: each LCM answer must use the 72 by 40 point box.");
  });

  it("measures the wider printed denominator on a stacked rewrite", () => {
    const page = sample();
    page.template = "book-rewrite-pairs-1x8";
    page.leftAnchored = true;
    for (const region of page.regions.filter(region => region.role === "question")) {
      const x = left + worksheetMathWidth("(1)") + 6.44 - (20 - worksheetMathWidth("12")) / 2;
      region.ink = [
        { ...text("1", x, 20), align: "center" },
        { kind: "fill", color: "black", rect: { x, y: 209, w: 20, h: 0.4 } },
        { ...text("12", x, 20), align: "center" },
        text("=", x + 24, 20),
      ];
    }
    expect(levelFivePageProblems([page])).toEqual([]);
    page.regions.find(region => region.role === "question")!.ink[2].rect.x -= 0.06;
    expect(levelFivePageProblems([page])).toContain("Page 3: each expression must match the reference gap after its question number.");
  });

  it("fails the guided-page offset check when a plain row floats right", () => {
    const page = sample();
    page.leftAnchored = true;
    page.regions.push(region("answer", left + 58, "one", [], 34));
    expect(levelFivePageProblems([page])).toEqual([]);
    page.regions.find(region => region.role === "question" && region.item === "two")!.ink[0].rect.x += 40;
    expect(levelFivePageProblems([page])).toContain("Page 3: guided and plain rows on the same page must start from their labels without an inset.");
  });

  it("refuses detached answers on mixed guided and plain fraction rows even on a shared rail", () => {
    const page = sample();
    page.leftAnchored = true;
    page.regions.push(region("answer", left + 58, "one", [], 34));
    expect(levelFivePageProblems([page])).toEqual([]);
    for (const answer of page.regions.filter(region => region.role === "answer" && region.rect.h === 62)) answer.rect.x += 130;
    expect(levelFivePageProblems([page])).toEqual([
      expect.stringContaining("a mixed guided/plain row must keep its final answer close to equals"),
    ]);
  });

  it("fails the story bottom line check when the final answer box ends too high", () => {
    const page = sample();
    page.leftAnchored = true;
    page.template = BOOK_FRACTION_STORY_TEMPLATE;
    const answer = region("answer", left, "one", [], 42);
    answer.rect.y = 699.14 - answer.rect.h;
    page.regions = [...page.regions.filter(region => region.role === "example"), answer];
    expect(levelFivePageProblems([page], [])).toEqual([]);
    answer.rect.y -= 12;
    expect(levelFivePageProblems([page], [])).toContain("Page 3: the last story answer must meet the 699.14-point bottom line.");
  });

  it("rejects a bank page number, an unfitted grid and an empty Solution panel", () => {
    const page = sample();
    page.page = 141;
    delete page.rowFit;
    page.regions.find(region => region.role === "example")!.ink.pop();
    expect(levelFivePageProblems([page])).toEqual(expect.arrayContaining([
      expect.stringContaining("physical page number must be 3"), expect.stringContaining("worked Solution"),
      expect.stringContaining("measured equal gaps"),
    ]));
  });
});
