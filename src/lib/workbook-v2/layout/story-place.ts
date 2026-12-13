import { CONTENT_WIDTH, contentLeft, PRINT_RULES, type Side } from "../contract";
import { rect } from "../page-geometry";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { ROWS_BOTTOM } from "./beside-frame";
import { frame, onBaseline } from "./page-frame";
import type { PageTemplate, StoryPlace } from "./template-types";

const LABEL_WIDTH = PRINT_RULES.label.w;
const LABEL_SIZE = TYPE_ROLES[PRINTED_ROLES.number].size;

/** Six characters allow a signed or mixed-number fraction with a two-digit component. */
export const POLYNOMIAL_STORY_TEMPLATE = "polynomial-stories-1x2";
export const FRACTION_STORY_TEMPLATE = "fraction-stories-1x3";
export const NARROW_ANSWER_STORY_TEMPLATE = "stories-narrow-answer-1x3";
export const BOOK_STORY_TEMPLATE = "book-stories-1x3";
export const BOOK_FRACTION_STORY_TEMPLATE = "book-fraction-stories-1x3";
export const isFractionStoryTemplate = (id: string) => id === FRACTION_STORY_TEMPLATE || id === BOOK_FRACTION_STORY_TEMPLATE;
export const COMPACT_STORY_FLOW = 54;
export const COMPACT_STORY_WORK = 84;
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
  const fraction = isFractionStoryTemplate(id);
  const polynomial = id === POLYNOMIAL_STORY_TEMPLATE;
  const compact = id.startsWith("book-");
  const { w: standardWidth, h, reach: clearRight } = fraction ? FRACTION_STORY_BOX : STORY.answer;
  const wideUnit = id === NARROW_ANSWER_STORY_TEMPLATE;
  const w = polynomial ? 24 * PRINT_RULES.answer.perCharacter + PRINT_RULES.answer.extra :
    wideUnit ? PRINT_RULES.answer.minWidth : standardWidth;
  const workGap = wideUnit ? 1 : 4;
  const top = polynomial ? 94 : STORIES.top;
  const rowCount = polynomial ? 2 : 3;
  const pitch = polynomial ? (ROWS_BOTTOM - top) / rowCount : STORIES.pitch;
  const place = (s: Side, i: number): StoryPlace => {
    const x = contentLeft(s);
    const y = top + i * pitch;
    const left = x + LABEL_WIDTH;
    const flow = rect(left, y + STORY.top, x + CONTENT_WIDTH - left, compact ? COMPACT_STORY_FLOW : STORY.flow.h);
    const { answer: A } = STORY;
    const answer = polynomial ? rect(x + CONTENT_WIDTH - w - 24, y + pitch - h - 12, w, h) : rect(x + A.x, flow.y + A.top, w, h);
    const clear = PRINT_RULES.reach;
    const reach = rect(answer.x - clear.left, answer.y - A.above, w + clear.left + clearRight, h + A.above + (compact ? 3.5 : clear.bottom));
    const workTop = flow.y + flow.h + STORY.gap;
    const work = polynomial ? rect(left, workTop, x + CONTENT_WIDTH - left, reach.y - workGap - workTop) :
      rect(left, workTop, reach.x - workGap - left, compact ? COMPACT_STORY_WORK : PRINT_RULES.storyWork.h);
    const height = polynomial ? pitch : compact ? Math.max(reach.y + reach.h, work.y + work.h) - y : STORIES.h;
    const question = rect(left, y, x + CONTENT_WIDTH - left, height);
    // The letters of the first line of the text stand the ascender of its font below the top of the flow.
    const firstLine = flow.y + 1.005 * STORY_SIZE;
    return {
      slot: rect(x, y, CONTENT_WIDTH, height), label: onBaseline(x, firstLine, LABEL_WIDTH, STORY.label, LABEL_SIZE), flow, work,
      question, unit: storyUnitRect(question, answer, fraction),
      answer, reach,
    };
  };
  const { extra, perCharacter } = PRINT_RULES.answer;
  const side = (s: Side) => ({ frame: frame(s), places: Array.from({ length: rowCount }, (_, i) => place(s, i)) });
  const characters = Math.floor((w - extra + 1e-6) / perCharacter);
  return { id, faces: ["story"], holds: { "characters in an answer": characters }, sides: { front: side("front"), back: side("back") } };
}
