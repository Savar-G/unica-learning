import { WORKED_SYSTEMS, type FieldsFace, type Region } from "../contract";
import { canonicalJson } from "../hash";
import { systemDrawing } from "../layout/system-working";
import { PRINTED_ROLES } from "../type-roles";
import type { Area } from "./face-print";
import { near } from "./rects";

function sameRect(a: Region["rect"], b: Region["rect"]): boolean {
  return near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);
}

export function checkSystemPrint(
  template: string, number: number, face: FieldsFace, slot: Region, label: Region, question: Region,
  freeWork: Region | undefined, areas: ReadonlyMap<string, Area>, tell: (problem: string) => void,
): void {
  const drawing = systemDrawing(slot.rect, face, template !== WORKED_SYSTEMS);
  if (!drawing) {
    tell(`question ${number} needs space for its system and working`);
    return;
  }
  const { place: expected, ink: wanted, work } = drawing;
  const tag = label.ink[0];
  if (!sameRect(label.rect, expected.label) || label.ink.length !== 1 || tag?.kind !== "text" ||
      tag.role !== PRINTED_ROLES.number || tag.align !== "left" || !sameRect(tag.rect, expected.label)) {
    tell(`question ${number} must put its number beside the first equation`);
  }
  if (!sameRect(question.rect, expected.question) || canonicalJson(question.ink) !== canonicalJson(wanted)) {
    tell(`question ${number} must print its full equations, guides and variable labels in order`);
  }
  if (!freeWork || !sameRect(freeWork.rect, work)) tell(`question ${number} must leave working below all answer reaches`);
  for (const [i, row] of face.rows.entries()) {
    const area = areas.get(row.blank), wantedArea = expected.fields[i].area;
    if (!area || !sameRect(area.answer, wantedArea.answer) || !sameRect(area.reach, wantedArea.reach)) {
      tell(`question ${number} must keep the ${row.blank} answer and its reach in the assigned place`);
    }
  }
}
