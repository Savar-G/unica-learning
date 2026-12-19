import { normalizeMath } from "./numbers";

const operand = /\d+ +\d+\/\d+|\d+\/\d+|\d*\.\d+|\d+/g;

function promptParts(prompt: string) {
  const text = normalizeMath(prompt);
  return { skeleton: text.replace(operand, "#").replace(/\s+/g, ""), values: text.match(operand) ?? [] };
}

function slightlyDifferent(first: string, second: string): boolean {
  if (/^\d+$/.test(first) && /^\d+$/.test(second)) {
    const difference = Math.abs(Number(first) - Number(second));
    return difference > 0 && difference <= 2;
  }
  const a = /^(?:(\d+) )?(\d+)\/(\d+)$/.exec(first);
  const b = /^(?:(\d+) )?(\d+)\/(\d+)$/.exec(second);
  if (!a || !b || a[1] !== b[1] || a[3] !== b[3]) return false;
  return Math.abs(Number(a[2]) - Number(b[2])) === 1;
}

export function closePairSlots(first: string, second: string): number[] {
  const a = promptParts(first), b = promptParts(second);
  if (a.skeleton !== b.skeleton) return [];
  return a.values.flatMap((value, slot) => slightlyDifferent(value, b.values[slot]) ? [slot + 1] : []);
}
