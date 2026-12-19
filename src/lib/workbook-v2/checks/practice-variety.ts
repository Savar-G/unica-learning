import type { AuthoredExample } from "../bank/authored-example";
import type { Face } from "../contract";
import { practicePrompt } from "./practice-quality";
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

export function varietyPrompt(face: Face): string | string[] {
  return face.kind === "fields" ? [face.prompt, ...face.rows.map(row => row.label)] : practicePrompt(face);
}

function nearDuplicate(a: ReturnType<typeof describe>, b: ReturnType<typeof describe>) {
  return a.syntax === b.syntax && a.values.length === b.values.length && a.values.length >= 2 &&
    a.values.filter(({ key }, i) => key !== b.values[i].key).length <= 1;
}

export function practiceVariety(prompts: readonly (string | string[])[]): VarietyFinding[] {
  const rows = prompts.map(prompt => ({
    ...describe(typeof prompt === "string" ? prompt : prompt.join(" ")),
    fields: typeof prompt === "string" ? [] : prompt.slice(1).map(describe),
  }));
  const findings: VarietyFinding[] = [];
  for (const [i, a] of rows.entries()) {
    for (let j = i + 1; j < rows.length; j++) {
      const b = rows[j];
      const questions = [i + 1, j + 1];
      if (a.prompt === b.prompt || nearDuplicate(a, b) ||
          a.fields.some((field, k) => b.fields[k] && nearDuplicate(field, b.fields[k]))) {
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

function comparableExpression(text: string): string {
  return normalize(text).replace(/\((-\d+(?:[./]\d+)?)\)/g, "$1").replace(/\s/g, "");
}

export function practiceCopiesSolution(face: Face, example?: AuthoredExample): boolean {
  if (!example) return false;
  const prompt = practicePrompt(face).trim().replace(/ =$/, "").replace(/, x$/, "");
  const forms = face.kind === "fields" ? face.rows.map(({ label }) => label) : [prompt];
  if (example.story && comparableExpression(example.story) === comparableExpression(face.kind === "fields" ? face.prompt : prompt)) return true;
  const chains = example.equation.split(", ").map(chain => chain.split(" = "));
  return forms.some(form => {
    const comparable = comparableExpression(form);
    return chains.some(([question, answer]) => {
      if (form.startsWith("At ") && example.at) {
        const given = Object.entries(example.at).map(([letter, value]) => `${letter} = ${value}`).join(", ");
        const variableOrder = (text: string) => {
          const names = [...new Set(text.match(/\b[a-z]\b/g))];
          return comparableExpression(text.replace(/\b[a-z]\b/g, letter => String.fromCharCode(97 + names.indexOf(letter))));
        };
        return variableOrder(form) === variableOrder(`At ${given}, ${question}`);
      }
      if (form.includes(" = ")) return comparable === comparableExpression(`${question} = ${answer}`);
      return comparable === comparableExpression(question);
    });
  });
}
