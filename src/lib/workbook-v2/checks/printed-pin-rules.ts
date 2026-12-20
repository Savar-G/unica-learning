import { valueOf } from "../shapes/fraction-read";

export type PrintedPinRule = "one-number-change" | "answer-equals-given";

export interface PrintedPinRow {
  id: string;
  prompt: string;
  answers: readonly { name: string; value: string; prompt?: string }[];
  parts?: readonly string[];
  operation?: string;
}

interface Finding {
  rule: PrintedPinRule;
  rows: string[];
  detail: string;
}

const givenPattern = /(?<![\d.^])(?:\d+ +\d+ *\/ *\d+|\d+ *\/ *\d+|\d+(?:\.\d+)?)(?![\d.]|st\b|nd\b|rd\b|th\b)/g;

function promptText(text: string): string {
  return text.replace(/[−–]/g, "-").replace(/[⁄∕]/g, "/").replace(/²/g, "^2").replace(/³/g, "^3")
    .replace(/\b(?:30-60-90|45-45-90)(?:\s+triangle)?\s*:?/g, "")
    .replace(/\b(leg|step|case|part|question|side)\s+\d+\b/gi, "$1")
    .replace(/[,;]\s*[a-z]\s*(?:=\s*□?)?\s*$/, "").replace(/\s*(?:[:=]\s*)?□\s*$|\s*=\s*$/, "")
    .replace(/\s+/g, " ").trim();
}

function literalKey(text: string): string | undefined {
  const literal = /^\(?\s*[+-]?\s*(?:\d+ \d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)\s*\)?$/.exec(text);
  if (!literal) return undefined;
  const value = valueOf(text.replace(/[()]/g, "").trim().replace(/^([+-])\s+/, "$1"));
  return value ? `${value.top}/${value.bottom}` : undefined;
}

