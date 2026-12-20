import { PRINT_RULES, type Answer, type FieldsFace, type Ink, type Rect } from "../contract";
import { PRINTED_ROLES, type TypeRoleName } from "../type-roles";
import { areaAt } from "./answer-area";
import { diagramInk } from "./length-diagram";
import { roleTextWidth } from "./text-width";

export function proofDiagram(question: Rect, sides: string): { rect: Rect; ink: Ink[] } | null {
  const match = /^The legs are ([a-z]) and ([a-z])\. The hypotenuse is ([a-z])\.$/.exec(sides);
  if (!match) return null;
  const [, a, b, c] = match;
  const rect = { x: question.x + question.w - 89, y: question.y + 1, w: 88, h: 103 };
  const outer = [[12, 11], [75, 11], [75, 74], [12, 74], [12, 11]] as const;
  const inner = [[35, 11], [75, 34], [52, 74], [12, 51], [35, 11]] as const;
  const ink = diagramInk(rect, {
    segments: [outer, inner].flatMap(poly => poly.slice(1).map((end, i) => [poly[i], end] as const)),
    labels: [],
  });
  const labels = [
    [19, 0, a], [51, 0, b], [51, 31, c],
    [2, 25, b], [2, 59, a], [78, 16, a], [78, 49, b],
    [20, 76, b], [56, 76, a], [30, 88, `${a} + ${b}`],
  ] as const;
  for (const [x, y, text] of labels) {
    ink.push({ kind: "text", rect: { x: rect.x + x, y: rect.y + y - 1, w: x === 30 ? 30 : 8, h: 12 },
      role: PRINTED_ROLES.graphNumber, text, align: "center" });
  }
  return { rect: { ...rect, y: rect.y - 1, h: rect.h + 1 }, ink };
}

export function proofDrawing(slot: Rect, face: FieldsFace, answer: Answer) {
  const label = { x: slot.x, y: slot.y + 2, w: PRINT_RULES.label.w, h: 16 };
  const x = label.x + label.w + 4;
  const w = slot.x + slot.w - x - 4;
  const question = { x, y: slot.y, w, h: 305 };
  const ink: Ink[] = [];
  const text = (value: string, y: number, role: TypeRoleName, left = x, h = 16) => {
    const width = roleTextWidth(value, role);
    ink.push({ kind: "text", rect: { x: left, y: slot.y + y, w: width, h }, text: value, role, align: "left" });
  };
  const choiceIndex = answer.parts.length - 2;
  const choice = answer.parts[choiceIndex];
  const equation = answer.parts.at(-1);
  if ((choiceIndex !== 1 && choiceIndex !== 3) || face.rows.length !== answer.parts.length ||
      choice?.kind !== "proof-reason" || choice.options?.length !== 3 ||
      equation?.kind !== "proof-equation" || question.h > slot.h) return null;

  const lines = face.prompt.split("\n");
  const diagram = proofDiagram(question, lines[1]);
  if (!diagram) return null;
  lines.forEach((line, i) => text(line, 16 * i, PRINTED_ROLES.expression));
  const guided = choiceIndex === 3;
  const areas = guided ? [
    { x: x + 8, y: slot.y + 69, w: 130, h: 40 },
    { x: x + 181, y: slot.y + 69, w: 72, h: 40 },
  ] : [];
  if (guided) {
    text(face.rows[0].label, 48, PRINTED_ROLES.graphNote, areas[0].x, 11);
    text(face.rows[1].label, 48, PRINTED_ROLES.graphNote, areas[1].x, 11);
  }
  const row = face.rows[choiceIndex - 1].label;
  const triangleY = 129;
  text(row, triangleY + 12, PRINTED_ROLES.fieldsLabel);
  const triangleX = x + roleTextWidth(row, PRINTED_ROLES.fieldsLabel) + 12;
  areas.push({ x: triangleX, y: slot.y + triangleY, w: 94, h: 40 });
  const whyY = 179;
  const finishY = 248;
  text(face.rows[choiceIndex].label, whyY, PRINTED_ROLES.expression);
  text(face.rows[choiceIndex + 1].label, finishY, PRINTED_ROLES.expression);
  const parts = [
    ...areas.map((box, i) => ({ name: answer.parts[i].name, choice: false, area: areaAt(box) })),
    { name: choice.name, choice: true, area: areaAt({ x: x + 8, y: slot.y + whyY + 16, w: w - 28, h: 40 }) },
    { name: equation.name, choice: false, area: areaAt({ x: x + 178, y: slot.y + finishY + 7, w: w - 178 - PRINT_RULES.reach.right, h: 40 }) },
  ];
  choice.options.forEach((option, i) => {
    const y = whyY + 17 + 16 * Math.floor(i / 2);
    const left = x + (i === 1 ? 201 : 10);
    ink.push({ kind: "outline", rect: { x: left, y: slot.y + y + 3, w: 10, h: 10 }, color: "black", width: 1 });
    text(option.label, y, PRINTED_ROLES.graphNote, left + 16);
  });
  if (ink.some(mark => mark.rect.x + mark.rect.w > x + w ||
      (mark.rect.y < diagram.rect.y + diagram.rect.h && mark.rect.x + mark.rect.w > diagram.rect.x)) ||
      parts.some(part => part.area.answer.w < PRINT_RULES.answer.minWidth)) return null;
  return { ink: [...ink, ...diagram.ink], label, question, parts };
}
