import { CONTENT_WIDTH, contentLeft, PRINT_RULES, EXAMPLE_LINKED_CALCULATIONS, isLinkedCalculationsTemplate, EXAMPLE_MODEL_STORIES, isModelStoryTemplate, WORKED_STORY_PAIRS, FACTORING_GUIDE_EXAMPLE, isFactoringGuide, wordToken, type Answer, type Face, type FieldsFace, type Rect, type Side } from "../contract";
import { rect } from "../page-geometry";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { areaAt } from "./answer-area";
import { ROWS_BOTTOM } from "./beside-frame";
import { frame, onBaseline } from "./page-frame";
import type { AnswerArea, FieldsPlace, PageTemplate } from "./template-types";
import { roleTextWidth } from "./text-width";
import { exampleBox } from "./variants";

const ROWS = 2;
const TOP = 93;
const FLOW_HEIGHT = 69;
const COMPACT_LINKED_ANSWER_OFFSET = 167;
const ANSWER_CHARACTERS = 4;
const CAPTION_HEIGHT = PRINT_RULES.textHeight;
const guideAnswerCharacters = 16;
const answerCharacters = (template: string) => isFactoringGuide(template) ? guideAnswerCharacters : isModelStoryTemplate(template) ? 26 : ANSWER_CHARACTERS;
const FOOT = PRINT_RULES.answer.minHeight + PRINT_RULES.reach.top + PRINT_RULES.reach.bottom;
const INSET = PRINT_RULES.label.w + 4;

export const storyPairTokens = (prompt: string) => prompt.split(" ").map(wordToken);

export const compactLinkedPractice = (face: Face | undefined): boolean =>
  face?.kind === "fields" && face.prompt === "Evaluate both expressions.";

export function storyPairPlace(slot: Rect, template = WORKED_STORY_PAIRS, compact = false, standardMath = false): FieldsPlace {
  const guide = isFactoringGuide(template);
  const model = isModelStoryTemplate(template);
  const stacked = model || isLinkedCalculationsTemplate(template);
  const measuredModel = model && standardMath;
  const flowHeight = compact ? 20 : guide ? 38 : measuredModel ? 73 : template === EXAMPLE_MODEL_STORIES ? 58 : FLOW_HEIGHT;
  const captionHeight = guide ? TYPE_ROLES[PRINTED_ROLES.fieldsLabel].lineHeight : measuredModel ? 16 : CAPTION_HEIGHT;
  const boxWidth = answerCharacters(template) * PRINT_RULES.answer.perCharacter + PRINT_RULES.answer.extra;
  const { x, y, w, h } = slot;
  const left = x + INSET;
  const width = w - INSET;
  const prompt = rect(left, y, width, flowHeight);
  const answerTop = y + h - FOOT + PRINT_RULES.reach.top - 4;
  const fieldTop = compact ? Math.min(answerTop - 54, y + COMPACT_LINKED_ANSWER_OFFSET) : answerTop;
  const captionTop = fieldTop - PRINT_RULES.reach.top - captionHeight - 4;
  const fields = [0, 1].map(column => {
    if (stacked) {
      const pitch = PRINT_RULES.answer.minHeight + captionHeight + 24;
      const y = fieldTop - (1 - column) * pitch;
      const backQr = frame("back").qr;
      const modelInset = backQr.x + backQr.w - contentLeft("back") + 1;
      const x = (model ? Math.max(left, slot.x + modelInset) : left) + PRINT_RULES.reach.left;
      const labelWidth = slot.x + slot.w - x;
      return {
        label: rect(x, y - captionHeight - PRINT_RULES.reach.top - 3, labelWidth, captionHeight),
        area: areaAt(rect(x, y, model && column === 0
          ? labelWidth - PRINT_RULES.reach.right
          : ANSWER_CHARACTERS * PRINT_RULES.answer.perCharacter + PRINT_RULES.answer.extra, PRINT_RULES.answer.minHeight)),
      };
    }
    const guideGap = PRINT_RULES.reach.left + PRINT_RULES.reach.right + 8;
    const offset = column * (guide ? boxWidth + guideGap : width / 2);
    const col = left + offset;
    const answerWidth = guide && column === 1 ? PRINT_RULES.answer.minWidth : boxWidth;
    return {
      label: rect(col + PRINT_RULES.reach.left, captionTop, Math.min(width / 2, width - offset) - 16, captionHeight),
      area: areaAt(rect(col + PRINT_RULES.reach.left, answerTop, answerWidth, PRINT_RULES.answer.minHeight)),
    };
  });
  const workTop = y + flowHeight + 4;
  const work = rect(left, workTop, width, fields[0].label.y - 4 - workTop);
  const label = onBaseline(x, y + 1.005 * TYPE_ROLES[PRINTED_ROLES.story].size,
    PRINT_RULES.label.w, PRINT_RULES.story.label, TYPE_ROLES[PRINTED_ROLES.number].size);
  return { slot, label, question: rect(left, y, width, h), prompt, fields, rule: null, storyPair: { work, labelRole: standardMath && isLinkedCalculationsTemplate(template) ? PRINTED_ROLES.tokens : PRINTED_ROLES.fieldsLabel } };
}

