import { improperOf, valueOf } from "../shapes/fraction-read";

const storyFractions: Record<string, string> = { "½": "1/2", "¼": "1/4", "¾": "3/4" };

export const normalizeMath = (value: string) => value.replace(/[½¼¾]/g, glyph => storyFractions[glyph]).replaceAll("⁄", "/")
  .replace(/[−–]/g, "-").replace(/[\u00a0\u202f\u2007]+/g, " ").replace(/(?<=\d) {2,}(?=\d+\/\d+)/g, " ")
  .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(/\s*\/\s*/g, "/").trim();

export function normalizeRationalLiterals(text: string): string {
  return text.replace(/(?<![\d.^])(?:\d+ \d+\/\d+|\d+\/\d+|\d*\.\d+)(?!\d|\.\d)/g, raw => {
    const value = valueOf(raw.startsWith(".") ? "0" + raw : raw);
    if (!value) return raw;
    return value.bottom === BigInt(1) ? String(value.top) : improperOf(value);
  });
}

export function numericAnswerKey(answers: readonly {value: string}[]): string | undefined {
  if (answers.length === 0) return;
  const values = answers.map(({ value }) => valueOf(normalizeMath(value)));
  if (values.every(value => value !== null)) return values.map(improperOf).join(",");
}

const valueKey = (number: string) => {
  const exact = valueOf(number);
  return exact ? `${exact.top}/${exact.bottom}` : number;
};
export function bracketGroups(expression: string): string[] {
  const starts: number[] = [];
  const groups: string[] = [];
  for (const [i, symbol] of [...expression].entries()) {
    if (symbol === "(") starts.push(i + 1);
    else if (symbol === ")" && starts.length) groups.push(expression.slice(starts.pop()!, i).trim());
  }
  return groups;
}

export function groupKey(group: string): string {
  const simple = /^([^()+×÷-]+) *([+×]) *([^()+×÷-]+)$/.exec(group);
  if (simple) return simple[2] + [valueKey(simple[1].trim()), valueKey(simple[3].trim())].sort().join("|");
  return group.replace(/\s+/g, "");
}
