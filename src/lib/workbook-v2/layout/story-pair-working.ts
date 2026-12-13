import { CONTENT_WIDTH, contentLeft, PRINT_RULES, WORKED_STORY_PAIRS, wordToken, type FieldsFace, type Rect, type Side } from "../contract";
import { rect } from "../page-geometry";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { areaAt } from "./answer-area";
import { ROWS_BOTTOM } from "./beside-frame";
import { frame, onBaseline } from "./page-frame";
import type { FieldsPlace, PageTemplate } from "./template-types";
import { roleTextWidth } from "./text-width";

const ROWS = 2;
const TOP = 93;
const FLOW_HEIGHT = 69;
const ANSWER_CHARACTERS = 4;
const CAPTION_HEIGHT = PRINT_RULES.textHeight;
const BOX_WIDTH = ANSWER_CHARACTERS * PRINT_RULES.answer.perCharacter + PRINT_RULES.answer.extra;
const FOOT = PRINT_RULES.answer.minHeight + PRINT_RULES.reach.top + PRINT_RULES.reach.bottom;
const INSET = PRINT_RULES.label.w + 4;

export const storyPairTokens = (prompt: string) => prompt.split(" ").map(wordToken);

export function storyPairPlace(slot: Rect): FieldsPlace {
  const { x, y, w, h } = slot;
  const left = x + INSET;
  const width = w - INSET;
  const prompt = rect(left, y, width, FLOW_HEIGHT);
  const answerTop = y + h - FOOT + PRINT_RULES.reach.top - 4;
  const captionTop = answerTop - PRINT_RULES.reach.top - CAPTION_HEIGHT - 4;
  const fields = [0, 1].map(column => {
    const col = left + column * width / 2;
    return {
      label: rect(col + PRINT_RULES.reach.left, captionTop, width / 2 - 16, CAPTION_HEIGHT),
      area: areaAt(rect(col + PRINT_RULES.reach.left, answerTop, BOX_WIDTH, PRINT_RULES.answer.minHeight)),
    };
  });
  const workTop = y + FLOW_HEIGHT + 4;
  const work = rect(left, workTop, width, captionTop - 4 - workTop);
  const label = onBaseline(x, y + 1.005 * TYPE_ROLES[PRINTED_ROLES.story].size,
    PRINT_RULES.label.w, PRINT_RULES.story.label, TYPE_ROLES[PRINTED_ROLES.number].size);
  return { slot, label, question: rect(left, y, width, h), prompt, fields, rule: null, storyPair: { work } };
}

export function storyPairPlaces(side: Side, count: number): FieldsPlace[] {
  const pitch = (ROWS_BOTTOM - TOP) / count;
  return Array.from({ length: count }, (_, i) => storyPairPlace(rect(contentLeft(side), TOP + i * pitch, CONTENT_WIDTH, pitch)));
}

export function storyPairTemplate(): PageTemplate<FieldsPlace> {
  const side = (s: Side) => ({ frame: frame(s), places: storyPairPlaces(s, ROWS) });
  return {
    id: WORKED_STORY_PAIRS, faces: ["fields"],
    holds: { rows: 2, "characters in the prompt": 240, "characters in a label": 24, "characters in an answer": ANSWER_CHARACTERS },
    sides: { front: side("front"), back: side("back") },
  };
}

export function storyPairRowsFit(place: FieldsPlace, face: FieldsFace): boolean {
  return face.rows.length === 2 && !face.prompt.includes("\n") && face.rows.every(({ label, blank }, i) =>
    blank === `blank-${i + 1}` && roleTextWidth(label, PRINTED_ROLES.fieldsLabel) <= place.fields[i].label.w);
}
