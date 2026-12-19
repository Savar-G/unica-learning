import { valueOf } from "../shapes/fraction-read";

const quantity = /(?<![\^\d])(?:\d+ +\d+ *\/ *\d+|\d+ *\/ *\d+|\d+(?:\.\d+)?)/g;
const glyphs: Record<string, string> = { "½": "1/2", "¼": "1/4", "¾": "3/4" };
const normalize = (text: string) => text.replace(/[½¼¾]/g, glyph => glyphs[glyph]).replaceAll("⁄", "/")
  .replaceAll("−", "-").replace(/(?<=\d),(?=\d{3}\b)/g, "").replace(/\s+/g, " ").trim();

function operands(text: string) {
  return [...text.matchAll(quantity)].map(match => {
    const negative = match.index > 0 && text[match.index - 1] === "-";
    const raw = (negative ? "-" : "") + match[0].replace(/ *\/ */g, "/");
    const value = valueOf(raw);
    return { raw, value, key: value ? `${value.top}/${value.bottom}` : raw };
  });
}

function describe(text: string) {
  const prompt = normalize(text);
  const values = operands(prompt.replace(/ to the (?:left|right) of 0\b/g, ""));
  const syntax = prompt.replace(quantity, "#").replace(/\s/g, "");
  const group = /^([-+]?\((?:[^()]|\([^()]*\))*\))/.exec(prompt)?.[1];
  const first = values[0];
  const starter = group && / [-+×÷] |\)\(/.test(group) ? group.replace(quantity, raw => {
    const number = valueOf(raw.replace(/ *\/ */g, "/"));
    return number ? `${number.top}/${number.bottom}` : raw;
  }).replace(/\s/g, "") : first?.key;
  return { prompt, syntax, values, starter };
}

export interface VarietyFinding {
  rule: "near-duplicate" | "equivalent-notation" | "repeated-starter" | "counting-pattern";
  questions: number[];
}

export function practiceVariety(prompts: readonly string[]): VarietyFinding[] {
  const rows = prompts.map(describe);
  const findings: VarietyFinding[] = [];
  for (const [i, a] of rows.entries()) {
    for (let j = i + 1; j < rows.length; j++) {
      const b = rows[j];
      const questions = [i + 1, j + 1];
      if (a.prompt === b.prompt || (a.syntax === b.syntax && a.values.length === b.values.length &&
          a.values.length >= 2 && a.values.filter(({ key }, k) => key !== b.values[k].key).length <= 1)) {
        findings.push({ rule: "near-duplicate", questions });
      }
      if (a.values.some(x => b.values.some(y => x.key === y.key && x.raw !== y.raw))) {
        findings.push({ rule: "equivalent-notation", questions });
      }
    }
  }
  const starters = new Map<string, number[]>();
  for (const [i, { starter }] of rows.entries()) {
    if (starter === undefined) continue;
    const positions = starters.get(starter) ?? [];
    positions.push(i + 1);
    starters.set(starter, positions);
  }
  for (const questions of starters.values()) {
    if (questions.length > 2) findings.push({ rule: "repeated-starter", questions });
  }
  for (let i = 0; i + 2 < rows.length; i++) {
    const [a, b, c] = rows.slice(i, i + 3);
    if (a.syntax !== b.syntax || b.syntax !== c.syntax) continue;
    const progresses = a.values.map(({ value: x }, k) => {
      const y = b.values[k]?.value, z = c.values[k]?.value;
      return x && y && z && (x.top * y.bottom !== y.top * x.bottom) &&
        BigInt(2) * y.top * x.bottom * z.bottom === y.bottom * (x.top * z.bottom + z.top * x.bottom);
    });
    if (progresses.some(Boolean)) findings.push({ rule: "counting-pattern", questions: [i + 1, i + 2, i + 3] });
  }
  return findings;
}
