import { valueOf } from "../../shapes/fraction-read";
import type { BookItem } from "../../contract";
import { closePairSlots } from "./close-pair-calibration";
import { bracketGroups, givenVariable, storyArithmetic, storyStructure } from "./exercise-math";
import { arithmeticRun, magnitude, normalizeMath, numbers, readableFace, valueKey } from "./numbers";
import type { Report, RuleFace } from "./types";

const unit = /(?<!\p{L})(?:kilograms?|grams?|kg|kilomet(?:er|re)s?|km|met(?:er|re)s?|centimet(?:er|re)s?|cm|m|millilit(?:er|re)s?|ml|lit(?:er|re)s?|L|cups?|boxes?|bags?|pieces?|rolls?|bottles?|trays?|meters?)(?!\p{L})/iu;

export function storyParts(item: BookItem) {
  const text = normalizeMath(readableFace(item.face));
  const asksAt = text.endsWith("?")
    ? Math.max(text.lastIndexOf(". "), text.lastIndexOf("! ")) + 1
    : Math.max(text.lastIndexOf(". ") + 1,
      text.search(/(?:^|[.!] )(?=(?:How |What |Find |Calculate |Write |Give |Which |Add |Subtract |Divide |Multiply |Convert |Use ))/i));
  const setup = asksAt >= 0 && asksAt < text.length - 1 ? text.slice(0, asksAt).trim() : "";
  const ask = asksAt >= 0 ? text.slice(asksAt).replace(/^[.!] /, "").trim() : "";
  return { text, setup, ask };
}

export function storyTemplate(text: string): string {
  return normalizeMath(text).replace(/(?:^|[.!] )(?:How|What|Which)\b[^?]*\?/gi, "")
    .toLowerCase().replace(/\b(?:ribbon|rope|canvas|water|lemonade|paint|tiles|beads|buttons)\b/g, "{material}").replace(/(?:litre|liter)s?/g, "litre")
    .replace(/(?<![\d/])(?:\d+ +\d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)(?![\d/])/g, "#")
    .replace(/\s+/g, " ");
}

