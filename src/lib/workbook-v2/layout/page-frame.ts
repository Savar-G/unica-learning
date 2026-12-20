import { roleTextWidth } from "./text-width";
import { POLYNOMIAL_EXAMPLE_FOUR, SYSTEM_EXAMPLE, CONTENT_WIDTH, contentLeft, PRINT_RULES, SCAN_LAYOUT_VERSION, SCAN_LAYOUTS, TIME_FIELD, type Rect, type Side } from "../contract";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import type { PageFrame } from "./template-types";
import { roleAdvanceWidth } from "./text-width";

const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const { heading: HEADING, instruction: INSTRUCTION, footer: FOOTER } = PRINT_RULES.frame;

export function frame(side: Side): PageFrame {
  const left = contentLeft(side);
  return {
    heading: rect(left, HEADING.top, CONTENT_WIDTH, HEADING.h),
    instruction: rect(left, INSTRUCTION.top, CONTENT_WIDTH, INSTRUCTION.h),
    footer: rect(side === "front" ? left : left + CONTENT_WIDTH - FOOTER.w, FOOTER.top, FOOTER.w, FOOTER.h),
    qr: SCAN_LAYOUTS[SCAN_LAYOUT_VERSION][side].qr,
    timeLog: side === "front" ? TIME_FIELD : null,
  };
}

export const onBaseline = (x: number, baseline: number, w: number, h: number, size: number): Rect => rect(x, baseline - 0.355 * size - h / 2, w, h);

export function headingTexts(heading: Rect, code: string, timeLog: boolean, topicTitle = ""): { code: Rect; title: Rect } {
  const { baseline, title } = HEADING;
  const codeSize = TYPE_ROLES[PRINTED_ROLES.unitCode].size;
  const codeWidth = [...code].length * 0.6 * codeSize;
  const normalLeft = heading.x + Math.max(title.from, codeWidth + title.gap);
  const normalEnd = TIME_FIELD.rect.x - PRINT_RULES.frame.gap;
  const tight = timeLog && topicTitle.length > PRINT_RULES.maxTitleCharacters &&
    bestDayTitleSplit(topicTitle, normalEnd - normalLeft) === null;
  const tightGap = 2;
  const titleLeft = tight ? heading.x + codeWidth + 1 + tightGap : normalLeft;
  const end = timeLog ? (tight ? TIME_FIELD.rect.x - tightGap : normalEnd) : heading.x + heading.w;
  return {
    code: onBaseline(heading.x, baseline, codeWidth + 1, HEADING.text, codeSize),
    title: onBaseline(titleLeft, baseline, end - titleLeft, HEADING.text, TYPE_ROLES[PRINTED_ROLES.heading].size),
  };
}

export const TITLE_ESTIMATE_BAND = 0.03;
export const WRAPPED_DAY_TITLE = { top: 31, line: 16 } as const;

const INCOMPLETE_ENDING = /^(?:and|by|for|in|of|or|the|to|with|\d+|\S+-)$/i;

const titleWidth = (line: string) => roleAdvanceWidth(line, PRINTED_ROLES.heading);

export const dayTitleSplits = (title: string): [string, string][] =>
  [...title.matchAll(/ +/g)].map(({ index, 0: space }) => [title.slice(0, index), title.slice(index + space.length)]);

export function bestDayTitleSplit(title: string, room: number, width = titleWidth): readonly [string, string] | null {
  let best: { lines: [string, string]; preference: number; difference: number } | undefined;
  for (const lines of dayTitleSplits(title)) {
    const [first, second] = lines.map(width);
    if (first > room || second > room) continue;
    const [a, b] = lines;

    const last = a.slice(a.lastIndexOf(" ") + 1);
    const preference = !a.includes(" ") ? 3 : INCOMPLETE_ENDING.test(last) ? 2 : !b.includes(" ") ? 1 : 0;
    const difference = Math.abs(first - second);
    if (!best || preference < best.preference || (preference === best.preference && difference < best.difference)) {
      best = { lines, preference, difference };
    }
  }
  return best?.lines ?? null;
}

export function dayTitleLines(title: string, room: number): readonly [string, string] | null {
  return titleWidth(title) > room * (1 + TITLE_ESTIMATE_BAND) ? bestDayTitleSplit(title, room) : null;
}

export const LONG_WORKED_INSTRUCTION_MAX = 110;

export function supportsLongWorkedInstruction(template: string, printSymbols?: boolean) {
  return printSymbols === true && (template === SYSTEM_EXAMPLE || template === POLYNOMIAL_EXAMPLE_FOUR);
}

export function workedInstructionLines(rect: Rect, instruction: string): { rect: Rect; text: string }[] {
  const words = instruction.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const joined = line ? `${line} ${word}` : word;
    if (line && roleTextWidth(joined, PRINTED_ROLES.instruction) > rect.w) {
      lines.push(line);
      line = word;
    } else {
      line = joined;
    }
  }
  if (line) lines.push(line);
  return lines.map((text, i) => ({ rect: { ...rect, y: rect.y + i * 14, h: 14 }, text }));
}
