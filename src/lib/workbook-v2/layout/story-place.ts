import { CONTENT_WIDTH, contentLeft, PRINT_RULES, type Side } from "../contract";
import { rect } from "../page-geometry";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { frame, onBaseline } from "./page-frame";
import type { PageTemplate, StoryPlace } from "./template-types";

const LABEL_WIDTH = PRINT_RULES.label.w;
const LABEL_SIZE = TYPE_ROLES[PRINTED_ROLES.number].size;

/** Six characters allow a signed or mixed-number fraction with a two-digit component. */
export const FRACTION_STORY_TEMPLATE = "fraction-stories-1x3";
export const FRACTION_STORY_BOX = { w: 100.8, h: 42, reach: 8.4, unitGap: 9.6 };

export function storyUnitRect(question: StoryPlace["question"], answer: StoryPlace["answer"], fraction: boolean): StoryPlace["unit"] {
  const { gap, drop } = PRINT_RULES.story.unit;
  const x = answer.x + answer.w + (fraction ? FRACTION_STORY_BOX.unitGap : gap);
  const h = fraction ? PRINT_RULES.textHeight : answer.h;
  return rect(x, answer.y + (fraction ? (answer.h - h) / 2 : drop), question.x + question.w - x, h);
}

/** Where the word problems start, their pitch and the height of each (Word-final). Three of them end above the QR code. */
const STORIES = { top: 113.43, pitch: 198, h: 190 };
const STORY = PRINT_RULES.story;
const STORY_SIZE = TYPE_ROLES[PRINTED_ROLES.story].size;

/**
 * Word problems down the page, one in each row: the number at the left on the line of the first line of the text, the text
 * across the page, the work area below it, and the answer area at the right with the unit after it. So a side has one
 * column of answer areas.
 */
export function storiesTemplate(id: string): PageTemplate<StoryPlace> {
  const fraction = id === FRACTION_STORY_TEMPLATE;
  const { w, h, reach: clearRight } = fraction ? FRACTION_STORY_BOX : STORY.answer;
  const place = (s: Side, i: number): StoryPlace => {
    const x = contentLeft(s);
    const y = STORIES.top + i * STORIES.pitch;
    const left = x + LABEL_WIDTH;
    const flow = rect(left, y + STORY.top, x + CONTENT_WIDTH - left, STORY.flow.h);
    const { answer: A } = STORY;
    const answer = rect(x + A.x, flow.y + A.top, w, h);
    const clear = PRINT_RULES.reach;
    const reach = rect(answer.x - clear.left, answer.y - A.above, w + clear.left + clearRight, h + A.above + clear.bottom);
    const work = rect(left, flow.y + flow.h + STORY.gap, reach.x - 4 - left, PRINT_RULES.storyWork.h);
    const question = rect(left, y, x + CONTENT_WIDTH - left, STORIES.h);
    // The letters of the first line of the text stand the ascender of its font below the top of the flow.
    const firstLine = flow.y + 1.005 * STORY_SIZE;
    return {
      slot: rect(x, y, CONTENT_WIDTH, STORIES.h), label: onBaseline(x, firstLine, LABEL_WIDTH, STORY.label, LABEL_SIZE), flow, work,
      question, unit: storyUnitRect(question, answer, fraction),
      answer, reach,
    };
  };
  const { extra, perCharacter } = PRINT_RULES.answer;
  const side = (s: Side) => ({ frame: frame(s), places: Array.from({ length: 3 }, (_, i) => place(s, i)) });
  const characters = Math.floor((w - extra + 1e-6) / perCharacter);
  return { id, faces: ["story"], holds: { "characters in an answer": characters }, sides: { front: side("front"), back: side("back") } };
}
