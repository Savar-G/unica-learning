import { PRINT_RULES, type Answer, type FieldsFace, type Ink, type Rect } from "../contract";
import { PRINTED_ROLES, type TypeRoleName } from "../type-roles";
import { areaAt } from "./answer-area";
import { roleTextWidth } from "./text-width";

export function proofDrawing(slot: Rect, face: FieldsFace, answer: Answer) {
  const label = { x: slot.x, y: slot.y + 2, w: PRINT_RULES.label.w, h: 16 };
  const x = label.x + label.w + 4;
  const w = slot.x + slot.w - x - 4;
  const question = { x, y: slot.y, w, h: 274 };
  const ink: Ink[] = [];
  const text = (value: string, y: number, role: TypeRoleName, left = x) => {
    const width = roleTextWidth(value, role);
    ink.push({ kind: "text", rect: { x: left, y: slot.y + y, w: width, h: 16 }, text: value, role, align: "left" });
  };
  const [expression, choice, equation] = answer.parts;
  if (face.rows.length !== 3 || !expression || choice?.kind !== "proof-reason" || !choice.options || !equation ||
      choice.options.length !== 3 || answer.parts.length !== 3 || question.h > slot.h) return null;

  face.prompt.split("\n").forEach((line, i) => text(line, 2 + 16 * i, PRINTED_ROLES.expression));
  text(face.rows[0].label, 72, PRINTED_ROLES.fieldsLabel);
  text(face.rows[1].label, 110, PRINTED_ROLES.expression);
  text(face.rows[2].label, 198, PRINTED_ROLES.expression);
  const parts = [
    { name: expression.name, choice: false, area: areaAt({ x: x + 235, y: slot.y + 60, w: w - 235 - PRINT_RULES.reach.right, h: 40 }) },
    { name: choice.name, choice: true, area: areaAt({ x: x + 8, y: slot.y + 136, w: w - 28, h: 52 }) },
    { name: equation.name, choice: false, area: areaAt({ x: x + 65, y: slot.y + 224, w: w - 65 - PRINT_RULES.reach.right, h: 40 }) },
  ];
  choice.options.forEach((option, i) => {
    const y = 137 + 17 * i;
    ink.push({ kind: "outline", rect: { x: x + 10, y: slot.y + y + 3, w: 10, h: 10 }, color: "black", width: 1 });
    text(option.label, y, PRINTED_ROLES.fieldsLabel, x + 26);
  });
  if (ink.some(mark => mark.rect.x + mark.rect.w > x + w)) return null;
  return { ink, label, question, parts };
}
