import { describe, expect, it } from "vitest";
import type { Answer, EquationFace, FaceToken } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import { bookEquationOf, bookEquationRails, bookLinePlace } from "./book-equation";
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
