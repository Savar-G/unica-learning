import { describe, expect, it } from "vitest";
import { planBook } from "../build/build-book";
import type { Answer, EquationFace, FaceToken } from "../contract";
import { lcmPair } from "../shapes/lcm-pair";
import { lcmThree } from "../shapes/lcm-three";
import { PRINTED_ROLES } from "../type-roles";
import { bookEquationOf, bookEquationRails, bookLinePlace } from "./book-equation";
import { fitProblem } from "./template-fit";
import { LAYOUTS, TEMPLATES } from "./templates";

const item = (text: string, number: number) => {
  const face: EquationFace = { kind: "equation", tokens: [{ text }, { text: "=" }, { blank: "answer" }] };
  const answer: Answer = { parts: [{ name: "answer", kind: "whole-number", value: "24" }] };
  return { face, answer, number };
};

describe("compact worksheet equations", () => {
  it.each([["book-facts-2x8", 16], ["book-lcm-1x8", 8]] as const)("registers %s for explicit use only", (id, count) => {
    const template = TEMPLATES.get(id);
    expect(template?.sides.front.places).toHaveLength(count);
    expect(template?.sides.back.places).toHaveLength(count);
    expect(LAYOUTS.has(id)).toBe(false);
  });

  it("admits full two- and three-number LCM prompts on a one-column sheet", () => {
    const side = { template: "book-lcm-1x8", instruction: "Find the least common multiple." };
    const snapshot = {
      format: 1, id: "compact-lcm", level: { id: "level-5", name: "5" },
      topics: [{ id: "lcm-topic", code: "5-1", title: "Least common multiples", sheets: ["lcm-sheet"] }],
      sheets: [{
        id: "lcm-sheet", firstPage: 1,
        front: { ...side, rows: [
          { id: "pair", shape: "lcm.pair", items: 1, limits: { numbers: { min: 10, max: 12 }, form: "shared-factor" } },
          { id: "triple", shape: "lcm.three", items: 1, limits: { numbers: { min: 10, max: 12 }, multiple: { min: 660, max: 660 }, form: "coprime-third" } },
        ] },
        back: { ...side, rows: [
          { id: "short-pair", shape: "lcm.pair", items: 1, limits: { numbers: { min: 4, max: 6 }, form: "shared-factor" } },
        ] },
      }],
    };
    const plan = planBook({
      snapshot, book: { bookId: "lcm-test", childId: "test-child", sheets: [{ sheetId: "lcm-sheet", attempt: 1, qr: { front: "lcm-front", back: "lcm-back" } }] },
    });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(plan.items.filter(question => question.side === "front")).toMatchObject([
      { face: { tokens: [{ text: "LCM(10,12)" }, { text: "=" }, { blank: "answer" }] }, answer: { parts: [{ name: "answer", value: "60" }] } },
      { face: { tokens: [{ text: "LCM(10,11,12)" }, { text: "=" }, { blank: "answer" }] }, answer: { parts: [{ name: "answer", value: "660" }] } },
    ]);
  });

  it("retains the two-column prompt limit and the one-column answer limit", () => {
    const pair = { a: 10, b: 12 };
    expect(fitProblem(TEMPLATES.get("book-facts-2x8")!, lcmPair.face(pair), lcmPair.answer(pair))).toContain("has 9");
    const oversized = { a: 34, b: 35, c: 36 };
    expect(fitProblem(TEMPLATES.get("book-lcm-1x8")!, lcmThree.face(oversized), lcmThree.answer(oversized))).toContain("characters in an answer");
  });

  it.each<{ name: string; tokens: FaceToken[] }>([
    { name: "a blank inside the equation", tokens: [{ text: "3×" }, { blank: "answer" }, { text: "=24" }] },
    { name: "a blank named for a different part", tokens: [{ text: "3×8=" }, { blank: "other" }] },
    { name: "two blanks", tokens: [{ blank: "other" }, { text: "×8=" }, { blank: "answer" }] },
  ])("refuses $name in both the rails and the drawn row", ({ tokens }) => {
    const place = TEMPLATES.get("book-facts-2x8")!.sides.front.places.find(bookLinePlace)!;
    const { answer, number } = item("3×8", 1);
    const question = { face: { kind: "equation", tokens } as const, answer, number };
    expect(bookEquationRails([place], [question]).size).toBe(0);
    expect(bookEquationOf(place, question, place.slot.x + 120)).toBeNull();
  });

  it.each(["front", "back"] as const)("uses row-major places and a separate mono answer column on the %s", side => {
    const places = TEMPLATES.get("book-facts-2x8")!.sides[side].places.slice(0, 4).filter(bookLinePlace);
    expect(places).toHaveLength(4);
    expect(places[0].slot.y).toBe(places[1].slot.y);
    expect(places[0].slot.x).toBe(places[2].slot.x);
    const items = [item("3×8", 1), item("6×4", 2), item("1200÷50", 3), item("12×2", 4)];
    const rails = bookEquationRails(places, items);
    const drawn = places.map((place, i) => bookEquationOf(place, items[i], rails.get(place.slot.x)!)!);
    expect(drawn[0].area.answer.x).toBe(drawn[2].area.answer.x);
    expect(drawn[1].area.answer.x).toBe(drawn[3].area.answer.x);
    for (const row of drawn) {
      expect([row.label, ...row.ink].every(mark => mark.kind === "text" && mark.role === PRINTED_ROLES.tokens)).toBe(true);
      expect(row.question.x - row.label.rect.x - row.label.rect.w).toBeCloseTo(4);
    }
    const inkEnd = Math.max(...drawn[2].ink.map(mark => mark.rect.x + mark.rect.w));
    expect(drawn[2].area.answer.x - inkEnd).toBeCloseTo(4);
  });
});
