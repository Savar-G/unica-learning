import { isWorkedStory, type AuthoredExample } from "../bank/authored-example";
import type { BookItem, PageModel, Side } from "../contract";
import { valueOf } from "../shapes/fraction-read";
import { answerLeaksForShape, fixedProjectionPrompts } from "./fixed-projection-answer-leaks";
import { bracketGroups } from "./level-six-rules/exercise-math";
import { normalizeMath } from "./level-six-rules/numbers";
import { groupKey } from "./level-six-rules/variety";

// External (FIX-ROUND-2026-12-20-RULES/lcm-capacity.txt): The capped LCM trio pools cannot fill these two sheets without a near-copy.
export const LEVEL_SIX_ONE_NUMBER_CHANGE_ALLOW_LIST: readonly string[] = [
  "l6-t04-s02/front", "l6-t04-s02/back", "l6-t04-s03/front", "l6-t04-s03/back",
];

interface PrintedRow {
  page: number;
  sheetId: string;
  position: number;
  side: Side;
  label: string;
  prompt: string;
  answers: readonly string[];
  shape: string;
}

interface Finding {
  page: number;
  side: Side;
  label: string;
  rule: "one-number-change" | "answer-equals-given";
  detail: string;
}

const NUMBER = /(?<![\w.^])(?:\d+ \d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)(?![\d]|\.\d)/g;

function promptMath(text: string): string {
  return normalizeMath(text).replace(/\[/g, "(").replace(/\]/g, ")")
    .replace(/²/g, "^2").replace(/³/g, "^3").replace(/\s*(?:=\s*)?□\s*$/, "");
}

function numberKeys(prompt: string): string[] {
  const text = prompt.replace(/\^[23]/g, "");
  return [...text.matchAll(NUMBER)].flatMap(match => {
    const before = text.slice(0, match.index).trimEnd();
    if (/\b[a-z]\s*\/\s*$/.test(before)) return [];
    const negative = /(?:^|[(=,×÷+]\s*)-$/.test(before);
    const value = valueOf((negative ? "-" : "") + match[0]);
    return value ? [`${value.top}/${value.bottom}`] : [];
  });
}

function differsByOne(first: readonly string[], second: readonly string[]): boolean {
  if (first.length < 3 || first.length !== second.length) return false;
  const rest = [...second];
  let missing = 0;
  for (const value of first) {
    const index = rest.indexOf(value);
    if (index === -1) missing++;
    else rest.splice(index, 1);
  }
  return missing === 1;
}

function solutionRow(page: PageModel, example: AuthoredExample, shape: string): PrintedRow {
  const location = { page: page.page, sheetId: page.sheetId, position: 0, side: page.side, label: "Solution", shape };
  if (isWorkedStory(example)) return { ...location, prompt: example.story, answers: [example.result] };
  if (example.placeName) return { ...location, prompt: example.placeName.decimal, answers: [example.placeName.name] };
  if (example.bracketDivision) {
    const { dividend, divisor, result } = example.bracketDivision;
    return { ...location, prompt: `${dividend} ÷ ${divisor}`, answers: [result] };
  }
  if (example.equation.includes(" · ")) {
    const inputs = example.equation.split(" · ").map(chain => chain.split(" = ")[0]);
    return { ...location, shape: "frac.rewrite-three", prompt: inputs.join(" · "), answers: [] };
  }
  const steps = example.equation.split(" = ");
  const answer = steps.pop();
  const prompt = example.equation.startsWith("x = ") ? steps.slice(0, 2).join(" = ") : steps[0];
  return { ...location, prompt: prompt ?? "", answers: answer === undefined ? [] : [answer] };
}

export function levelSixPinFindings(
  pages: readonly PageModel[],
  items: readonly BookItem[],
  examples: Readonly<Partial<Record<Side, { example: AuthoredExample; shape: string }>>>,
): Finding[] {
  const rows: PrintedRow[] = fixedProjectionPrompts(pages, items).map(({ item, page, prompt }) => ({
    page, prompt, sheetId: item.sheetId, position: item.number, side: item.side, label: `Q${item.number}`, shape: item.shape,
    answers: item.answer.parts.map(({ value }) => value),
  }));
  for (const page of pages) {
    const worked = examples[page.side];
    if (worked) rows.push(solutionRow(page, worked.example, worked.shape));
  }
  rows.sort((a, b) => a.page - b.page);
  const profiles = rows.map(row => {
    const prompt = promptMath(row.prompt);
    return { row, prompt, values: numberKeys(prompt),
      form: prompt.replace(NUMBER, "#").replace(/\s+/g, ""),
      groups: bracketGroups(prompt).filter(group => /[\d)]\s*[+×÷-]/.test(group)) };
  });
  const findings: Finding[] = [];
  for (const [index, current] of profiles.entries()) {
    const { row, prompt, values } = current;
    const location = { page: row.page, side: row.side, label: row.label };
    if (row.shape !== "frac.rewrite-three") for (const answer of row.answers) {
      const [key] = numberKeys(promptMath(answer));
      if (key && values.includes(key) && answerLeaksForShape(prompt, answer, row.shape).length) {
        findings.push({ ...location, rule: "answer-equals-given", detail: `${prompt} gives ${answer}` });
      }
    }
    for (const prior of profiles.slice(0, index)) {
      if (row.shape === "frac.rewrite-three" || prior.row.shape === "frac.rewrite-three") continue;
      const shared = current.groups.find(group => prior.groups.some(other => groupKey(group) === groupKey(other)));
      const oneChange = current.form === prior.form && differsByOne(values, prior.values);
      if (!shared && !oneChange) continue;
      const adjacent = row.page === prior.row.page && Math.abs(row.position - prior.row.position) === 1;
      if (!adjacent && [row, prior.row].every(({ sheetId, side }) =>
        LEVEL_SIX_ONE_NUMBER_CHANGE_ALLOW_LIST.includes(`${sheetId}/${side}`))) continue;
      const other = prior.row.page === row.page ? prior.row.label : `p${prior.row.page} ${prior.row.label}`;
      findings.push({ ...location, rule: "one-number-change",
        detail: `${other} and ${row.label} ${shared ? `share (${shared})` : "differ by one number"}: ${prior.prompt} / ${prompt}` });
    }
  }
  return findings;
}
