// The unit of a word problem always stands right of its answer box (Word-final). A unit wider than the room right of the
// box moves the box and its reach left by the difference, and the work area left of them gets narrower, never narrower than
// the smallest work area of a word problem. The answer boxes of a page stay in one column: the widest unit moves them all.
import { PRINT_RULES, type Face } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import type { ItemPlace, StoryPlace } from "./template-types";
import { roleTextWidth } from "./text-width";

/** How much wider a unit is than the room right of the answer box of its place: 0 when it fits. */
const unitOver = (place: StoryPlace, unit: string | undefined): number => (unit === undefined ? 0 : Math.max(0, roleTextWidth(unit, PRINTED_ROLES.unit) - place.unit.w));

/** The place `over` points further left, with the room of its unit that much wider, or null when its work area gets too narrow. */
function movedLeft(place: StoryPlace, over: number): StoryPlace | null {
  if (over <= 0) return place;
  const work = { ...place.work, w: place.work.w - over };
  if (work.w < PRINT_RULES.storyWork.w) return null;
  const left = (r: StoryPlace["answer"]) => ({ ...r, x: r.x - over });
  return { ...place, answer: left(place.answer), reach: left(place.reach), unit: { ...left(place.unit), w: place.unit.w + over }, work };
}

/** Whether a unit finds room right of the answer box of a place, after the box moves left as far as it may. */
export const unitFits = (place: StoryPlace, unit: string | undefined): boolean => movedLeft(place, unitOver(place, unit)) !== null;

/**
 * The places of the questions of a side for their faces: every word problem moved left by the widest unit of the side, so
 * that each unit stands right of its box and the boxes keep one column. A unit that cannot fit leaves the places as they
 * are; `placeProblem` refuses its question.
 */
export function storyPlaces(places: readonly ItemPlace[], faces: readonly Face[]): readonly ItemPlace[] {
  const over = Math.max(0, ...faces.map((face, i) => {
    const place = places[i];
    return place && "flow" in place && face.kind === "story" ? unitOver(place, face.unit) : 0;
  }));
  if (over <= 0) return places;
  const moved = places.map((place) => ("flow" in place ? movedLeft(place, over) : place));
  return moved.every((place) => place !== null) ? moved : places;
}
