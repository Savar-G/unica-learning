import { describe, expect, it } from "vitest";
import { wordToken, type BookItem, type PageModel, type Side } from "../contract";
import { expressionFace } from "../shapes/fraction";
import { LEVEL_SIX_ANSWER_EQUALS_SOLUTION_ALLOW_LIST, levelSixPinFindings } from "./level-six-pin-rules";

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

  it("limits the answer-equals-Solution allowance to p61 and p62 on the nested-LCM sheet", () => {
    expect(LEVEL_SIX_ANSWER_EQUALS_SOLUTION_ALLOW_LIST).toEqual([
      { sheetId: "l6-t04-s01", page: 61, side: "front" },
      { sheetId: "l6-t04-s01", page: 62, side: "back" },
    ]);
  });

  it("waives only the Solution match on the nested-LCM opener", () => {
    const front = sideOf("l6-t04-s01", 61, "front", [
      trio("LCM(9,18,36)", "36"),
      trio("LCM(9,12,36)", "36"),
    ]);
    const back = sideOf("l6-t04-s01", 62, "back", [trio("LCM(3,9,36)", "36")]);
    const findings = levelSixPinFindings([front.model, back.model], [...front.items, ...back.items], {
      front: { example: { equation: "LCM(4, 6, 36) = 36", explanation: "List the multiples." }, shape: "lcm.three" },
    });
    expect(findings).not.toEqual(expect.arrayContaining([expect.objectContaining({ rule: "answer-equals-solution" })]));
    expect(findings).toContainEqual(expect.objectContaining({ page: 61, label: "Q2", rule: "one-number-change" }));
  });

  it.each([
    ["l6-t04-s02", 63],
    ["l6-t04-s01", 67],
    ["other-sheet", 61],
  ])("rejects matching Solution answers on unlisted faces of %s at p%s", (sheetId, firstPage) => {
    const front = sideOf(sheetId, firstPage, "front", [trio("LCM(2,18,36)", "36")]);
    const back = sideOf(sheetId, firstPage + 1, "back", [trio("LCM(9,12,36)", "36")]);
    const findings = levelSixPinFindings([front.model, back.model], [...front.items, ...back.items], {
      front: { example: { equation: "LCM(4, 6, 36) = 36", explanation: "List the multiples." }, shape: "lcm.three" },
    });
    expect(findings).toEqual([
      expect.objectContaining({ page: firstPage, side: "front", label: "Q1", rule: "answer-equals-solution" }),
      expect.objectContaining({ page: firstPage + 1, side: "back", label: "Q1", rule: "answer-equals-solution" }),
    ]);
  });

  it("compares whole answer values while preserving the space in mixed numbers", () => {
    const shape = "frac.expression";
    const front = sideOf("l6-t06-s01", 101, "front", [
      { prompt: "10/11 + 7/11 − 3/11=□", value: "1 3/11", shape },
      { prompt: "2/11 + 8/11 + 3/11=□", value: "1 2/11", shape },
    ]);
    const check = (equation: string) => levelSixPinFindings([front.model], front.items, {
      front: { example: { equation, explanation: "Follow the signs." }, shape },
    });

    expect(check("9/11 + 10/11 - 6/11 = 13/11").filter(hit => hit.rule === "answer-equals-solution"))
      .toEqual([expect.objectContaining({ label: "Q2" })]);

    const decimal = sideOf("l6-t14-s02", 263, "front", [
      { prompt: "0.625 + 0.875=□", value: "1.50", shape: "decimal.expression" },
    ]);
    expect(levelSixPinFindings([decimal.model], decimal.items, {
      front: { example: { equation: "3/4 + 3/4 = 1 1/2", explanation: "Add the fractions." }, shape },
    })).toEqual([expect.objectContaining({ rule: "answer-equals-solution" })]);
  });

  it("keeps two-number items outside the one-number rule", () => {
    const sheet = sideOf("l6-t04-s04", 67, "front", [pair("LCM(4,10)", "20"), pair("LCM(4,15)", "60")]);
    expect(levelSixPinFindings([sheet.model], sheet.items, {})).toEqual([]);
  });
});
