import { CONTENT_WIDTH, contentLeft, PRINT_RULES, WORKED_STORY_PAIRS, STORY_PAIR_REVIEW, FRACTION_STORY_PAIRS, STORY_PAIR_EXAMPLE, STORY_TRIPLE_TEMPLATE, wordToken, type FieldsFace, type Rect, type Side } from "../contract";
import { rect } from "../page-geometry";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { areaAt } from "./answer-area";
import { ROWS_BOTTOM } from "./beside-frame";
import { frame, onBaseline } from "./page-frame";
import type { FieldsPlace, PageTemplate } from "./template-types";
import { roleTextWidth } from "./text-width";
import { exampleBox } from "./variants";

const ROWS = 2;
const TOP = 93;
const FLOW_HEIGHT = 69;
const compactRows = (id: string) => id === STORY_PAIR_REVIEW || id === FRACTION_STORY_PAIRS;
const REVIEW_FLOW_HEIGHT = 57;
const ANSWER_CHARACTERS = 4;
const CAPTION_HEIGHT = PRINT_RULES.textHeight;
const columnsOf = (id: string) => id === STORY_TRIPLE_TEMPLATE ? 3 : 2;
const answerCharacters = (id: string) => id === FRACTION_STORY_PAIRS ? 5 : ANSWER_CHARACTERS;
const FOOT = PRINT_RULES.answer.minHeight + PRINT_RULES.reach.top + PRINT_RULES.reach.bottom;
const INSET = PRINT_RULES.label.w + 4;

export const storyPairTokens = (prompt: string) => prompt.split(" ").map(wordToken);

export function storyPairPlace(slot: Rect, template = WORKED_STORY_PAIRS): FieldsPlace {
  const flowHeight = compactRows(template) ? REVIEW_FLOW_HEIGHT : FLOW_HEIGHT;
  const boxWidth = answerCharacters(template) * PRINT_RULES.answer.perCharacter + PRINT_RULES.answer.extra;
  const { x, y, w, h } = slot;
  const left = x + INSET;
  const width = w - INSET;
  const prompt = rect(left, y, width, flowHeight);
  const answerTop = y + h - FOOT + PRINT_RULES.reach.top - 4;
  const captionTop = answerTop - PRINT_RULES.reach.top - CAPTION_HEIGHT - 4;
  const columns = columnsOf(template);
  const columnWidth = width / columns;
  const fields = Array.from({ length: columns }, (_, column) => {
    const col = left + column * columnWidth;
    return {
      label: rect(col + PRINT_RULES.reach.left, captionTop, columnWidth - 16, CAPTION_HEIGHT),
      area: areaAt(rect(col + PRINT_RULES.reach.left, answerTop, boxWidth, PRINT_RULES.answer.minHeight)),
    };
  });
  const workTop = y + flowHeight + 4;
  const work = rect(left, workTop, width, captionTop - 4 - workTop);
  const label = onBaseline(x, y + 1.005 * TYPE_ROLES[PRINTED_ROLES.story].size,
    PRINT_RULES.label.w, PRINT_RULES.story.label, TYPE_ROLES[PRINTED_ROLES.number].size);
  return { slot, label, question: rect(left, y, width, h), prompt, fields, rule: null, storyPair: { work } };
}

export function storyPairPlaces(side: Side, count: number, id = WORKED_STORY_PAIRS): FieldsPlace[] {
  const example = id === STORY_PAIR_EXAMPLE ? exampleBox(side) : undefined;
  const top = example ? example.y + example.h + PRINT_RULES.frame.gap : TOP;
  const pitch = (ROWS_BOTTOM - top) / count;
  return Array.from({ length: count }, (_, i) => storyPairPlace(rect(contentLeft(side), top + i * pitch, CONTENT_WIDTH, pitch), id));
}

export function storyPairTemplate(id = WORKED_STORY_PAIRS): PageTemplate<FieldsPlace> {
  const side = (s: Side) => {
    const example = id === STORY_PAIR_EXAMPLE ? exampleBox(s) : undefined;
    return { frame: frame(s), places: storyPairPlaces(s, compactRows(id) ? 3 : ROWS, id), ...(example && { example }) };
  };
  return {
    id, faces: ["fields"],
    holds: { rows: columnsOf(id), "characters in the prompt": 240, "characters in a label": 24, "characters in an answer": answerCharacters(id) },
    sides: { front: side("front"), back: side("back") },
  };
}

export function storyPairRowsFit(place: FieldsPlace, face: FieldsFace, template = WORKED_STORY_PAIRS): boolean {
  const variableBoxes = template === FRACTION_STORY_PAIRS && face.rows.every((row, i) => row.blank === "xy"[i]);
  return face.rows.length === place.fields.length && !face.prompt.includes("\n") && face.rows.every(({ label, blank }, i) =>
    (variableBoxes || blank === `blank-${i + 1}`) && roleTextWidth(label, PRINTED_ROLES.fieldsLabel) <= place.fields[i].label.w);
}
