import { valueOf } from "../shapes/fraction-read";
import { normalizeMath } from "./printed-pin-text";

export const PHYSICAL_UNIT = /^(?:(?:(?:milli)?lit(?:re|er)|(?:milli|centi|kilo)?met(?:re|er)|(?:kilo)?gram)s?|mL|L|mm|cm|km|m|kg|g)$/i;
const FLAGGED_MEASUREMENT_DENOMINATORS = new Set([7, 9, 11, 13, 14, 18]);

export interface PinProfile {
  row: { story: boolean; shape: string };
  values: readonly string[];
  form: string;
}

function unmatched(first: readonly string[], second: readonly string[]): number {
  const rest = [...second];
  let missing = 0;
  for (const value of first) {
    const index = rest.indexOf(value);
    if (index === -1) missing++;
    else rest.splice(index, 1);
  }
  return missing;
}

function matchesWithExtraOperand(smaller: PinProfile, larger: PinProfile): boolean {
  if (smaller.row.shape.startsWith("lcm.") && larger.row.shape.startsWith("lcm.")) return true;
  if (smaller.row.shape !== larger.row.shape) return false;
  return [...larger.form.matchAll(/(?=(#[+×÷-]|[+×÷-]#))/g)].some(match =>
    larger.form.slice(0, match.index) + larger.form.slice(match.index + match[1].length) === smaller.form);
}

export function differsByOne(first: PinProfile, second: PinProfile): boolean {
  const [smaller, larger] = first.values.length <= second.values.length ? [first, second] : [second, first];
  if (smaller.row.story !== larger.row.story) return false;
  const gap = larger.values.length - smaller.values.length;
  if (gap === 0) {
    return smaller.values.length >= 3 && (smaller.row.story || smaller.form === larger.form) &&
      unmatched(smaller.values, larger.values) === 1;
  }
  return gap === 1 && smaller.values.length >= 2 && !smaller.row.story &&
    matchesWithExtraOperand(smaller, larger) && unmatched(smaller.values, larger.values) === 0;
}

export function storyAnswerRealism(answer: string, unit: string): string | undefined {
  if (!PHYSICAL_UNIT.test(unit)) return;
  const value = valueOf(normalizeMath(answer));
  if (value && FLAGGED_MEASUREMENT_DENOMINATORS.has(Number(value.bottom))) {
    return `${answer} ${unit} uses /${value.bottom}`;
  }
}
