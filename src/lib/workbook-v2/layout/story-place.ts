import { EXAMPLE_WORKING_STORIES, CONTENT_WIDTH, contentLeft, PRINT_RULES, type Side } from "../contract";
import { rect } from "../page-geometry";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { ROWS_BOTTOM } from "./beside-frame";
import { frame, onBaseline } from "./page-frame";
import { exampleBox } from "./variants";
import type { PageTemplate, StoryPlace } from "./template-types";

const LABEL_WIDTH = PRINT_RULES.label.w;
const LABEL_SIZE = TYPE_ROLES[PRINTED_ROLES.number].size;

export const POLYNOMIAL_STORY_TEMPLATE = "polynomial-stories-1x2";
export const POLYNOMIAL_STORY_EXAMPLE = "example-book-polynomial-stories-1x2";
export const STORY_EXAMPLE = "example-book-stories-1x2";
export const STORY_EXAMPLE_THREE_ROWS = "example-book-stories-1x3";
export const POLYNOMIAL_TRIPLE_STORY_EXAMPLE = "example-book-polynomial-stories-1x3";
export const POLYNOMIAL_TRIPLE_STORY_TEMPLATE = "book-polynomial-stories-1x3";
export const FRACTION_STORY_TEMPLATE = "fraction-stories-1x3";
export const WIDE_ANSWER_STORY_TEMPLATE = "stories-1x3-wide-answer";
export const NARROW_ANSWER_STORY_TEMPLATE = "stories-narrow-answer-1x3";
export const BOOK_STORY_TEMPLATE = "book-stories-1x3";
export const BOOK_FRACTION_STORY_TEMPLATE = "book-fraction-stories-1x3";
export const isFractionStoryTemplate = (id: string) => id === FRACTION_STORY_TEMPLATE || id === BOOK_FRACTION_STORY_TEMPLATE;
export const isFullStoryExample = (id: string) =>
  id === POLYNOMIAL_STORY_EXAMPLE || id === STORY_EXAMPLE || id === POLYNOMIAL_TRIPLE_STORY_EXAMPLE || id === STORY_EXAMPLE_THREE_ROWS;
export const isCompactStoryTemplate = (id: string) =>
  id.startsWith("book-") || id === EXAMPLE_WORKING_STORIES || isFullStoryExample(id);
export const COMPACT_STORY_FLOW = 54;
export const COMPACT_STORY_WORK = 84;
export const FRACTION_STORY_BOX = { w: 100.8, h: 42, reach: 8.4, unitGap: 9.6 };

export function storyUnitRect(question: StoryPlace["question"], answer: StoryPlace["answer"], fraction: boolean): StoryPlace["unit"] {
  const { gap, drop } = PRINT_RULES.story.unit;
  const x = answer.x + answer.w + (fraction ? FRACTION_STORY_BOX.unitGap : gap);
  const h = fraction ? PRINT_RULES.textHeight : answer.h;
  return rect(x, answer.y + (fraction ? (answer.h - h) / 2 : drop), question.x + question.w - x, h);
}

const STORIES = { top: 113.43, pitch: 198, h: 190 };
const STORY = PRINT_RULES.story;
const STORY_SIZE = TYPE_ROLES[PRINTED_ROLES.story].size;

export function storiesTemplate(id: string): PageTemplate<StoryPlace> {
  const fraction = isFractionStoryTemplate(id);
  const polynomialExample = id === POLYNOMIAL_STORY_EXAMPLE;
  const hasExample = isFullStoryExample(id);
  const polynomial = id === POLYNOMIAL_STORY_TEMPLATE || polynomialExample;
  const polynomialTriple = id === POLYNOMIAL_TRIPLE_STORY_TEMPLATE || id === POLYNOMIAL_TRIPLE_STORY_EXAMPLE;
  const compact = isCompactStoryTemplate(id);
  const { w: standardWidth, h: standardHeight, reach: clearRight } = fraction ? FRACTION_STORY_BOX : STORY.answer;
  const h = id === POLYNOMIAL_TRIPLE_STORY_EXAMPLE ? PRINT_RULES.answer.minHeight : standardHeight;
  const lift = id === STORY_EXAMPLE_THREE_ROWS ? standardHeight - PRINT_RULES.answer.minHeight : 0;
  const wideUnit = id === NARROW_ANSWER_STORY_TEMPLATE;
  const { extra, perCharacter, minWidth } = PRINT_RULES.answer;
  const w = polynomial ? 24 * perCharacter + extra :
    polynomialTriple ? 10 * perCharacter + extra :
      id === WIDE_ANSWER_STORY_TEMPLATE ? extra + 5 * perCharacter :
        wideUnit ? minWidth : standardWidth;
  const workGap = wideUnit ? 1 : 4;
  const top = hasExample ? PRINT_RULES.example.top + PRINT_RULES.example.h + PRINT_RULES.frame.gap
    : polynomial ? 94 : STORIES.top;
  const rowCount = polynomial || id === STORY_EXAMPLE ? 2 : 3;
  const pitch = polynomial || hasExample ? (ROWS_BOTTOM - top) / rowCount : STORIES.pitch;
  const place = (s: Side, i: number): StoryPlace => {
    const x = contentLeft(s);
    const y = top + i * pitch;
    const left = x + LABEL_WIDTH;
    const flow = rect(left, y + STORY.top, x + CONTENT_WIDTH - left, compact ? COMPACT_STORY_FLOW : STORY.flow.h);
    const { answer: A } = STORY;
    const answerX = polynomialTriple ? x + CONTENT_WIDTH - w - clearRight - 4 : x + A.x;
    const answer = polynomial ? rect(x + CONTENT_WIDTH - w - 24, y + pitch - h - 12, w, h)
      : rect(answerX, flow.y + A.top - lift, w, h);
    const clear = PRINT_RULES.reach;
    const reach = rect(answer.x - clear.left, answer.y - A.above, w + clear.left + clearRight, h + A.above + (compact ? 3.5 : clear.bottom));
    const workTop = flow.y + flow.h + STORY.gap;
    const work = polynomial ? rect(left, workTop, x + CONTENT_WIDTH - left, reach.y - workGap - workTop) :
      rect(left, workTop, reach.x - workGap - left, compact ? COMPACT_STORY_WORK : PRINT_RULES.storyWork.h);
    const height = polynomial ? pitch : compact ? Math.max(reach.y + reach.h, work.y + work.h) - y : STORIES.h;
    const question = rect(left, y, x + CONTENT_WIDTH - left, height);
    const firstLine = flow.y + 1.005 * STORY_SIZE;
    return {
      slot: rect(x, y, CONTENT_WIDTH, height), label: onBaseline(x, firstLine, LABEL_WIDTH, STORY.label, LABEL_SIZE), flow, work,
      question, unit: storyUnitRect(question, answer, fraction),
      answer, reach,
    };
  };
  const side = (s: Side) => ({ frame: frame(s), places: Array.from({ length: rowCount }, (_, i) => place(s, i)),
    ...(hasExample && { example: exampleBox(s) }) });
  const characters = Math.floor((w - extra + 1e-6) / perCharacter);
  return { id, faces: ["story"], holds: { "characters in an answer": characters }, sides: { front: side("front"), back: side("back") } };
}