function describe(text: string) {
  const prompt = promptText(text);
  const values: string[] = [];
  let cursor = 0;
  let shell = "";
  for (const match of prompt.matchAll(givenPattern)) {
    const at = match.index;
    const raw = match[0];
    const gap = prompt.slice(cursor, at);
    const sign = /(?:^|[([=,:;×÷+*/<>])\s*([+-])\s*$/.exec(prompt.slice(0, at))?.[1];
    values.push(literalKey((sign === "-" ? "-" : "") + raw.replace(/ *\/ */g, "/")) ?? raw);
    shell += (sign ? gap.replace(/[+-]\s*$/, "") : gap) + "#";
    cursor = at + raw.length;
  }
  shell += prompt.slice(cursor);
  return { prompt, shell: shell.replace(/\s/g, ""), values };
}

function outerGroup(text: string): string | undefined {
  if (!text.startsWith("(") || !text.endsWith(")")) return;
  let depth = 0;
  for (let i = 0; i < text.length - 1; i++) {
    if (text[i] === "(") depth++;
    if (text[i] === ")" && --depth === 0) return;
  }
  return text.slice(1, -1);
}

function finalOperands(text: string): string[] | undefined {
  let expression = promptText(text).replace(/ *\/ */g, "/");
  let inner: string | undefined;
  while ((inner = outerGroup(expression)) !== undefined) expression = inner.trim();
  if (!/^[\d\s.+\-^()×÷*/√sqrt]+$/.test(expression)) return;
  const fractions = [...expression.matchAll(givenPattern)];
  let depth = 0;
  let root: { at: number; width: number; precedence: number } | undefined;
  for (let at = 0; at < expression.length; at++) {
    const symbol = expression[at];
    if (symbol === ")") depth--;
    if (depth === 0) {
      const previous = expression.slice(0, at).trimEnd().at(-1);
      const unary = !previous || /[+\-×÷*/^]/.test(previous);
      const adjacency = symbol === "(" && previous === ")";
      const slash = symbol === "/" && !fractions.some(match => match.index < at && at < match.index + match[0].length);
      const precedence = adjacency || slash || /[×÷*]/.test(symbol) ? 2 : !unary && /[+-]/.test(symbol) ? 1 : 0;
      if (precedence && (!root || precedence <= root.precedence)) root = { at, width: adjacency ? 0 : 1, precedence };
    }
    if (symbol === "(") depth++;
  }
  if (root) return [expression.slice(0, root.at).trim(), expression.slice(root.at + root.width).trim()];
  const power = /^(.*?)\^\d+$/.exec(expression);
  return power ? [power[1].trim()] : undefined;
}

function wholeParts(row: PrintedPinRow, prompt: string): string[] {
  const equations = row.parts ?? prompt.split(/\s*;\s*/);
  if (equations.length > 1 && equations.every(part => part.includes("="))) return equations.map(promptText);
  const groups = [];
  let depth = 0;
  let start = 0;
  let end = 0;
  for (let at = 0; at < prompt.length; at++) {
    const symbol = prompt[at];
    if (symbol === "(") {
      if (depth++ > 0) continue;
      if (groups.length ? !/^\s*(?:[×÷*/]\s*)?$/.test(prompt.slice(end, at)) : at !== 0) return [];
      start = at;
    } else if (symbol === ")" && --depth === 0) {
      groups.push(prompt.slice(start, at + 1));
      end = at + 1;
    }
  }
  if (groups.length < 2 || end !== prompt.length) return [];
  return groups.filter(part => !operandKey(part.slice(1, -1).trim()));
}

function operandKey(text: string): string | undefined {
  return literalKey(text) ?? (/^-?(?:√|sqrt)\(\d+\)$/.test(text) ? text.replace("√", "sqrt") : undefined);
}

export function printedPinFindings(rows: readonly PrintedPinRow[], inverseByDesign = false): Finding[] {
  const findings: Finding[] = [];
  const seen = new Map<string, { row: PrintedPinRow; prompt: string }[]>();
  const described = rows.map(row => {
    const prompt = describe(row.prompt);
    const parts = wholeParts(row, prompt.prompt).map(part => part.replace(/\s/g, ""));
    return { row, ...prompt, parts };
  });
  for (const [i, a] of described.entries()) {
    for (const b of described.slice(i + 1)) {
      if (a.row.id === b.row.id) continue;
      const shared = a.parts.find(part => b.parts.includes(part));
      const changedOne = a.shell === b.shell && a.values.length >= 3 && a.values.length === b.values.length &&
        a.values.filter((value, at) => value !== b.values[at]).length === 1;
      if (shared || changedOne) findings.push({
        rule: "one-number-change", rows: [a.row.id, b.row.id],
        detail: `${shared ? `shared whole part ${shared}` : "one given changes"}: ${a.prompt} / ${b.prompt}`,
      });
    }

    for (const answer of a.row.answers) {
      const key = operandKey(promptText(answer.value));
      if (!key) continue;
      const operand = finalOperands(answer.prompt ?? a.row.operation ?? a.prompt)?.find(value => operandKey(value) === key);
      if (operand) findings.push({
        rule: "answer-equals-given", rows: [a.row.id], detail: `(a) final operand ${operand} is the answer: ${a.prompt}`,
      });
      if (inverseByDesign) continue;

      const given = answer.prompt ? describe(answer.prompt) : a;
      for (const [position, value] of given.values.entries()) {
        if (value !== key) continue;
        const relation = `${answer.name}:${given.shell}:${position}`;
        const related = seen.get(relation) ?? [];
        for (const other of related) {
          if (other.row.id === a.row.id) continue;
          findings.push({
            rule: "answer-equals-given", rows: [other.row.id, a.row.id],
            detail: `(b) answer matches given ${position + 1} on both items: ${other.prompt} / ${a.prompt}`,
          });
        }
        if (!related.some(other => other.row.id === a.row.id)) related.push({ row: a.row, prompt: a.prompt });
        seen.set(relation, related);
      }
    }
  }
  return findings;
}

const inverseSkills = [
  /\b(?:write|rename) (?:each |an? |the )?(?:mixed numbers?|improper fractions?|signed (?:number|value)s?)\b/i,
  /\breduce (?:the |each )?fractions?\b|(?:^|[.?!] )reduce\./i,
  /\bwrite (?:each decimal )?as a fraction\b|\bwrite the positive value without parentheses\b/i,
  /\b(?:keep or reverse (?:each signed fraction|the fraction signs)|take the opposite of a (?:positive|negative) value)\b/i,
  /\bboth (?:square )?roots\b|\bsquare roots? (?:of|from) (?:the |each )?squar/i,
  /\bsquare\b.*\b(?:then|and)\b.*\b(?:square )?roots?\b/i,
];

export function invertsGiven(instruction: string): boolean {
  return inverseSkills.some(pattern => pattern.test(instruction));
}
