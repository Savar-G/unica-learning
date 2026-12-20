import { isFactoringGuide, isLinkedCalculationsTemplate, PRINT_RULES, type Answer, type FieldsFace, type Region } from "../contract";
import { compactLinkedPractice, modelSolutionArea, storyPairPlace, storyPairTokens } from "../layout/story-pair-working";
import { PRINTED_ROLES } from "../type-roles";
import type { Area } from "./face-print";
import { sameRect } from "./rects";

export function checkStoryPairPrint(
  number: number, answer: Answer, face: FieldsFace, slot: Region, label: Region, question: Region,
  work: Region | undefined, areas: ReadonlyMap<string, Area>, tell: (problem: string) => void, template?: string, fullEqualsClearance = false,
): void {
  const compact = fullEqualsClearance && !!template && isLinkedCalculationsTemplate(template) && compactLinkedPractice(face);
  const expected = storyPairPlace(slot.rect, template, compact, fullEqualsClearance);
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
    const fitted = field && modelSolutionArea(field.area, row.blank, answer);
    if (!fitted || mark?.kind !== "text" || mark.text !== row.label || mark.role !== expected.storyPair?.labelRole ||
        mark.align !== "left" || !sameRect(mark.rect, field.label) || !area ||
        !sameRect(area.answer, fitted.answer) || !sameRect(area.reach, fitted.reach)) {
      tell(`question ${number} must keep each quantity and reach under its caption`);
    }
  }
}
