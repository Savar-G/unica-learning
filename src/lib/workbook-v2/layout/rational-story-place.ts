import { PRINT_RULES } from "../contract";
import { BOOK_FRACTION_STORY_TEMPLATE, FRACTION_STORY_BOX, storiesTemplate, storyUnitRect } from "./story-place";
import { movedDown } from "./variants";
import type { PageTemplate, StoryPlace, TemplateSide } from "./template-types";

export const RATIONAL_STORY_TEMPLATE = "book-rational-stories-1x3";
export const RATIONAL_STORY_SEVEN_TEMPLATE = "book-rational-stories-seven-1x3";
export const LONG_RESPONSE_STORY_TEMPLATE = "book-stories-long-response-1x2";
export const LONG_RESPONSE_STORY_EXAMPLE = "example-book-stories-long-response-1x2";
const capacities = {
  [RATIONAL_STORY_TEMPLATE]: 9, [RATIONAL_STORY_SEVEN_TEMPLATE]: 7,
  [LONG_RESPONSE_STORY_TEMPLATE]: 16, [LONG_RESPONSE_STORY_EXAMPLE]: 16,
};

type RationalTemplate = keyof typeof capacities;
export const isLongResponseStoryTemplate = (id: string): boolean => id === LONG_RESPONSE_STORY_TEMPLATE || id === LONG_RESPONSE_STORY_EXAMPLE;
export const isRationalStoryTemplate = (id: string): id is RationalTemplate => Object.hasOwn(capacities, id);
export const rationalStoryAnswerWidth = (id: RationalTemplate) =>
  PRINT_RULES.answer.extra + capacities[id] * PRINT_RULES.answer.perCharacter;

export function rationalStoriesTemplate(id: RationalTemplate): PageTemplate<StoryPlace> {
  const width = rationalStoryAnswerWidth(id);
  const base = storiesTemplate(BOOK_FRACTION_STORY_TEMPLATE);
  const stacked = isLongResponseStoryTemplate(id);
  function widen(side: TemplateSide<StoryPlace>): TemplateSide<StoryPlace> {
    if (stacked) {
      return { ...side, places: side.places.slice(0, 2).map((raw, index) => {
        const place = movedDown(raw, index * 65);
        const flow = { ...place.flow, h: PRINT_RULES.story.flow.h };
        const clear = PRINT_RULES.reach;
        const topClear = PRINT_RULES.story.answer.above;
        const work = { ...place.work, y: flow.y + flow.h + PRINT_RULES.story.gap, w: PRINT_RULES.storyWork.w, h: PRINT_RULES.storyWork.h };
        const answer = { ...place.answer, x: work.x + clear.left, y: work.y + work.h + topClear + 6, w: width };
        const reach = {
          x: answer.x - clear.left, y: answer.y - topClear, w: answer.w + clear.left + FRACTION_STORY_BOX.reach,
          h: answer.h + topClear + clear.bottom,
        };
        const height = reach.y + reach.h - place.slot.y;
        const question = { ...place.question, h: height };
        return { ...place, slot: { ...place.slot, h: height }, question, flow, work, answer, reach, keepStoryUnits: true, unit: storyUnitRect(question, answer, true) };
      }) };
    }
    return { ...side, places: side.places.map(place => {
      const extraWidth = width - place.answer.w;
      const offset = 12;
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
    sides: { front: widen(base.sides.front), back: widen(base.sides.back) },
  };
}
