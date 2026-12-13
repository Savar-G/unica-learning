import type { FieldsFace, Region } from "../contract";
import { systemLines, systemPlace } from "../layout/system-working";
import { PRINTED_ROLES } from "../type-roles";
import type { Area } from "./face-print";
import { near } from "./rects";

function sameRect(a: Region["rect"], b: Region["rect"]): boolean {
  return near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);
}

export function checkSystemPrint(
  number: number, face: FieldsFace, slot: Region, label: Region, question: Region,
  work: Region | undefined, areas: ReadonlyMap<string, Area>, tell: (problem: string) => void,
): void {
  const content = systemLines(face);
  const expected = systemPlace(slot.rect, face.rows.length);
  const drawing = expected.system;
  const tag = label.ink[0];
  if (!sameRect(label.rect, expected.label) || label.ink.length !== 1 || tag?.kind !== "text" ||
      tag.role !== PRINTED_ROLES.number || tag.align !== "left" || !sameRect(tag.rect, expected.label)) {
    tell(`question ${number} must put its number beside the first equation`);
  }
  const wanted = content && drawing ? [...content.map((text, i) => [text, drawing.lines[i]] as const),
    ...face.rows.map(({ label }, i) => [label, expected.fields[i].label] as const)] : [];
  if (question.ink.length !== wanted.length || question.ink.some((ink, i) => {
    const part = wanted[i];
    return !part || ink.kind !== "text" || ink.text !== part[0] || ink.role !== PRINTED_ROLES.tokens ||
      ink.align !== "left" || !sameRect(ink.rect, part[1]);
  })) tell(`question ${number} must print its full equations and variable labels in order`);
  if (!work || !drawing || !sameRect(work.rect, drawing.work)) tell(`question ${number} must leave working below all answer reaches`);
  for (const [i, row] of face.rows.entries()) {
    const area = areas.get(row.blank), wantedArea = expected.fields[i].area;
    if (!area || !sameRect(area.answer, wantedArea.answer) || !sameRect(area.reach, wantedArea.reach)) {
      tell(`question ${number} must keep the ${row.blank} answer and its reach in the assigned place`);
    }
  }
}
