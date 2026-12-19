import { isWorkingMath, WORKING_MIXED, type BookItem } from "../contract";
import type { PlannedSheet } from "./build-pages";
import { referenceAlignedSheets } from "./reference-label-gap";
import { rewriteTerms } from "./fraction-rewrite-place";
import { workingAnswerBox } from "./stacked-working";

const GROUP_DIRECTIONS: Readonly<Record<string, string>> = {
  "frac.to-mixed": "Write a mixed or whole number",
  "frac.to-improper": "Write an improper fraction",
  "frac.reduce": "Simplify",
  "frac.reduce-once": "Reduce once",
  "mul.column-two-digit": "Multiply",
  "decimal.to-fraction": "Write a fraction or mixed number",
  "decimal.place-name": "Name the last digit’s place",
  "decimal.expression": "Calculate and simplify",
  "lcm.three": "Find the LCM",
  "frac.rewrite-three": "Fill in the numerators",
  "frac.expression": "Add and simplify",
};

function groupInstruction(items: readonly BookItem[], split: boolean): string | undefined {
  const conversion = items.some(({ shape }) => shape === "frac.to-mixed" || shape === "frac.to-improper")
    || (items.some(({ shape }) => shape === "decimal.to-fraction") && items.some(({ shape }) => shape !== "decimal.to-fraction"));
  if (!conversion && !split) return;
  const groups: { first: number; last: number; direction: string }[] = [];
  for (const { number, shape } of items) {
    const direction = GROUP_DIRECTIONS[shape];
    if (!direction) return;
    const previous = groups.at(-1);
    if (previous?.direction === direction) previous.last = number;
    else groups.push({ first: number, last: number, direction });
  }
  return groups.length === 1 ? groups[0].direction + "." : groups.map(({ first, last, direction }) =>
    (first === last ? String(first) : first + "–" + last) + " " + direction.toLowerCase() + ".").join(" ");
}

function workingInstruction(original: string, topic: string, items: readonly BookItem[]): string {
  if (topic === "6-18") {
    if (original === "Find the missing value. Check it in the equation.") return "Find x. Check it in the equation.";
    if (original === "Substitute the value. Write the common value.") return "Use the given x. Write the value of both sides.";
  }
  if (original === "Follow the direction for each group." && items.length > 0 && items.every(item => item.shape === "decimal.from-fraction")) {
    return "Calculate. Write each answer as a decimal.";
  }
  return groupInstruction(items, original === "Follow the direction for each group.") ?? original;
}

export function levelSixPages(sheets: readonly PlannedSheet[]): PlannedSheet[] {
  return referenceAlignedSheets(sheets).map(entry => {
    const { sheet, items } = entry;
    const face = (side: "front" | "back") => {
      const planned = sheet[side];
      const onSide = items.filter(item => item.side === side);
      const instruction = workingInstruction(planned.instruction, sheet.topic.code, onSide);
      const { id } = planned.template;
      const namePlace = onSide.some(item => item.shape === "decimal.place-name");
      const stacked = (isWorkingMath(id) || id === WORKING_MIXED) && !namePlace;
      const kinds = new Set(onSide.map(item => item.face.kind === "column" ? "column"
        : rewriteTerms(item.face)?.length === 3 ? "rewrite" : "equation"));
      const balance = !planned.note && (stacked && id === WORKING_MIXED && kinds.size > 1
        || isWorkingMath(id) && namePlace && onSide.some(item => item.shape !== "decimal.place-name"));
      const template = {
        ...planned.template,
        preserveTitleGap: true as const,
        ...(stacked && { stackedWorking: workingAnswerBox(onSide.filter(item => item.face.kind === "equation" && item.answer.parts.length === 1)) }),
        ...(balance && { equalWorkingGaps: true as const }),
      };
      return { ...planned, instruction, template, ...(balance && { rowFit: "balanced" as const }) };
    };
    return { ...entry, sheet: { ...sheet, front: face("front"), back: face("back") } };
  });
}