function pairExample(id: string, side: Side): Rect | undefined {
  if (id === EXAMPLE_MODEL_STORIES) return exampleBox(side, "story");
  if (id === EXAMPLE_LINKED_CALCULATIONS) return exampleBox(side, "fraction");
  return id === FACTORING_GUIDE_EXAMPLE ? exampleBox(side) : undefined;
}

export function storyPairPlaces(side: Side, count: number, id = WORKED_STORY_PAIRS, faces: readonly Face[] = []): FieldsPlace[] {
  const example = pairExample(id, side);
  const top = example ? example.y + example.h + PRINT_RULES.frame.gap : TOP;
  const pitch = (ROWS_BOTTOM - top) / count;
  return Array.from({ length: count }, (_, i) => storyPairPlace(rect(contentLeft(side), top + i * pitch, CONTENT_WIDTH, pitch), id, isLinkedCalculationsTemplate(id) && compactLinkedPractice(faces[i]), faces.length > 0));
}

export function storyPairTemplate(id = WORKED_STORY_PAIRS): PageTemplate<FieldsPlace> {
  const side = (s: Side) => {
    const example = pairExample(id, s);
    const count = isFactoringGuide(id) ? example ? 3 : 4 : ROWS;
    return { frame: frame(s), places: storyPairPlaces(s, count, id), ...(example && { example }) };
  };
  return {
    id, faces: ["fields"],
    holds: { rows: 2, "characters in the prompt": isFactoringGuide(id) ? 100 : 240, "characters in a label": 24, "characters in an answer": answerCharacters(id) },
    sides: { front: side("front"), back: side("back") },
  };
}

export function modelSolutionArea(area: AnswerArea, blank: string, answer: Answer): AnswerArea {
  if (blank !== "x" || answer.parts[0]?.kind !== "linear-model") return area;
  const solution = answer.parts.find(part => part.name === blank);
  if (!solution) return area;
  const width = PRINT_RULES.answer.extra + PRINT_RULES.answer.perCharacter * solution.value.length;
  return width <= area.answer.w ? area : areaAt({ ...area.answer, w: width });
}

export function storyPairRowsFit(place: FieldsPlace, face: FieldsFace, template = WORKED_STORY_PAIRS): boolean {
  const required = isFactoringGuide(template) ? 1 : place.fields.length;
  return face.rows.length >= required && face.rows.length <= place.fields.length && !face.prompt.includes("\n") && face.rows.every(({ label, blank }, i) =>
    blank === (isModelStoryTemplate(template) && i === 1 ? "x" : `blank-${i + 1}`) && roleTextWidth(label, place.storyPair?.labelRole ?? PRINTED_ROLES.fieldsLabel) <= place.fields[i].label.w);
}
