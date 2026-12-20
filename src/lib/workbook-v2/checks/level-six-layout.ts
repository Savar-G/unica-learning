import type { BookItem, DrawnText, PageModel } from "../contract";
import { worksheetMinus } from "../layout/worksheet-math-ink";
import { bottom, EPSILON, near } from "./rects";
import type { PlacedTexts } from "./texts";

const INSTRUCTION_GAP = 8.5;
const SOLUTION_CLEARANCE = 6;

const drawnTop = (text: DrawnText) => text.start.y - text.natural.above;
const drawnBottom = (text: DrawnText) => text.start.y + text.natural.below;

export function levelSixPrintProblems(page: PageModel, items: readonly BookItem[], placed: PlacedTexts): string[] {
  if (!page.preserveTitleGap) return [];
  const texts = [
    ...placed.texts.filter(text => text.page === page),
    ...placed.maths.filter(text => text.page === page),
    ...placed.flows.filter(flow => flow.page === page).flatMap(({ region, pieces }) => pieces.map(({ drawn }) => ({ region, drawn }))),
  ];
  const problems: string[] = [];
  const instruction = texts.filter(t => t.region.role === "instruction").map(({ drawn }) => drawnBottom(drawn));
  const practice = texts.filter(t => t.region.role === "label" || t.region.role === "question").map(({ drawn }) => drawnTop(drawn));
  const gap = Math.min(...practice) - Math.max(...instruction);
  if (instruction.length && practice.length && gap < INSTRUCTION_GAP - EPSILON) {
    problems.push(`the instruction leaves ${gap.toFixed(2)} points before the first question and needs ${INSTRUCTION_GAP}`);
  }
  const example = page.regions.find(region => region.role === "example");
  if (example) {
    const border = example.ink.find(mark => mark.kind === "outline");
    const inside = bottom(example.rect) - (border?.kind === "outline" ? border.width / 2 : 0);
    const lowest = Math.max(...texts.filter(t => t.region === example).map(({ drawn }) => drawnBottom(drawn)));
    const clearance = inside - lowest;
    if (clearance < SOLUTION_CLEARANCE - EPSILON) {
      problems.push(`the Solution leaves ${clearance.toFixed(2)} points below its last line and needs ${SOLUTION_CLEARANCE}`);
    }
  }
  const onSide = items.filter(item => item.sheetId === page.sheetId && item.side === page.side && item.id.startsWith(page.id + "/"));
  if (onSide.some(item => item.shape === "decimal.place-name")) {
    const boxes = page.regions.filter(region => region.role === "answer");
    if (boxes.some(box => !near(box.rect.x, boxes[0].rect.x) || !near(box.rect.w, boxes[0].rect.w))) {
      problems.push("place names and calculations must share a rail and the same answer box width");
    }
  }
  if (onSide.some(item => item.shape === "decimal.stack") && onSide.some(item => item.shape === "decimal.from-fraction")) {
    const slots = page.regions.filter(region => region.role === "slot");
    if (slots.some(slot => !near(slot.rect.x, slots[0].rect.x)) ||
        new Set(slots.map(slot => slot.rect.y)).size !== slots.length) {
      problems.push("decimal conversions and calculations on the same side must use one practice column");
    }
  }
  for (const { region, drawn } of texts) {
    if ((region.role === "question" || region.role === "example") && worksheetMinus(drawn.text) !== drawn.text) {
      problems.push(`${region.id} prints a hyphen in place of a minus sign`);
    }
  }
  return problems;
}
