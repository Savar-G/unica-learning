import type { BookItem } from "../contract";
import type { PlannedSheet } from "./build-pages";
import { referenceAlignedSheets } from "./reference-label-gap";

const CONVERSION_DIRECTIONS: Readonly<Record<string, string>> = {
  "frac.to-mixed": "Write a mixed or whole number",
  "frac.to-improper": "Write an improper fraction",
  "frac.reduce": "Simplify",
  "frac.reduce-once": "Reduce once",
  "mul.column-two-digit": "Multiply",
};

function conversionInstruction(items: readonly BookItem[]): string | undefined {
  if (!items.some(({ shape }) => shape === "frac.to-mixed" || shape === "frac.to-improper")) return;
  const groups: { first: number; last: number; direction: string }[] = [];
  for (const { number, shape } of items) {
    const direction = CONVERSION_DIRECTIONS[shape];
    if (!direction) return;
    const previous = groups.at(-1);
    if (previous?.direction === direction) previous.last = number;
    else groups.push({ first: number, last: number, direction });
  }
  return groups.length === 1 ? groups[0].direction + "." : groups.map(({ first, last, direction }) =>
    (first === last ? String(first) : first + "–" + last) + " " + direction.toLowerCase() + ".").join(" ");
}

export function levelSixPages(sheets: readonly PlannedSheet[]): PlannedSheet[] {
  return referenceAlignedSheets(sheets).map(entry => {
    const { sheet, items } = entry;
    const face = (side: "front" | "back") => {
      const planned = sheet[side];
      const onSide = items.filter(item => item.side === side);
      const instruction = planned.instruction === "Find the missing value. Check it in the equation." && sheet.topic.code === "6-18"
        ? "Find x. Check it in the equation."
        : planned.instruction === "Substitute the value. Write the common value." && sheet.topic.code === "6-18"
          ? "Use the given x. Write the value of both sides."
          : conversionInstruction(onSide) ?? planned.instruction;
      return { ...planned, instruction };
    };
    return { ...entry, sheet: { ...sheet, front: face("front"), back: face("back") } };
  });
}
