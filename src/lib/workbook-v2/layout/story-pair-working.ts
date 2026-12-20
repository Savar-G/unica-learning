import { CONTENT_WIDTH, isFactoringGuide, FACTORING_GUIDE_EXAMPLE, contentLeft, PRINT_RULES, WORKED_STORY_PAIRS, STORY_PAIR_REVIEW, FRACTION_STORY_PAIRS, STORY_PAIR_EXAMPLE, isStoryTripleTemplate, STORY_TRIPLE_EXAMPLE, FRACTION_STORY_PAIR_EXAMPLE, wordToken, type Ink, type FieldsFace, type Rect, type Side } from "../contract";
import { rect } from "../page-geometry";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { areaAt } from "./answer-area";
import { ROWS_BOTTOM } from "./beside-frame";
import { frame, onBaseline } from "./page-frame";
import type { FieldsPlace, PageTemplate } from "./template-types";
import { roleAdvanceWidth, roleTextWidth } from "./text-width";
import { exampleBox } from "./variants";

const ROWS = 2;
const TOP = 93;
const FLOW_HEIGHT = 69;
const withFractions = (id: string) => id === FRACTION_STORY_PAIRS || id === FRACTION_STORY_PAIR_EXAMPLE;
const hasExample = (id: string) => id === STORY_PAIR_EXAMPLE || id === STORY_TRIPLE_EXAMPLE ||
  id === FRACTION_STORY_PAIR_EXAMPLE || id === FACTORING_GUIDE_EXAMPLE;
export const storyExampleBox = (side: Side, id: string) => {
  if (!hasExample(id)) return undefined;
  const box = exampleBox(side);
  if (id === STORY_TRIPLE_EXAMPLE) return { ...box, h: box.h + 65 };
  return id === STORY_PAIR_EXAMPLE || id === FRACTION_STORY_PAIR_EXAMPLE ? { ...box, h: box.h + 39 } : box;
};
const compactRows = (id: string) => id === STORY_PAIR_REVIEW || id === FRACTION_STORY_PAIRS;
const REVIEW_FLOW_HEIGHT = 57;
const ANSWER_CHARACTERS = 4;
const CAPTION_HEIGHT = PRINT_RULES.textHeight;
const guideAnswerCharacters = 16;
const columnsOf = (id: string) => isStoryTripleTemplate(id) ? 3 : 2;
const answerCharacters = (id: string) => isFactoringGuide(id) ? guideAnswerCharacters : withFractions(id) ? 5 : ANSWER_CHARACTERS;
const FOOT = PRINT_RULES.answer.minHeight + PRINT_RULES.reach.top + PRINT_RULES.reach.bottom;
const INSET = PRINT_RULES.label.w + 4;

export const storyPairTokens = (prompt: string) => prompt.split(" ").map(wordToken);

export function storyPairCaption(label: Rect, text: string): Extract<Ink, { kind: "text" }> {
  const role = PRINTED_ROLES.fieldsLabel;
  // External (Geist Medium font metrics): a leading Y paints left of its advance.
  if (!text.startsWith("Y")) return { kind: "text", rect: label, role, text, align: "left" };
  const w = roleAdvanceWidth(text, role) + 0.5;
  return { kind: "text", rect: { ...label, w }, role, text, align: "right" };
}

export const TWO_SHOP_PROMPT_MAX = 340;
export function hasTwoShopPrompt(template: string, prompt: string): boolean {
  return template === WORKED_STORY_PAIRS && /^The same bunch of .+ was priced at two shops\./.test(prompt);
}

export function storyPairPlace(slot: Rect, template = WORKED_STORY_PAIRS, story = ""): FieldsPlace {
  const guide = isFactoringGuide(template);
  const flowHeight = guide ? 38 : compactRows(template) ? REVIEW_FLOW_HEIGHT : hasTwoShopPrompt(template, story) ? 103 : FLOW_HEIGHT;
  const captionHeight = guide ? TYPE_ROLES[PRINTED_ROLES.fieldsLabel].lineHeight : CAPTION_HEIGHT;
  const boxWidth = answerCharacters(template) * PRINT_RULES.answer.perCharacter + PRINT_RULES.answer.extra;
  const { x, y, w, h } = slot;
  const left = x + INSET;
  const width = w - INSET;
  const prompt = rect(left, y, width, flowHeight);
  const answerTop = y + h - FOOT + PRINT_RULES.reach.top - 4;
  const captionTop = answerTop - PRINT_RULES.reach.top - captionHeight - 4;
  const columns = columnsOf(template);
  const columnWidth = width / columns;
  const fields = Array.from({ length: columns }, (_, column) => {
    const guideGap = PRINT_RULES.reach.left + PRINT_RULES.reach.right + 8;
    const offset = column * (guide ? boxWidth + guideGap : columnWidth);
    const col = left + offset;
    const answerWidth = guide && column === 1 ? PRINT_RULES.answer.minWidth : boxWidth;
    return {
      label: rect(col + PRINT_RULES.reach.left, captionTop, Math.min(columnWidth, width - offset) - 16, captionHeight),
      area: areaAt(rect(col + PRINT_RULES.reach.left, answerTop, answerWidth, PRINT_RULES.answer.minHeight)),
    };
  });
  const workTop = y + flowHeight + 4;
  const work = rect(left, workTop, width, captionTop - 4 - workTop);
  const label = onBaseline(x, y + 1.005 * TYPE_ROLES[PRINTED_ROLES.story].size,
    PRINT_RULES.label.w, PRINT_RULES.story.label, TYPE_ROLES[PRINTED_ROLES.number].size);
  return { slot, label, question: rect(left, y, width, h), prompt, fields, rule: null, storyPair: { work } };
}

export function storyPairPlaces(side: Side, count: number, id = WORKED_STORY_PAIRS): FieldsPlace[] {
  const example = storyExampleBox(side, id);
  const top = example ? example.y + example.h + PRINT_RULES.frame.gap : TOP;
  const pitch = (ROWS_BOTTOM - top) / count;
  return Array.from({ length: count }, (_, i) => storyPairPlace(rect(contentLeft(side), top + i * pitch, CONTENT_WIDTH, pitch), id));
}

export function storyPairTemplate(id = WORKED_STORY_PAIRS): PageTemplate<FieldsPlace> {
  const side = (s: Side) => {
    const example = storyExampleBox(s, id);
    const count = id === FACTORING_GUIDE_EXAMPLE ? 3 : isFactoringGuide(id) ? 4 : compactRows(id) ? 3 : ROWS;
    return { frame: frame(s), places: storyPairPlaces(s, count, id), ...(example && { example }) };
  };
  return {
    id, faces: ["fields"],
    holds: { rows: columnsOf(id), "characters in the prompt": isFactoringGuide(id) ? 100 : 240, "characters in a label": 24, "characters in an answer": answerCharacters(id) },
    sides: { front: side("front"), back: side("back") },
  };
}

export function storyPairRowsFit(place: FieldsPlace, face: FieldsFace, template = WORKED_STORY_PAIRS): boolean {
  const required = isFactoringGuide(template) ? 1 : place.fields.length;
  const variableBoxes = withFractions(template) && face.rows.every((row, i) => row.blank === "xy"[i]);
  return face.rows.length >= required && face.rows.length <= place.fields.length && !face.prompt.includes("\n") && face.rows.every(({ label, blank }, i) =>
    (variableBoxes || blank === `blank-${i + 1}`) && storyPairCaption(place.fields[i].label, label).rect.w <= place.fields[i].label.w && roleTextWidth(label, PRINTED_ROLES.fieldsLabel) <= place.fields[i].label.w);
}
