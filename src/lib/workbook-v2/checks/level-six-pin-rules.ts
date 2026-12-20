import { isWorkedStory, type AuthoredExample } from "../bank/authored-example";
import type { Answer, BookItem, PageModel, Side } from "../contract";
import { improperOf, valueOf } from "../shapes/fraction-read";
import { answerLeaksForShape, fixedProjectionPrompts } from "./fixed-projection-answer-leaks";
import { LEVEL_SIX_NESTED_LCM_SHEET, PHYSICAL_UNIT } from "./level-six-rules/content";
import { bracketGroups } from "./level-six-rules/exercise-math";
import { normalizeMath } from "./level-six-rules/numbers";
import { groupKey } from "./level-six-rules/variety";

// External (FIX-ROUND-2026-12-20-RULES/lcm-capacity.txt): The capped trio pools require paired practice on p63, p64 and p66 as an accepted ladder deviation. The adjacent-row check still applies.
export const LEVEL_SIX_ONE_NUMBER_CHANGE_ALLOW_LIST: readonly string[] = [
  "l6-t04-s02/front", "l6-t04-s02/back", "l6-t04-s03/front", "l6-t04-s03/back",
];

// External (Level 6 ladder p61–62, R2/R3): A divisor chain's LCM is its largest operand, and R2/R3 force practice to share the Solution's largest operand of 36.
export const LEVEL_SIX_ANSWER_EQUALS_SOLUTION_ALLOW_LIST = [
  { sheetId: LEVEL_SIX_NESTED_LCM_SHEET, page: 61, side: "front" },
  { sheetId: LEVEL_SIX_NESTED_LCM_SHEET, page: 62, side: "back" },
] as const;

interface PrintedRow {
  page: number;
  sheetId: string;
  position: number;
  side: Side;
  label: string;
  prompt: string;
  answers: readonly Pick<Answer["parts"][number], "value" | "unit">[];
  story: boolean;
  shape: string;
}

interface Finding {
  page: number;
  side: Side;
  label: string;
  rule: "one-number-change" | "answer-equals-given" | "answer-equals-solution" | "story-answer-realism";
  detail: string;
}

const FLAGGED_MEASUREMENT_DENOMINATORS = new Set([7, 9, 11, 13, 14, 18]);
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

interface Profile {
  row: PrintedRow;
  prompt: string;
  values: string[];
  form: string;
  groups: string[];
}

