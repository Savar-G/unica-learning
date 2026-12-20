import { isFactoringGuide, PRINT_RULES, type FieldsFace, type Region } from "../contract";
import { storyPairCaption, storyPairPlace, storyPairTokens } from "../layout/story-pair-working";
import { PRINTED_ROLES } from "../type-roles";
import type { Area } from "./face-print";
import { sameRect } from "./rects";

export function checkStoryPairPrint(
  number: number, face: FieldsFace, slot: Region, label: Region, question: Region,
  work: Region | undefined, areas: ReadonlyMap<string, Area>, tell: (problem: string) => void, template?: string,
): void {
  const expected = storyPairPlace(slot.rect, template, face.prompt);
  const [prompt, ...captions] = question.ink;
  if (prompt?.kind !== "flow" || prompt.role !== PRINTED_ROLES.story || !sameRect(prompt.rect, expected.prompt) ||
      JSON.stringify(prompt.tokens) !== JSON.stringify(storyPairTokens(face.prompt))) {
    tell(`question ${number} must print its complete story above its working`);
  }
  const tag = label.ink[0];
  if (!sameRect(label.rect, expected.label) || label.ink.length !== 1 || tag?.kind !== "text" ||
      tag.role !== PRINTED_ROLES.number || tag.align !== "left" || !sameRect(tag.rect, expected.label)) {
    tell(`question ${number} must put its number beside the story`);
  }
  if (!work || !expected.storyPair || !sameRect(work.rect, expected.storyPair.work)) {
    tell(`question ${number} must leave working between the story and the answers`);
  } else if (template && isFactoringGuide(template) && work.rect.h < PRINT_RULES.workLine) {
    tell(`question ${number} needs a full line of working above the factoring answers`);
  }
  if (captions.length !== face.rows.length) tell(`question ${number} must have one caption for each quantity`);
  for (const [i, row] of face.rows.entries()) {
    const mark = captions[i], field = expected.fields[i], area = areas.get(row.blank);
    const caption = field && storyPairCaption(field.label, row.label);
    if (!caption || mark?.kind !== "text" || mark.text !== row.label || mark.role !== PRINTED_ROLES.fieldsLabel ||
        mark.align !== caption.align || !sameRect(mark.rect, caption.rect) || !area ||
        !sameRect(area.answer, field.area.answer) || !sameRect(area.reach, field.area.reach)) {
      tell(`question ${number} must keep each quantity and reach under its caption`);
    }
  }
}
