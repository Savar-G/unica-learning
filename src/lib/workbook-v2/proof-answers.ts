import { matchExpression, validExpression } from "./polynomial-answer";
import { isPrintable, type ChoiceOption } from "./contract";

const optionId = /^[a-z][a-z0-9-]{0,31}$/;
export const validProofReason = (id: string): boolean => optionId.test(id);

export function validProofOptions(raw: unknown, selected: string): raw is readonly ChoiceOption[] {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 6) return false;
  const ids = new Set<string>(), labels = new Set<string>();
  for (const option of raw) {
    if (!option || typeof option !== "object" || Object.keys(option).sort().join() !== "id,label") return false;
    const { id, label } = option;
    if (typeof id !== "string" || !validProofReason(id) || ids.has(id) ||
      typeof label !== "string" || !label || label.length > 80 || label.trim() !== label ||
      !isPrintable(label) || /[\r\n□]/.test(label) || labels.has(label)) return false;
    ids.add(id);
    labels.add(label);
  }
  return ids.has(selected);
}

export function matchProofExpression(text: string, expected: string) {
  const match = matchExpression(text, expected);
  return match && { value: match.value, right: match.right && validExpression(text.trim()) };
}

function equation(text: string): [string, string] | null {
  if (text.length > 256) return null;
  const [left, right, extra] = text.split("=").map(side => side.trim());
  return left && right && extra === undefined ? [left, right] : null;
}

export function validProofEquation(value: string): boolean {
  const sides = equation(value);
  return sides !== null && sides.every(validExpression);
}

export function matchProofEquation(text: string, key: string) {
  const sides = equation(text), expected = equation(key);
  if (!sides || !expected) return null;
  const pairs = sides.map(side => expected.map(value => matchProofExpression(side, value)));
  if (pairs.some(matches => matches.every(match => match === null))) return null;
  const [left, right] = pairs;
  const matches = (a: number, b: number) => Boolean(left[a]?.right && right[b]?.right);
  return { value: text.trim(), right: matches(0, 1) || matches(1, 0) };
}
