import { printedAnswerKey, printedNumericAnswer, printedValue } from "./printed-answer-keys";
const PHYSICAL_UNIT = /^(?:(?:(?:milli)?lit(?:re|er)|(?:milli|centi|kilo)?met(?:re|er)|(?:kilo)?gram)s?|mL|L|mm|cm|km|m|kg|g)$/i;

const ZERO = BigInt(0), ONE = BigInt(1), TEN = BigInt(10);
const SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const NUMBER = /(?<![\d.])(?:\d+ \d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)(?![\d.]\d)/g;
const NUMERAL_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const WORD = new RegExp(`\\b(?:${NUMERAL_WORDS.join("|")})\\b`, "gi");
const TRIANGLE_LABEL = /\b(?:(?:30°?\s*-\s*60°?\s*-\s*90°?|45°?\s*-\s*45°?\s*-\s*90°?)(?=\s*(?::|triangle\b))|45s(?=\s*:))/gi;
const ORDINAL_LABEL = /\b\d+(?:st|nd|rd|th)\b/gi;
const NUMBERED_HEADER = /(^|\|)\s*((?:question|example|step|part|slot)\s+|q)\d+\s*([:.)])/gi;
const EXPONENT = /\^\s*(?:\([^()]*\)|[+-]?\s*\d+(?:\.\d+)?|[a-z])/gi;
const UNARY_SIGN = /(?:^|[(=,;:[{<>≤≥×÷+*/^-]\s*)([+-])\s*$/;

function normalized(text: string): string {
  return text.replace(/[−–]/g, "-").replace(/[⁄∕]/g, "/").replace(/\s*\/\s*/g, "/")
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, exponent => "^" + [...exponent].map(digit => SUPERSCRIPTS.indexOf(digit)).join(""))
    .replace(/\s*(?:, x)?\s*=\s*□\s*$|\s*□\s*$/, "").replace(/\s+/g, " ").trim();
}

function exact(raw: string): string | null {
  const sign = raw.startsWith("-") ? -ONE : ONE;
  const text = raw.replace(/^[+-]/, "");
  const fraction = /^(?:(\d+) )?(\d+)\/(\d+)$/.exec(text);
  const decimal = /^(\d*)\.(\d+)$/.exec(text);
  const bottom = fraction ? BigInt(fraction[3]) : decimal ? TEN ** BigInt(decimal[2].length) : ONE;
  if (bottom === ZERO) return null;
  const top = sign * (fraction ? BigInt(fraction[1] ?? "0") * bottom + BigInt(fraction[2])
    : decimal ? BigInt(decimal[1] + decimal[2]) : BigInt(text));
  let a = top < ZERO ? -top : top;
  let b = bottom;
  while (b) [a, b] = [b, a % b];
  return `${top / a}/${bottom / a}`;
}

function signAt(text: string, at: number): string {
  const before = text.slice(0, at);
  return UNARY_SIGN.exec(before)?.[1] ?? /\b[a-z]{2,}\s+([+-])\s*$/i.exec(before)?.[1] ?? "";
}

const SCALAR = /^[+-]?(?:\d+ \d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)$/;

function comparable(prompt: string): string {
  return normalized(prompt)
    .replace(/\b(leg|step|case|part|question|side)\s+\d+\b/gi, "$1")
    .replace(NUMBERED_HEADER, "$1$2#$3").replace(ORDINAL_LABEL, "#ordinal")
    .replace(WORD, word => String(NUMERAL_WORDS.indexOf(word.toLowerCase())));
}

function compact(text: string): string {
  return text.replace(/(\d) (?=\d+\/\d)/g, "$1~").replace(/\s+/g, "").replaceAll("~", " ");
}

function algebraicBase(before: string): boolean {
  if (/[a-z]\s*$/i.test(before)) return true;
  if (!before.trimEnd().endsWith(")")) return false;
  let depth = 0;
  const base = before.trimEnd();
  for (let at = base.length - 1; at >= 0; at--) {
    if (base[at] === ")") depth++;
    if (base[at] === "(" && --depth === 0) return /[a-z]/i.test(base.slice(at + 1).replaceAll("sqrt", ""));
  }
  return false;
}

function promptNumbers(text: string, signedTerms = false): { shell: string; givens: (string | null)[] } {
  const degrees = [...text.matchAll(EXPONENT)].filter(power => algebraicBase(text.slice(0, power.index)));
  const nonGivens = [...degrees, ...text.matchAll(TRIANGLE_LABEL)];
  const givens: (string | null)[] = [];
  let shell = "";
  let end = 0;
  for (const match of text.matchAll(NUMBER)) {
    if (nonGivens.some(span => match.index >= span.index && match.index < span.index + span[0].length)) continue;
    const sign = signAt(text, match.index);
    const start = sign ? text.lastIndexOf(sign, match.index - 1) : match.index;
    shell += text.slice(end, start) + "#";
    const signOfTerm = signedTerms && /-\s*$/.test(text.slice(0, match.index)) ? "-" : sign;
    givens.push(exact(signOfTerm + match[0]));
    end = match.index + match[0].length;
  }
  return { shell: compact(shell + text.slice(end)), givens };
}

function operationMarks(text: string): { at: number; rank: number }[] {
  const marks: { at: number; rank: number }[] = [];
  const numbers = [...text.matchAll(NUMBER)];
  let depth = 0;
  for (let at = 0; at < text.length; at++) {
    const symbol = text[at];
    if (symbol === "(") {
      depth++;
      continue;
    }
    if (symbol === ")") {
      depth--;
      continue;
    }
    if (depth !== 0) continue;
    if (symbol === "+" || symbol === "-") {
      if (/(?:^|[(=,;×÷+*/^-])\s*$/.test(text.slice(0, at))) continue;
      marks.push({ at, rank: 1 });
    } else if (/[×·*÷/]/.test(symbol)) {
      if (symbol === "/" && numbers.some(number => number.index < at && at < number.index + number[0].length)) continue;
      marks.push({ at, rank: 2 });
    } else if (symbol === "^") {
      marks.push({ at, rank: 3 });
    }
  }
  return marks;
}

function unwrap(text: string): string {
  let expression = text.trim();
  while (expression.startsWith("(") && expression.endsWith(")")) {
    let depth = 0;
    const groupEnd = [...expression].findIndex(character => {
      if (character === "(") depth++;
      if (character === ")") depth--;
      return depth === 0;
    });
    if (groupEnd !== expression.length - 1) break;
    expression = expression.slice(1, -1).trim();
  }
  return expression;
}

function expressionOf(prompt: string): string {
  return unwrap(prompt.replace(/^(?:calculate|evaluate|simplify)\s+/i, "").replace(/[.?]$/, "").trim());
}

function wholeParts(prompt: string): string[] {
  const equations = prompt.replace(/:\s*$/, "").split(/\s*(?:;|\|)\s*/);
  if (equations.length > 1 && equations.every(equation => /^[\d.a-z=+\-×÷*/^() ]+$/i.test(equation) && equation.includes("="))) {
    return equations.map(compact);
  }

  const expression = expressionOf(prompt);
  const factors: string[] = [];
  let end = 0;
  for (const group of expression.matchAll(/\((?:[^()]|\([^()]*\))*\)/g)) {
    const separator = expression.slice(end, group.index).trim();
    if (end === 0 ? separator : !/^[×·*÷/]?$/.test(separator)) return [];
    factors.push(compact(group[0].slice(1, -1)));
    end = group.index + group[0].length;
  }
  return factors.length >= 2 && !expression.slice(end).trim() ? factors : [];
}

function embeddedGroups(prompt: string): string[] {
  const expression = expressionOf(prompt);
  if (/[a-z]{2,}/i.test(expression) || /[=:;,]/.test(expression)) return [];
  return [...expression.matchAll(/\((?=[^()]*[a-z])([^()]*[+-][^()]+)\)/gi)].map(group => compact(group[1]));
}

function sharedEmbeddedGroup(a: string, b: string): string | undefined {
  return embeddedGroups(a).find(group => embeddedGroups(b).includes(group));
}

function unmatched(first: readonly (string | null)[], second: readonly (string | null)[]): number {
  const rest = [...second];
  let missing = 0;
  for (const value of first) {
    const index = rest.indexOf(value);
    if (index === -1) missing++;
    else rest.splice(index, 1);
  }
  return missing;
}

function matchesWithExtraOperand(smaller: string, larger: string): boolean {
  return [...larger.matchAll(/(?=(#(?:[a-z])?[+×÷-]|[+×÷-]#(?:[a-z])?))/g)].some(match =>
    larger.slice(0, match.index) + larger.slice(match.index + match[1].length) === smaller);
}

function repeatedParameterChange(a: ReturnType<typeof promptNumbers>, b: ReturnType<typeof promptNumbers>): boolean {
  if (a.shell !== b.shell || a.givens.length < 3 || a.givens.length !== b.givens.length) return false;
  const changed = a.givens.flatMap((value, index) => value === b.givens[index] ? [] : [index]);
  if (changed.length < 2) return false;
  const positions = [...a.shell.matchAll(/#/g)];
  const groups = [...a.shell.matchAll(/\([^()]*#[^()]*\)/g)];
  const groupPlace = (given: number) => {
    const at = positions[given].index;
    const group = groups.find(({ index, 0: text }) => index < at && at < index + text.length);
    if (!group) return undefined;
    return JSON.stringify([group[0].match(/[a-z]/g)?.sort(), group[0].slice(0, at - group.index).split("#").length]);
  };
  const [first] = changed;
  const place = groupPlace(first);
  return place !== undefined && changed.every(index => groupPlace(index) === place &&
    a.givens[index] === a.givens[first] && b.givens[index] === b.givens[first]);
}

function repeatedSquareParameter(a: string, b: string): boolean {
  const profile = (value: string) => {
    const match = /^\((\d*[a-z])([+-]\d+)\)\^2-(\d+)$/.exec(compact(value));
    if (!match || BigInt(match[2]) ** BigInt(2) !== BigInt(match[3])) return null;
    return { lead: match[1], offset: match[2] };
  };
  const first = profile(a), second = profile(b);
  return first !== null && second !== null && first.lead === second.lead && first.offset !== second.offset;
}

function signOnlyChange(a: string, b: string): boolean {
  const first = compact(a), second = compact(b);
  if (first.length !== second.length || promptNumbers(a).givens.length < 3) return false;
  const differences = [...first].flatMap((character, index) => character === second[index] ? [] : [index]);
  return differences.length === 1 && [first[differences[0]], second[differences[0]]].sort().join("") === "+-";
}

function sharedPart(a: string, b: string): string | undefined {
  const first = wholeParts(a), second = wholeParts(b);
  return first.find(part => (second.length ? second : [compact(expressionOf(b))]).includes(part))
    ?? second.find(part => part === compact(expressionOf(a)));
}

function oneChangedGiven(a: ReturnType<typeof promptNumbers>, b: ReturnType<typeof promptNumbers>): boolean {
  return a.shell === b.shell && a.givens.length >= 3 && a.givens.length === b.givens.length
    && a.givens.filter((number, position) => number !== b.givens[position]).length === 1;
}

function asValue(raw: string): string | null {
  const text = unwrap(normalized(raw));
  if (SCALAR.test(text)) return exact(text);
  return null;
}

interface AnswerValue { place: string; value: string }

function answerValues(answers: readonly string[]): AnswerValue[] {
  return answers.flatMap((raw, part) => {
    const cleaned = normalized(raw).replace(/^(?:higher|lower|first|second|shop [ab]|plan [ab])\s+(?:by\s+)?/i, "");
    return unwrap(cleaned).split(/\s*(?:,|\bor\b)\s*/).flatMap((answer, component) => {
      const text = answer.replace(/^[a-z]\s*=\s*/i, "");
      const signs = text.includes("±") ? [text.replace("±", "+"), text.replace("±", "-")] : [text];
      return signs.flatMap(signed => {
        const value = asValue(signed);
        return value === null ? [] : [{ place: `${part}:${component}`, value }];
      });
    });
  });
}

function finalOperands(prompt: string): string[] {
  const prose = /^(?:add (.+) (?:and|to) (.+)|subtract (.+) from (.+)|multiply (.+) by (.+)|divide (.+) by (.+))[.?]?$/i.exec(prompt);
  if (prose) return prose.slice(1).filter(Boolean).map(operand => operand.replace(/[.?]$/, ""));

  const expression = expressionOf(prompt);
  if (!/^(?:sqrt|[a-z\d.()+\-×÷*/^√· ])+$/i.test(expression) || /[a-z]{2,}/i.test(expression.replaceAll("sqrt", ""))) return [];
  const marks = operationMarks(expression);
  if (marks.every(mark => mark.rank > 2)) {
    const groups = wholeParts(expression);
    if (groups.length >= 2) return groups;
  }
  const last = marks.reduce<(typeof marks)[number] | undefined>((pick, mark) =>
    !pick || mark.rank < pick.rank || (mark.rank === pick.rank && mark.rank !== 3) ? mark : pick, undefined);
  if (!last) return [];
  return [expression.slice(0, last.at), expression.slice(last.at + 1)];
}

export interface PrintedPin {
  slot: string;
  prompt: string;
  answers: readonly string[];
  inverseByDesign?: boolean;
  shape?: string;
  story?: boolean;
  units?: readonly (string | undefined)[];
}

function solutionPin(equation: string): PrintedPin {
  const steps = equation.split(/\s*=\s*/);
  const reversed = steps.length > 1 && asValue(steps[0]) !== null;
  return {
    slot: "solution",
    prompt: reversed ? steps.at(-1)! : steps[0],
    answers: steps.length < 2 ? [] : [reversed ? steps[0] : steps.at(-1)!],
  };
}

function givenRelations(prompt: string, answers: readonly AnswerValue[]): Set<string> {
  const algebra = /[a-z](?=[\d .()+\-×÷*/^=<>≤≥;]|$)/i.test(prompt)
    && /^[a-z\d .()+\-×÷*/^=<>≤≥;,|]+$/i.test(prompt) && !/[a-z]{2,}/i.test(prompt);
  const { shell, givens } = promptNumbers(prompt.replace(EXPONENT, "^#"), algebra);
  return new Set(answers.flatMap(({ place, value }) => givens.flatMap((given, position) =>
    given === value ? [JSON.stringify([shell, place, position])] : [])));
}

const FLAGGED_MEASUREMENT_DENOMINATORS = new Set([7, 9, 11, 13, 14, 18]);

export function checkPinNumbers(
  pins: readonly PrintedPin[],
  equation: string | undefined,
  report: (rule: string, message: string, slot?: string) => void,
): void {
  const items = [...(equation ? [solutionPin(equation)] : []), ...pins].map(pin => {
    const prompt = comparable(pin.prompt);
    const answers = answerValues(pin.answers);
    const storyText = prompt.replace(/\b[23] sections\b/g, "sections").replace(/\b2-digit\b/g, "digit");
    const algebra = prompt.match(/[+-]?\d*\s*\([a-z][^()]*\)(?:\^\d+)?/g) ?? [];
    return { ...pin, text: prompt, numbers: promptNumbers(prompt), storyNumbers: promptNumbers(storyText).givens, storyAlgebra: promptNumbers(algebra.join("+")),
      values: [...answers.map(answer => answer.value), ...pin.answers.map(printedValue)],
      relations: pin.inverseByDesign ? new Set<string>() : givenRelations(prompt, answers) };
  });

  for (const [index, item] of items.entries()) {
    if (item.story) item.answers.forEach((answer, at) => {
      const unit = item.units?.[at];
      const value = printedNumericAnswer(answer);
      if (unit && PHYSICAL_UNIT.test(unit) && value && FLAGGED_MEASUREMENT_DENOMINATORS.has(Number(value.bottom))) {
        report("story-answer-realism", `${answer} ${unit} uses /${value.bottom}`, item.slot);
      }
    });
    const terms = compact(item.text).match(/[+-]?\d*[a-z]/g);
    if (terms?.length === 3 && terms.join("") === compact(item.text)) {
      const cancelled = terms.find((term, i) => {
        const [a, b] = terms.filter((_, j) => i !== j);
        return item.values.includes(term.replace(/^\+/, "")) &&
          a.replace(/^[+-]/, "") === b.replace(/^[+-]/, "") && a.startsWith("-") !== b.startsWith("-");
      });
      if (cancelled && !finalOperands(item.text).map(printedValue).includes(printedValue(cancelled))) {
        report("answer-equals-given", `(a) equal and opposite terms leave the printed answer in "${item.prompt}"`, item.slot);
      }
    }
    const operands = finalOperands(item.text).map(printedValue);
    const repeats = [...new Set(item.values.filter(value => operands.includes(value)))];
    for (const value of repeats) {
      report("answer-equals-given", `(a) the answer repeats a final operand (${value.replace(/\/1$/, "")}) in "${item.prompt}"`, item.slot);
    }
    for (const other of items.slice(0, index)) {
      if (item.slot === other.slot) continue;
      const part = sharedPart(item.text, other.text);
      if (part !== undefined || oneChangedGiven(item.numbers, other.numbers)) {
        const reason = part === undefined ? "only one given changes" : `the whole part "${part}" repeats`;
        report("one-number-change", `${reason} between ${other.slot} and ${item.slot}: "${other.prompt}" / "${item.prompt}"`, item.slot);
      }
      const detail = `${other.slot} and ${item.slot}: "${other.prompt}" / "${item.prompt}"`;
      const [smaller, larger] = [item.numbers, other.numbers].sort((a, b) => a.givens.length - b.givens.length);
      if (!item.story && !other.story && item.shape === other.shape && smaller.givens.length >= 2 &&
        larger.givens.length - smaller.givens.length === 1 && matchesWithExtraOperand(smaller.shell, larger.shell) &&
        unmatched(smaller.givens, larger.givens) === 0) {
        report("extra-operand", detail, item.slot);
      }
      if (item.story && other.story && item.storyNumbers.length >= 3 &&
        item.storyNumbers.length === other.storyNumbers.length &&
        item.storyNumbers.filter((given, at) => given !== other.storyNumbers[at]).length === 1) {
        report("story-one-number-change", detail, item.slot);
      }
      if (repeatedParameterChange(item.story ? item.storyAlgebra : item.numbers, other.story ? other.storyAlgebra : other.numbers) ||
        item.shape === "poly.factor-substitution" && other.shape === item.shape && repeatedSquareParameter(item.text, other.text)) {
        report("repeated-parameter", detail, item.slot);
      }
      if (part === undefined && sharedEmbeddedGroup(item.text, other.text)) report("shared-embedded-group", detail, item.slot);
      if (signOnlyChange(item.text, other.text)) report("sign-only-change", detail, item.slot);
      const answerKey = printedAnswerKey(item.answers);
      if (other.slot.toLowerCase() === "solution" && answerKey !== undefined && answerKey === printedAnswerKey(other.answers)) {
        report("answer-equals-solution", detail, item.slot);
      }

      if ([...item.relations].some(relation => other.relations.has(relation))) {
        report("answer-equals-given", `(b) the answer equals the same given position in ${other.slot} and ${item.slot}: "${other.prompt}" / "${item.prompt}"`, item.slot);
      }
    }
  }
}
