import { describe, expect, it } from "vitest";
import { PRINT_RULES, type Face } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import { NARROW_ANSWER_STORY_TEMPLATE } from "./story-place";
import { storyPlaces, unitFits } from "./story-unit";
import type { StoryPlace } from "./template-types";
import { TEMPLATES } from "./templates";
import { roleTextWidth } from "./text-width";

// Disproved if a wide unit moves only its own box (the boxes leave one column), puts the unit under the box, or moves a
// box when every unit fits right of it.
const places = TEMPLATES.get("stories-1x3")!.sides.front.places as readonly StoryPlace[];
const story = (unit: string) => ({ kind: "story", unit }) as unknown as Face;

describe("the unit of a word problem", () => {
  it("moves no box when every unit of the side fits right of its box", () => {
    expect(storyPlaces(places, [story("cm"), story("apples"), story("kg")])).toBe(places);
  });

  it("stands right of the box: the widest unit of the side moves every box, its reach and the end of its work left by the same", () => {
    const wide = "centimetres";
    const over = roleTextWidth(wide, PRINTED_ROLES.unit) - places[1].unit.w;
    expect(over).toBeGreaterThan(0);
    const moved = storyPlaces(places, [story("cm"), story(wide), story("kg")]) as readonly StoryPlace[];
    moved.forEach((place, i) => {
      expect(place.answer.x, `box ${i + 1}`).toBeCloseTo(places[i].answer.x - over, 6);
      expect(place.reach.x).toBeCloseTo(places[i].reach.x - over, 6);
      expect(place.work.w).toBeCloseTo(places[i].work.w - over, 6);
      // Right of the box, on its line: never under it.
      expect(place.unit.y).toBe(places[i].unit.y);
      expect(place.unit.x).toBeGreaterThan(place.answer.x + place.answer.w);
      expect(place.unit.x + place.unit.w).toBeCloseTo(places[i].unit.x + places[i].unit.w, 6);
    });
    expect(new Set(moved.map((p) => p.answer.x)).size).toBe(1);
  });

  it("does not fit when the work area would get narrower than the smallest work area of a word problem", () => {
    const room = places[0].work.w - PRINT_RULES.storyWork.w + places[0].unit.w;
    const unit = "m".repeat(Math.ceil(room / roleTextWidth("m", PRINTED_ROLES.unit)) + 1);
    expect(unitFits(places[0], unit)).toBe(false);
    expect(unitFits(places[0], "apples")).toBe(true);
    expect(storyPlaces(places, [story(unit)])).toBe(places);
  });
});

it("fits wide units with a four-character answer box and preserves space for working", () => {
  const units = ["reading cards", "address labels", "practice sheets"];
  const narrow = TEMPLATES.get(NARROW_ANSWER_STORY_TEMPLATE);
  if (!narrow) throw new Error("Missing the narrow-answer story template");
  expect(narrow.holds["characters in an answer"]).toBe(4);
  for (const side of ["front", "back"] as const) {
    const base = narrow.sides[side].places.filter((place): place is StoryPlace => "flow" in place);
    expect(base).toHaveLength(3);
    const fitted = storyPlaces(base, units.map(story));
    const answerEdges = new Set<number>();
    fitted.forEach((place, index) => {
      if (!("flow" in place)) throw new Error("Expected a place for a story");
      expect(place.answer.w).toBe(PRINT_RULES.answer.minWidth);
      expect(place.work.w).toBeGreaterThanOrEqual(PRINT_RULES.storyWork.w);
      expect(place.unit.w).toBeGreaterThanOrEqual(roleTextWidth(units[index], PRINTED_ROLES.unit));
      expect(place.unit.x).toBeGreaterThan(place.reach.x + place.reach.w);
      answerEdges.add(place.answer.x);
    });
    expect(answerEdges.size).toBe(1);
  }
});
