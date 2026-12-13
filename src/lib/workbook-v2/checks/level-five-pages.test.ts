import { describe, expect, it } from "vitest";
import { contentLeft, PAPER, type Ink, type PageModel, type Rect, type Region } from "../contract";
import { LEVEL_FIVE_FRACTION_EXAMPLE } from "../layout/guided-fraction";
import { PRINTED_ROLES } from "../type-roles";
import { levelFivePageProblems } from "./level-five-pages";

const left = contentLeft("front");
function region(role: Region["role"], x: number, item: string | null, ink: Ink[] = [], h = 20): Region {
  return { id: `${role}/${item}`, role, item, part: null, rect: { x, y: 200, w: 60, h }, ink };
}

function text(value: string, x: number, w: number, role: Extract<Ink, { kind: "text" }>["role"] = PRINTED_ROLES.tokens): Ink {
  const rect: Rect = { x, y: 200, w, h: 18 };
  return { kind: "text", text: value, rect, role, align: "left" };
}

function sample(): PageModel {
  const rows = ["one", "two"].flatMap(item => [
    region("label", left, item), region("answer", left + 77.18, item, [], 62),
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