const ACTOR = /\b([A-Z][a-z]+)(?=’s\b|'s\b|\s+(?:has|shares|uses|takes|makes|pours|mixes|cuts|buys|measures|fills|packs|delivers|starts|sets|puts|works|weighs|needs|gets|adds|does|records|reads|lays|joins|trims|sews|presses|tips|keeps|gives|holds|sells|serves|wants|orders|brings|spends|receives)\b)/g;
const NON_NAMES = new Set(["Each", "Every", "Who", "The", "How", "Which", "What", "She", "They", "This", "Then", "After"]);
export const storyNames = (text: string) => [...new Set([...text.matchAll(ACTOR)]
  .map(([, name]) => name).filter(name => !NON_NAMES.has(name)))];

export function storyWording(setup: string, names: readonly string[]) {
  const skeleton = storyTemplate(setup.replace(/\b[A-Z][a-z]+\b/g, word => names.includes(word) ? "{name}" : word)).trim();
  const words = skeleton.match(/[a-z]+(?:'[a-z]+)?|#/g) ?? [];
  const sixGrams = words.slice(5).map((_, index) => words.slice(index, index + 6).join(" "))
    .filter(phrase => (phrase.match(/[a-z]+/g)?.length ?? 0) >= 4);
  return { skeleton, sixGrams: new Set(sixGrams) };
}

export function storySettings(setup: string) {
  return new Set([...setup.toLowerCase().matchAll(
    /\b(?:at|in|on|by|inside|outside|near|behind) (?:a|an|the) ((?:[a-z-]+ ){0,3}(?:fair|market|stall|dock|festival|shop|store|camp|club|farm|school|classroom|hall|kitchen|workshop|studio|garden|track|field|park|playground|library|gym|pool|museum|centre|center|bakery|cafe|café|station|beach|trail|theater|theatre|tank))\b/g,
  )].map(([, setting]) => setting));
}

const CONTEXT_STOP = new Set(["much", "many", "does", "have", "there", "that", "this", "with", "from", "into", "each", "what",
  "which", "left", "amount", "whole", "plan", "plans", "goes", "gets", "keeps", "total", "they", "their", "them", "then",
  "after", "before", "some", "part", "rest", "more", "than", "same", "uses", "used", "will", "need", "needs", "long", "length",
  "litre", "litres", "liter", "liters", "metre", "metres", "meter", "meters", "share", "shares"]);

export function storyContext(text: string): Set<string> {
  return new Set(normalizeMath(text).replace(/[^A-Za-z' ]+/g, " ").split(/\s+/)
    .filter(word => word.length >= 4 && !/^[A-Z]/.test(word))
    .map(word => word.toLowerCase().replace(/'s$/, ""))
    .filter(word => !CONTEXT_STOP.has(word)));
}

export function sharedStoryContext(text: string, other: string): boolean {
  if (storyTemplate(text) === storyTemplate(other)) return true;
  const mine = storyContext(text), theirs = storyContext(other);
  return [...mine].filter(word => theirs.has(word)).length >= 2;
}

export function storyCast(text: string): string {
  const actor = storyNames(text)[0];
  const group = /^The ([a-z ]+?) (?:has|brings|receives|starts|takes|pours|uses|sets|keeps|mixes|needs)\b/i.exec(text)?.[1];
  return actor ?? group ?? unit.exec(text)?.[0].toLowerCase() ?? "unidentified";
}

const structure = (text: string) => normalizeMath(text).replace(/\d+(?:\.\d+)?/g, "#").replace(/\s+/g, "");
const digits = (text: string) => normalizeMath(text).match(/\d+(?:\.\d+)?/g) ?? [];

function numericParts(prompt: string): string[] {
  return numbers(prompt).flatMap(value => value.split(/ +/).map(valueKey));
}

function oneDifferent(a: readonly string[], b: readonly string[]): boolean {
  if (a.length < 3 || a.length !== b.length) return false;
  const available = [...b];
  for (const value of a) {
    const i = available.indexOf(value);
    if (i >= 0) available.splice(i, 1);
  }
  return available.length === 1;
}

function exerciseKey(item: BookItem): string {
  const prompt = normalizeMath(readableFace(item.face));
  if (/^LCM\s*\(/i.test(prompt)) return `LCM(${numbers(prompt).sort().join(",")})`;
  return prompt.toLowerCase().replace(/(?:\d+ +\d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)/g, operand => `{${valueKey(operand)}}`).replace(/\s+/g, "");
}

function comparablePrompt(raw: string, shape?: string) {
  const text = normalizeMath(raw).replace(/□.*$/, "").trim();
  const given = givenVariable(text);
  if (given) return given.expression.split("=")[0].replace(/\bx\b/g, given.value);
  return shape === "eq.fraction-inverse" && !/^x\s*=/.test(text) ? text : text.split("=")[0].trim();
}

function comparable(raw: string, answers: readonly string[], shape?: string) {
  const prompt = comparablePrompt(raw, shape);
  const operands = numbers(prompt).map(valueKey);
  const groups = bracketGroups(prompt).filter(group => /[+×÷-]/.test(group)).map(group => {
    const amount = valueOf(group, true);
    return { group, key: groupKey(group), value: amount && valueKey(`${amount.top}/${amount.bottom}`) };
  });
  return { prompt, operands, key: [...operands].sort().join("|"), groups, answers: answers.map(valueKey) };
}

function numericComparison(item: BookItem) {
  const shape = item.shape;
  if (item.face.kind === "story" || shape.startsWith("lcm.") || shape === "frac.rewrite-three") return undefined;
  const answers = item.answer.parts.filter(part => part.kind !== "place-name").map(part => part.value);
  return comparable(readableFace(item.face), answers, shape);
}

function workedComparison(solution: string) {
  const answer = normalizeMath(solution).split("=").at(-1)?.trim() ?? "";
  return comparable(solution, valueOf(answer) ? [answer] : []);
}

export function checkSheetRepeats(front: RuleFace | undefined, face: RuleFace, sheet: readonly RuleFace[], report: Report) {
  const earlier = new Map(front?.items.map(item => [exerciseKey(item), item.number]));
  const previous = front?.items.flatMap(item => {
    const comparison = numericComparison(item);
    return comparison ? [{ comparison, label: `p${front.model.page} Q${item.number}` }] : [];
  }) ?? [];
  const worked = sheet.flatMap(({ model, solution }) => solution ?
    [{ comparison: workedComparison(solution), label: `p${model.page} Solution` }] : []);
  for (const item of face.items) {
    const old = earlier.get(exerciseKey(item));
    if (old !== undefined && front) report("R1", "front-back-repeat", `Same exercise as p${front.model.page} Q${old}`, item.number);
    const current = numericComparison(item);
    if (!current || current.operands.length === 0) continue;
    for (const [source, candidates] of [["cross-side", previous], ["solution", worked]] as const) {
      for (const { comparison: other, label } of candidates) {
        if (current.key === other.key) {
          if (old === undefined || source === "solution") report("R1", `${source}-operands`, `Same operands as ${label}`, item.number);
          continue;
        }
        if (oneDifferent(current.operands, other.operands) ||
            oneDifferent(numericParts(current.prompt), numericParts(other.prompt))) {
          report("R1", `${source}-near-duplicate`, `Only one operand differs from ${label}`, item.number);
          continue;
        }
        const shared = current.groups.find(group => other.groups.some(prior => prior.key === group.key));
        if (shared) {
          report("R1", `${source}-group`, `(${shared.group}) also occurs in ${label}`, item.number);
          continue;
        }
        const equal = current.groups.find(group => group.value && other.groups.some(prior => prior.value === group.value));
        if (equal) {
          report("R1", `${source}-group-value`, `(${equal.group}) has the same value as a group in ${label}`, item.number);
          continue;
        }
        if (current.answers.length === 1 && current.answers[0] === other.answers[0]) {
          report("R1", `${source}-answer`, `Same answer as ${label}`, item.number);
        }
      }
    }
  }
}

export function groupKey(group: string): string {
  const simple = /^([^()+×÷-]+) *([+×]) *([^()+×÷-]+)$/.exec(group);
  if (simple) return simple[2] + [valueKey(simple[1].trim()), valueKey(simple[3].trim())].sort().join("|");
  return group.replace(/\s+/g, "");
}

function repeatedParts(prompt: string) {
  const groups = bracketGroups(prompt).filter(group => /[+×÷-]/.test(group));
  const operand = "(?:[0-9]+ +[0-9]+/[0-9]+|[0-9]+/[0-9]+|[0-9]+(?:\\.[0-9]+)?)";
  const signedTerm = `[+×÷-] *${operand}`;
  const chains = [...prompt.matchAll(new RegExp(`${signedTerm}(?: *${signedTerm})+`, "g"))].map(match => match[0]);
  return [
    ...groups.map(group => ({ label: `(${group})`, key: groupKey(group) })),
    ...chains.map(part => ({ label: part, key: part.replace(/\s/g, "") })),
  ];
}

function adjacentCountingSteps(items: readonly BookItem[], operands: readonly string[][], report: Report) {
  for (let i = 1; i < items.length; i++) {
    const previous = items[i - 1], item = items[i];
    if (previous.face.kind === "story" || item.face.kind === "story" || previous.shape !== item.shape ||
        item.shape.startsWith("lcm.") || item.shape === "frac.rewrite-three") continue;
    const before = operands[i - 1], after = operands[i];
    for (const [slot, right] of after.entries()) {
      const left = before[slot] ?? "";
      const a = /^(\d*)\.(\d+)$/.exec(left), b = /^(\d*)\.(\d+)$/.exec(right);
      if (a && b && a[1] === b[1] && a[2].length === b[2].length && Math.abs(Number(a[2]) - Number(b[2])) === 1) {
        report("R1", "adjacent-decimal-step", `Slot ${slot + 1} counts ${left}, ${right}`, item.number);
      }
      const f = /^(?:(\d+) )?(\d+)\/(\d+)$/.exec(left), g = /^(?:(\d+) )?(\d+)\/(\d+)$/.exec(right);
      if (f && g && f[1] === g[1] && f[3] === g[3] && [1, 2].includes(Math.abs(Number(f[2]) - Number(g[2]))) &&
          before.length === after.length && after.every((value, position) => position === slot || valueKey(value) === valueKey(before[position]))) {
        report("R1", "adjacent-numerator-step", `Slot ${slot + 1} counts ${left}, ${right}`, item.number);
      }
    }
  }
}
function countingPattern(items: readonly BookItem[], report: Report) {
  const digitsByRow = items.map(item => /^(\d)\.(\d)\d*$/.exec(numbers(readableFace(item.face))[0] ?? ""));
  for (let i = 3; i < digitsByRow.length; i++) {
    const [a, b, c, d] = digitsByRow.slice(i - 3, i + 1);
    if (!a || !b || !c || !d || items.slice(i - 3, i + 1).some(item => item.shape !== "decimal.place-name")) continue;
    if (a[1] !== a[2] && a[1] === b[1] && a[2] === b[2] &&
      [c, d].some(row => row[1] === a[2] && row[2] === a[1]) &&
      [c, d].some(row => row[1] === a[1] && row[2] !== a[2])) {
      report("R1", "decimal-digit-counting-pattern", [a[0], b[0], c[0], d[0]].join(", "), items[i].number);
    }
  }
}
function initialGroup(text: string): string | undefined {
  if (!text.startsWith("(")) return undefined;
  let depth = 0;
  for (const [i, char] of [...text].entries()) {
    if (char === "(") depth++;
    if (char === ")" && --depth === 0) return text.slice(1, i);
  }
  return undefined;
}

function worksheetStep(values: number[]): boolean {
  if (values.some(value => !Number.isFinite(value))) return false;
  const [first, second, third] = values;
  const a = second - first, b = third - second;
  return Math.abs(a) > 1e-8 && Math.sign(a) === Math.sign(b) &&
    Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) / 4;
}

function checkBroaderVariety(prompts: string[], items: readonly BookItem[], report: Report) {
  const operands = prompts.map(numbers);
  const values = operands.map(row => row.map(magnitude));
  const denominators = new Map<string, number[]>();
  const wholeParts = new Map<string, { questions: number[]; places: Set<number> }>();
  for (const [index, row] of operands.entries()) {
    const n = items[index].number;
    const writtenDenominators = new Set(row.flatMap(written => {
      const fraction = /\/(\d+)$/.exec(written);
      return fraction ? [fraction[1]] : [];
    }));
    for (const denominator of writtenDenominators) {
      const seen = denominators.get(denominator) ?? [];
      seen.push(n);
      denominators.set(denominator, seen);
    }
    for (const written of row) {
      const decimal = /^(\d*)\.(\d+)$/.exec(written);
      if (!decimal) continue;
      const whole = decimal[1] || "0";
      const seen = wholeParts.get(whole) ?? { questions: [], places: new Set<number>() };
      if (seen.questions.at(-1) !== n) seen.questions.push(n);
      seen.places.add(decimal[2].length);
      wholeParts.set(whole, seen);
    }
    if (!/[+×÷=-]/.test(prompts[index]) || items[index].face.kind === "story") continue;
    for (let other = 0; other < index; other++) {
      if (items[other].face.kind === "story") continue;
      const close = closePairSlots(prompts[other], prompts[index]);
      if (close.length >= 2) report("R1", "close-operand-pair",
        `Q${items[other].number} and Q${n} have slight changes in slots ${close.join(", ")}`, n);
    }
  }
  for (const [denominator, used] of denominators) {
    if (items.length >= 3 && used.length > items.length / 2) report("R1", "denominator-majority",
      `/${denominator} recurs in ${used.length}/${items.length} questions (Q${used.join(", Q")})`);
  }
  for (const [whole, { questions, places }] of wholeParts) {
    if (questions.length >= 3 && questions.length > items.length / 2 && places.size > 1) {
      report("R1", "decimal-whole-part-majority", `Whole part ${whole} recurs at different precisions in Q${questions.join(", Q")}`);
    }
  }
  for (let i = 2; i < items.length; i++) {
    const rows = values.slice(i - 2, i + 1);
    const slots = Math.min(...rows.map(row => row.length));
    for (let slot = 0; slot < slots; slot++) {
      const run = rows.map(row => row[slot]);
      if (!worksheetStep(run)) continue;
      const oldMatch = rows.every(row => row.length === rows[0].length) &&
        items.slice(i - 2, i + 1).every(item => item.face.kind !== "story") && arithmeticRun(run);
      if (oldMatch) continue;
      report("R1", "near-operand-step", `Slot ${slot + 1} steps ${operands.slice(i - 2, i + 1).map(row => row[slot]).join(", ")}`, items[i].number);
      break;
    }
  }
}

export function checkVariety(items: readonly BookItem[], report: Report, requiredStoryStructure?: string) {
  const prompts = items.map(item => normalizeMath(readableFace(item.face)));
  checkBroaderVariety(prompts, items, report);
  adjacentCountingSteps(items, prompts.map(numbers), report);
  const firsts = new Map<string, number[]>();
  const forms = new Map<string, { written: string; question: number }>();
  const stems = new Map<string, number>();
  const storyStructures = new Map<string, number>();
  const groups = new Map<string, number>();
  const additiveTerms = new Map<string, number[]>();
  const commutativeRuns = new Map<string, number>();
  const pairedOperands = new Map<string, { number: number; startsHere: boolean }[]>();
  const answers = new Map<string, number>();
  const bracketValues = new Map<string, number[]>();
  countingPattern(items, report);
  for (const [index, prompt] of prompts.entries()) {
    const item = items[index], n = item.number;
    const operands = numbers(prompt);
    for (let previous = 0; previous < index; previous++) {
      const a = digits(prompts[previous]), b = digits(prompt);
      const sameStem = numericParts(prompt).length >= 3 && numericParts(prompts[previous]).length >= 3 &&
        a.length === b.length && structure(prompts[previous]) === structure(prompt) &&
        a.filter((number, i) => number !== b[i]).length === 1;
      if (sameStem || oneDifferent(numericParts(prompts[previous]), numericParts(prompt))) {
        report("R1", "single-number-change", `Q${items[previous].number} and Q${n} differ by one number`, n);
      }
    }
    if (item.face.kind === "story") {
      const key = storyTemplate(prompt);
      const previous = stems.get(key);
      if (previous !== undefined) report("R1", "reused-story-template", `Same story stem as Q${previous}`, n);
      stems.set(key, n);
      const math = storyStructure(item);
      if (math && storyArithmetic(item) !== requiredStoryStructure) {
        const earlier = storyStructures.get(math);
        if (earlier !== undefined) report("R1", "reused-story-structure", `Same story structure as Q${earlier}: ${math}`, n);
        else storyStructures.set(math, n);
      }
    } else {
      const arithmetic = /^([^()]+?)\s*([+-])\s*([^()]+?)\s*([×-])\s*([^()]+?)$/
        .exec(prompt.split("=")[0].replace(/\s*□$/, ""));
      if (arithmetic) {
        const [, first, sign, second, operation, third] = arithmetic;
        if (operation === "×" && valueKey(first) === valueKey(third) ||
            operation === "-" && sign === "+" && valueKey(first) === valueKey(second)) {
          report("R1", "repeated-operand-template", prompt, n);
        }
      }
      if (item.answer.parts.length === 1 && operands.length >= 3) {
        const key = valueKey(item.answer.parts[0].value);
        const earlier = answers.get(key);
        if (earlier !== undefined) report("R1", "same-side-answer", `Same answer as Q${earlier}`, n);
        else answers.set(key, n);
      }
      for (const key of new Set(bracketGroups(prompt).map(group => valueOf(group, true)).flatMap(value =>
        value ? [`${value.top}/${value.bottom}`] : []))) {
        const used = bracketValues.get(key) ?? [];
        used.push(n);
        if (used.length === 3) report("R1", "repeated-bracket-value", `Group ${key} in Q${used.join(", Q")}`, n);
        bracketValues.set(key, used);
      }
      const mixedNotation = operands.find(decimal => decimal.includes(".") &&
        operands.some(fraction => fraction.includes("/") && valueKey(fraction) === valueKey(decimal)));
      if (mixedNotation) report("R1", "same-value-mixed-notation", `A fraction and ${mixedNotation} have the same value`, n);
      const comparison = numericComparison(item);
      if (comparison && prompts.slice(0, index).some((_, previous) => {
        const other = numericComparison(items[previous]);
        return other && comparison.operands.length >= 2 && other.key === comparison.key;
      })) report("R1", "reused-operand-multiset", "The same operands occur earlier on this side", n);
      const pair = numericParts(prompt).length === 2;
      const parts = new Map(repeatedParts(prompt).filter(part => !pair || part.label.startsWith("(")).map(part => [part.key, part]));
      for (const part of parts.values()) {
        const previous = groups.get(part.key);
        if (previous !== undefined) report("R1", "repeated-group", `${part.label} also occurs in Q${previous}`, n);
        else groups.set(part.key, n);
      }
      if (!pair) {
        const added = new Set([...prompt.matchAll(/([+-])\s*((?:\d+ +)?\d+\/\d+|\d+(?:\.\d+)?)/g)]
          .map(([, sign, operand]) => sign + valueKey(operand)));
        for (const term of added) {
          const used = additiveTerms.get(term) ?? [];
          used.push(n);
          additiveTerms.set(term, used);
          if (used.length === 3) report("R1", "reused-additive-term", `Term ${term} in Q${used.join(", Q")}`, n);
        }
      }
      const operations = prompt.match(/[+×÷-]/g);
      if (operations && operations.every(op => op === operations[0] && (op === "+" || op === "×")) && !/[()]/.test(prompt)) {
        const key = operations[0] + numericParts(prompt).sort().join(",");
        const earlier = commutativeRuns.get(key);
        if (earlier !== undefined) report("R1", "rearranged-operands", `Same parts as Q${earlier}`, n);
        else commutativeRuns.set(key, n);
      }
      if (pair) for (const value of new Set(operands.map(valueKey))) {
        const used = pairedOperands.get(value) ?? [];
        used.push({ number: n, startsHere: operands[0] !== undefined && valueKey(operands[0]) === value });
        pairedOperands.set(value, used);
        if (used.length === 3 && !used.every(occurrence => occurrence.startsHere)) {
          report("R1", "reused-pair-operand", `Operand ${value} in Q${used.map(occurrence => occurrence.number).join(", Q")}`, n);
        }
      }
      const group = initialGroup(prompt);
      const firstValue = operands[0];
      const starting = group ? [groupKey(group), firstValue && /[./]/.test(firstValue) && valueKey(firstValue)] : [firstValue && valueKey(firstValue)];
      for (const first of new Set(starting)) {
        if (!first) continue;
        const used = firsts.get(first) ?? [];
        used.push(n);
        firsts.set(first, used);
        if (used.length === 3) report("R1", "reused-first-operand", `First operand/group ${first} in Q${used.join(", Q")}`, n);
      }
    }
    for (const operand of new Set(operands)) {
      const key = valueKey(operand);
      const previous = forms.get(key);
      if (previous && previous.written !== operand && previous.question !== n) {
        report("R1", "same-value-different-form", `${previous.written} on Q${previous.question} and ${operand}`, n);
      } else if (!previous) forms.set(key, { written: operand, question: n });
    }
  }
  for (let index = 2; index < items.length; index++) {
    if (items.slice(index - 2, index + 1).some(item => item.face.kind === "story")) continue;
    const rows = prompts.slice(index - 2, index + 1).map(numbers);
    const conversion = items.slice(index - 2, index + 1);
    if (conversion.every(item => item.shape === "decimal.from-fraction")) {
      const answers = conversion.map(item => item.answer.parts[0]?.value ?? "");
      if (arithmeticRun(answers.map(magnitude).sort((a, b) => a - b))) {
        report("R1", "decimal-answer-counting-run", `Answers count ${answers.join(", ")}`, items[index].number);
      }
    }
    if (!rows.every(row => row.length === rows[0].length)) continue;
    for (let position = 0; position < rows[0].length; position++) {
      const written = rows.map(row => row[position]);
      if (arithmeticRun(written.map(magnitude))) {
        report("R1", "operand-step", `Operand ${position + 1} steps ${written.join(", ")}`, items[index].number);
        break;
      }
      if (written.every(number => /^\d*\.\d+$/.test(number)) &&
          new Set(written.map(number => number.split(".")[1].length)).size === 1 &&
          arithmeticRun(written.map(magnitude).sort((a, b) => a - b))) {
        report("R1", "shuffled-decimal-counting-run", `Operand ${position + 1} steps ${written.join(", ")}`, items[index].number);
        break;
      }
    }
  }
}
