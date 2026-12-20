import { PRINT_RULES } from "../contract";
import { BOOK_FRACTION_STORY_TEMPLATE, storiesTemplate, storyUnitRect } from "./story-place";
import { exampleBox, movedDown } from "./variants";
import type { PageTemplate, StoryPlace, TemplateSide } from "./template-types";

export const RATIONAL_STORY_TEMPLATE = "book-rational-stories-1x3";
export const RATIONAL_STORY_SEVEN_TEMPLATE = "book-rational-stories-seven-1x3";
export const EXAMPLE_RATIONAL_STORY = "example-book-rational-stories-seven-1x3";
const capacities = { [EXAMPLE_RATIONAL_STORY]: 7, [RATIONAL_STORY_TEMPLATE]: 9, [RATIONAL_STORY_SEVEN_TEMPLATE]: 7 };

type RationalTemplate = keyof typeof capacities;
export const isRationalStoryTemplate = (id: string): id is RationalTemplate => Object.hasOwn(capacities, id);
export const rationalStoryAnswerWidth = (id: RationalTemplate) =>
  PRINT_RULES.answer.extra + capacities[id] * PRINT_RULES.answer.perCharacter;

export function rationalStoriesTemplate(id: RationalTemplate): PageTemplate<StoryPlace> {
  const width = rationalStoryAnswerWidth(id);
  const base = storiesTemplate(BOOK_FRACTION_STORY_TEMPLATE);
  function widen(side: TemplateSide<StoryPlace>, face: "front" | "back"): TemplateSide<StoryPlace> {
    const example = id === EXAMPLE_RATIONAL_STORY ? exampleBox(face, "story") : undefined;
    const first = side.places[0].slot.y;
    const top = example ? example.y + example.h + PRINT_RULES.frame.gap : first;
    const pitch = (700 - top) / side.places.length;
    return { ...side, ...(example && { example }), places: side.places.map((original, i) => {
      const place = example ? movedDown(original, top + i * pitch - original.slot.y) : original;
      const offset = 12;
      const extraWidth = width - place.answer.w;
      const answer = { ...place.answer, x: place.answer.x - offset, w: width };
      return {
        ...place,
        answer,
        work: { ...place.work, w: place.work.w - offset },
        reach: { ...place.reach, x: place.reach.x - offset, w: place.reach.w + extraWidth },
        unit: storyUnitRect(place.question, answer, true),
      };
    }) };
  }
  return {
    ...base, id,
    holds: { ...base.holds, "characters in an answer": capacities[id] },
    sides: { front: widen(base.sides.front, "front"), back: widen(base.sides.back, "back") },
  };
}
