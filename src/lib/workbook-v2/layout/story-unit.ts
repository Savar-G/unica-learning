import { PRINT_RULES, type Face } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import type { ItemPlace, StoryPlace } from "./template-types";
import { roleTextWidth } from "./text-width";

const unitOver = (place: StoryPlace, unit: string | undefined): number => (unit === undefined ? 0 : Math.max(0, roleTextWidth(unit, PRINTED_ROLES.unit) - place.unit.w));

function movedLeft(place: StoryPlace, over: number): StoryPlace | null {
  if (over <= 0) return place;
  const work = { ...place.work, w: place.work.w - over };
  if (work.w < PRINT_RULES.storyWork.w) return null;
  const left = (r: StoryPlace["answer"]) => ({ ...r, x: r.x - over });
  return { ...place, answer: left(place.answer), reach: left(place.reach), unit: { ...left(place.unit), w: place.unit.w + over }, work };
}

export const unitFits = (place: StoryPlace, unit: string | undefined): boolean => movedLeft(place, unitOver(place, unit)) !== null;

export function storyPlaces(places: readonly ItemPlace[], faces: readonly Face[]): readonly ItemPlace[] {
  const over = Math.max(0, ...faces.map((face, i) => {
    const place = places[i];
    return place && "flow" in place && face.kind === "story" ? unitOver(place, face.unit) : 0;
  }));
  if (over <= 0) return places;
  const moved = places.map((place) => ("flow" in place ? movedLeft(place, over) : place));
  return moved.every((place) => place !== null) ? moved : places;
}