function matchesWithExtraOperand(smaller: Profile, larger: Profile): boolean {
  if (smaller.row.shape.startsWith("lcm.") && larger.row.shape.startsWith("lcm.")) return true;
  if (smaller.row.shape !== larger.row.shape) return false;
  return [...larger.form.matchAll(/(?=(#[+×÷-]|[+×÷-]#))/g)].some(match =>
    larger.form.slice(0, match.index) + larger.form.slice(match.index + match[1].length) === smaller.form);
}

function differsByOne(first: Profile, second: Profile): boolean {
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

function solutionRow(page: PageModel, example: AuthoredExample, shape: string): PrintedRow {
  const location = { page: page.page, sheetId: page.sheetId, position: 0, side: page.side, label: "Solution", shape };
  if (isWorkedStory(example)) {
    const parts = /^(.*) (\p{L}+)$/u.exec(example.result);
    const answer = parts && PHYSICAL_UNIT.test(parts[2]) ? { value: parts[1], unit: parts[2] } : { value: example.result };
    return { ...location, story: true, prompt: example.story, answers: [answer] };
  }
  if (example.placeName) return { ...location, story: false, prompt: example.placeName.decimal, answers: [{ value: example.placeName.name }] };
  if (example.bracketDivision) {
    const { dividend, divisor, result } = example.bracketDivision;
    return { ...location, story: false, prompt: `${dividend} ÷ ${divisor}`, answers: [{ value: result }] };
  }
  if (example.equation.includes(" · ")) {
    const rewrites = example.equation.split(" · ").map(chain => chain.split(" = "));
    return { ...location, story: false, shape: "frac.rewrite-three",
      prompt: rewrites.map(([input]) => input).join(" · "),
      answers: rewrites.map(([, answer]) => ({ value: answer.split("/")[0] })) };
  }
  const steps = example.equation.split(" = ");
  const answer = steps.pop();
  const prompt = example.equation.startsWith("x = ") ? steps.slice(0, 2).join(" = ") : steps[0];
  return { ...location, story: false, prompt: prompt ?? "", answers: answer === undefined ? [] : [{ value: answer }] };
}

function numericAnswerKey(answers: PrintedRow["answers"]): string | undefined {
  if (answers.length === 0) return;
  const values = answers.map(({ value }) => valueOf(promptMath(value)));
  if (values.every(value => value !== null)) return values.map(improperOf).join(",");
}

export function levelSixPinFindings(
  pages: readonly PageModel[],
  items: readonly BookItem[],
  examples: Readonly<Partial<Record<Side, { example: AuthoredExample; shape: string }>>>,
): Finding[] {
  const rows: PrintedRow[] = fixedProjectionPrompts(pages, items).map(({ item, page, prompt }) => ({
    page, prompt, sheetId: item.sheetId, position: item.number, side: item.side, label: `Q${item.number}`, shape: item.shape,
    story: item.face.kind === "story", answers: item.answer.parts,
  }));
  const findings: Finding[] = [];
  const solutions = pages.flatMap(page => {
    const worked = examples[page.side];
    return worked ? [solutionRow(page, worked.example, worked.shape)] : [];
  });
  for (const row of rows) {
    if (LEVEL_SIX_ANSWER_EQUALS_SOLUTION_ALLOW_LIST.some(({ sheetId, page, side }) =>
      row.sheetId === sheetId && row.page === page && row.side === side)) continue;
    const key = numericAnswerKey(row.answers);
    if (key === undefined) continue;
    const solution = solutions.find(example => example.sheetId === row.sheetId && numericAnswerKey(example.answers) === key);
    if (solution) {
      findings.push({ page: row.page, side: row.side, label: row.label, rule: "answer-equals-solution",
        detail: `${row.answers.map(answer => answer.value).join(", ")} equals the p${solution.page} Solution answer` });
    }
  }
  rows.push(...solutions);
  rows.sort((a, b) => a.page - b.page || a.position - b.position);
  const profiles = rows.map(row => {
    const prompt = promptMath(row.prompt);
    return { row, prompt, values: numberKeys(prompt),
      form: prompt.replace(NUMBER, "#").replace(/\s+/g, ""),
      groups: bracketGroups(prompt).filter(group => /[\d)]\s*[+×÷-]/.test(group)) };
  });
  for (const [index, current] of profiles.entries()) {
    const { row, prompt, values } = current;
    const location = { page: row.page, side: row.side, label: row.label };
    if (row.shape !== "frac.rewrite-three") for (const { value: answer, unit } of row.answers) {
      const [key] = numberKeys(promptMath(answer));
      if (key && values.includes(key) && answerLeaksForShape(prompt, answer, row.shape).length) {
        findings.push({ ...location, rule: "answer-equals-given", detail: `${prompt} gives ${answer}` });
      }
      if (row.story && unit && PHYSICAL_UNIT.test(unit)) {
        const value = valueOf(promptMath(answer));
        if (value && FLAGGED_MEASUREMENT_DENOMINATORS.has(Number(value.bottom))) {
          findings.push({ ...location, rule: "story-answer-realism",
            detail: `${answer} ${unit} uses /${value.bottom}` });
        }
      }
    }
    for (const prior of profiles.slice(0, index)) {
      if (prior.row.sheetId !== row.sheetId || row.shape === "frac.rewrite-three" || prior.row.shape === "frac.rewrite-three") continue;
      const shared = current.groups.find(group => prior.groups.some(other => groupKey(group) === groupKey(other)));
      const oneChange = differsByOne(current, prior);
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
