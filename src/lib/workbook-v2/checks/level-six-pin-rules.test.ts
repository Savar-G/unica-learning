import { describe, expect, it } from "vitest";
import { wordToken, type BookItem, type PageModel, type Side } from "../contract";
import { expressionFace } from "../shapes/fraction";
import { levelSixPinFindings } from "./level-six-pin-rules";

interface Row {
  prompt: string;
  value: string;
  shape: string;
  unit?: string;
}

function sideOf(sheetId: string, page: number, side: Side, rows: readonly Row[]) {
  const id = `${sheetId}/1/${side}`;
  const items: BookItem[] = rows.map(({ prompt, value, shape, unit }, index) => {
    const number = index + 1;
    return {
      id: `${id}/${number}`, sheetId, side, rowId: "practice", number, shape, shapeVersion: 1,
      question: prompt, steps: [], difficulty: 1,
      face: shape === "story"
        ? { kind: "story", tokens: prompt.split(" ").map(wordToken), blank: "", unit }
        : expressionFace(prompt),
      answer: { parts: [{ name: "answer", kind: unit ? "quantity" : "whole-number", value, unit }] },
    };
  });
  const rect = { x: 0, y: 0, w: 200, h: 20 };
  const model: PageModel = {
    id, sheetId, attempt: 1, side, page, levelName: "6", topicCode: "6-4", topicTitle: "Practice",
    instruction: "Show your work.", template: "working-math-6", size: { w: 612, h: 792 }, qr: "", captures: [],
    regions: rows.map(({ prompt }, index) => ({
      id: `${id}/question-${index + 1}`, role: "question", item: items[index].id, part: null, rect,
      ink: [{ kind: "text", rect, role: "body-large", text: prompt, align: "left" }],
    })),
  };
  return { items, model };
}

const pair = (prompt: string, value: string): Row => ({ shape: "lcm.pair", prompt, value });
const trio = (prompt: string, value: string): Row => ({ shape: "lcm.three", prompt, value });
const story = (prompt: string, value: string, unit: string): Row => ({ shape: "story", prompt, value, unit });

describe("printed Level 6 pin regressions", () => {
  it("flags p63 pair-in-trio proximity, including the Solution at position zero", () => {
    const sheet = (rows: readonly Row[]) => sideOf("l6-t04-s02", 63, "front", rows);
    const example = { equation: "LCM(4, 6, 10) = 60", explanation: "List the multiples." };
    const oldOrder = [pair("LCM(4,10)", "20"), pair("LCM(8,12)", "24"), pair("LCM(9,15)", "45"),
      trio("LCM(6,9,15)", "90"), trio("LCM(8,12,20)", "120"), trio("LCM(6,8,10)", "120")];
    const check = (rows: readonly Row[]) => {
      const { model, items } = sheet(rows);
      return levelSixPinFindings([model], items, { front: { example, shape: "lcm.pair" } });
    };

    expect(check(oldOrder)).toEqual(expect.arrayContaining([
      expect.objectContaining({ rule: "one-number-change", detail: expect.stringMatching(/Solution and Q1|Q1 and Solution/) }),
      expect.objectContaining({ rule: "one-number-change", detail: expect.stringMatching(/Q3 and Q4/) }),
    ]));
    const [first, second, third, ...last] = oldOrder;
    expect(check([third, first, second, ...last])).toEqual([]);
  });

  it("flags p333 Q3 and p334 Q1 by numbers alone across faces", () => {
    const front = (length: number) => sideOf("l6-t17-s07", 333, "front", [
      story(`Iris sections off 3/8 of a practice strip measuring ${length} m. A hurdles coach reserves 1/2 of what remains. How much is reserved?`,
        length === 80 ? "25" : "10", "m"),
    ]);
    const back = sideOf("l6-t17-s07", 334, "back", [
      story("Juno keeps 3/8 of the milk in the kitchen. The starting supply is 80 L. The office takes 2/5 of what is available. How much does the office take?", "20", "L"),
    ]);
    const check = (length: number) => {
      const a = front(length);
      return levelSixPinFindings([a.model, back.model], [...a.items, ...back.items], {});
    };
    expect(check(80)).toEqual([expect.objectContaining({ page: 334, rule: "one-number-change" })]);
    expect(check(32)).toEqual([]);
  });

  it("rejects p40 Q3's ninths of a litre and keeps allowed physical answers", () => {
    const check = (amount: string, value: string, unit: string) => {
      const { model, items } = sideOf("l6-t02-s10", 40, "back", [
        story(`Umar pours 2 1/6 L into a pail and adds ${amount} L. He splits it among 3 cans. How much is in one can?`, value, unit),
      ]);
      return levelSixPinFindings([model], items, {});
    };
    expect(check("1 1/2", "1 2/9", "L")).toEqual([
      expect.objectContaining({ page: 40, rule: "story-answer-realism", detail: expect.stringContaining("/9") }),
    ]);
    expect(check("1 1/3", "1 1/6", "L")).toEqual([]);
    expect(check("1 1/2", "1 2/9", "portions")).toEqual([]);
    for (const value of ["1/3", "1/6", "1/12"]) expect(check("1 1/3", value, "m")).toEqual([]);
  });

  it("keeps two-number items outside the one-number rule", () => {
    const sheet = sideOf("l6-t04-s04", 67, "front", [pair("LCM(4,10)", "20"), pair("LCM(4,15)", "60")]);
    expect(levelSixPinFindings([sheet.model], sheet.items, {})).toEqual([]);
  });
});
