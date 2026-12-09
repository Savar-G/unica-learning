import { describe, expect, it } from "vitest";
import type { Answer, EquationFace } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import { bookEquationOf, bookEquationRails, bookLinePlace } from "./book-equation";
import { TEMPLATES } from "./templates";

const item = (text: string, number: number) => {
  const face: EquationFace = { kind: "equation", tokens: [{ text }, { text: "=" }, { blank: "answer" }] };
  const answer: Answer = { parts: [{ name: "answer", kind: "whole-number", value: "24" }] };
  return { face, answer, number };
};

describe("compact worksheet equations", () => {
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
