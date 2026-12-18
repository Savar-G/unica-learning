import type { QuestionPackage } from "./question-package";

export type MethodPair = readonly [string, string];
export type TwoWaysInput = Pick<QuestionPackage, "text" | "templateId" | "operation"> & { level?: number | null };

const NO_TWO_WAYS = /place-value|expanded|digit|estimate|round|compare|order|count|likelihood|benchmark|value|probab|experiment|outcome|chance|two-events/;
const PROBABILITY_TEXT = /\bspin(?:s|ner)?\b|\bprobability\b|\bchance\b|\bpredict(?:ion|s|ed)?\b|\boutcomes?\b|\bat random\b/;

const skillOf = (p: Pick<QuestionPackage, "templateId">): string => p.templateId?.split("#")[0] ?? "";
const numbersIn = (text: string): number[] => (text.replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\d+/g) ?? []).map(Number);

export function trivialCalculation(numbers: readonly number[]): boolean {
  if (numbers.length < 2) return true;
  if (numbers.some((n) => n === 0 || n === 1)) return true;
  if (numbers.includes(10) && numbers.every((n) => n < 20)) return true;
  const big = numbers.filter((n) => n >= 10);
  if (!big.length) return false;
  const round = (unit: number) => numbers.every((n) => n % unit === 0 && n / unit < 10);
  return round(100) || round(10);
}

function earlyMethods(p: Pick<TwoWaysInput, "text" | "operation">): MethodPair | null {
  const t = `${p.operation?.kind ?? ""} ${p.text}`.toLowerCase();
  const small = Math.max(0, ...(p.text.match(/\d+/g) ?? []).map(Number)) < 20;
  if (small && /subtract|−|\s-\s|left|take|eats|gives|fewer|less|the rest/.test(t)) return ["count back", "count up from the smaller number"];
  const numbers = (p.text.match(/\d+/g) ?? []).map(Number);
  const pastTen = numbers.length >= 2 && numbers.reduce((a, b) => a + b, 0) > 10;
  if (small && /add|\+|more|in all|together|gets/.test(t)) return ["count on from the bigger number", pastTen ? "make a ten first" : "use your fingers"];
  if (/multiply|×|\beach\b|groups? of|packs? of|times/.test(t)) return ["split a number into parts", "use a fact you know, then the zeros"];
  if (/divide|÷|share|equally/.test(t)) return ["share in groups", "use a times fact"];
  if (/subtract|−|\s-\s|left|take|eats|gives|fewer|less/.test(t)) return ["take away the tens, then the ones", "count up from the smaller number"];
  if (/add|\+|more|in all|together|gets/.test(t)) return ["add the tens, then the ones", "make a ten first"];
  return null;
}

export const TWO_WAYS_LEVELS: ReadonlySet<number> = new Set([10, 19]);
export const twoWaysByKind = (p: Pick<TwoWaysInput, "level">): boolean => TWO_WAYS_LEVELS.has(p.level ?? 0);

export function twoWaysMethods(p: TwoWaysInput): MethodPair | null {
  if (!twoWaysByKind(p)) return p.templateId?.startsWith("6.4-lcm#") ? ["list both sets of multiples", "test multiples of the larger number"] : earlyMethods(p);
  const skill = skillOf(p);
  if (skill === "6.4-lcm") return ["list both sets of multiples", "test multiples of the larger number"];
  const text = p.text.toLowerCase();
  if (/pattern|rule|jump/.test(skill)) {
    const down = /take away|taken away|subtract|goes down|count back|decreas/.test(text) || /decreasing/.test(skill);
    if (/how much is (?:added|taken away)|what is the jump|what is the rule/.test(text))
      return [down ? "subtract the second number from the first" : "subtract the first number from the second", down ? "count back from the first number to the second" : "count on from the first number to the second"];
    if (/what is its first number/.test(text))
      return [down ? "add one jump to the second number" : "take away one jump from the second number", down ? "count on from the second number" : "count back from the second number"];
    if (/number \d+ is \?|what is number \d+/.test(text))
      return ["write each number of the pattern in turn", down ? "take away all the jumps at once" : "add all the jumps at once"];
    return null;
  }
  if (NO_TWO_WAYS.test(skill) || PROBABILITY_TEXT.test(text)) return null;
  const kind = p.operation?.kind ?? (/[×]\s*\?|\?\s*[×]/.test(text) ? "missing-factor" : /[×]|\btimes\b|groups? of|each (?:box|bag|row|pack)/.test(text) ? "multiply"
    : /[÷]|\bshare|equally\b/.test(text) ? "divide"
    : /−|\s-\s|\bleft\b|\btake(?:s)? away\b|\bfewer\b|\bless than\b|\bgives?\b|\beats?\b/.test(text) ? "subtract"
    : /\+|\bmore\b|\bin all\b|\btogether\b|\bgets\b/.test(text) ? "add" : null);
  if (!kind) return null;
  const numbers = numbersIn(p.text);
  if (["add", "subtract", "missing-addend"].includes(kind) && trivialCalculation(numbers)) return null;
  if (["add", "subtract", "missing-addend"].includes(kind) && Math.max(0, ...numbers) < 20) return null;
  if (["multiply", "divide", "missing-factor"].includes(kind)) {
    const parts = kind === "multiply" ? factorsOf(p, numbers) : kind === "divide" ? divideOperands(p.text, numbers) : missingFactorOperands(p.text, numbers);
    if (!parts || timesFact(kind, parts)) return null;
  }
  switch (kind) {
    case "add": case "missing-addend":
      return ["add the tens, then the ones", "make a friendly number first"];
    case "subtract":
      return ["take away the tens, then the ones", "count up from the smaller number"];
    case "multiply": {
      const factors = factorsOf(p, numbers);
      if (!factors) return null;
      if (factors.some((n) => n >= 20 && n % 10 === 0)) return ["split a number into parts", "use a fact you know, then the zeros"];
      if (factors.some((n) => n >= 18 && n < 100 && n % 10 >= 8)) return ["split a number into parts", "round up, then take away"];
      return null;
    }
    case "divide": return ["share in groups", "use a times fact"];
    case "missing-factor": return ["divide", "count up in groups"];
    default: return null;
  }
}

function factorsOf(p: Pick<TwoWaysInput, "text" | "operation">, numbers: readonly number[]): [number, number] | null {
  const op = p.operation;
  if (op && op.kind === "multiply" && typeof op.operands[0] === "number" && typeof op.operands[1] === "number") return [op.operands[0], op.operands[1]];
  const times = /(\d[\d,]*)\s*×\s*(\d[\d,]*)/.exec(p.text);
  if (times) return [Number(times[1].replace(/,/g, "")), Number(times[2].replace(/,/g, ""))];
  return numbers.length === 2 ? [numbers[0], numbers[1]] : null;
}

function divideOperands(text: string, numbers: readonly number[]): [number, number] | null {
  const m = /(\d[\d,]*)\s*÷\s*(\d[\d,]*)/.exec(text);
  if (m) return [Number(m[1].replace(/,/g, "")), Number(m[2].replace(/,/g, ""))];
  return numbers.length === 2 ? [numbers[0], numbers[1]] : null;
}

function missingFactorOperands(text: string, numbers: readonly number[]): [number, number] | null {
  const m = /(\d[\d,]*)\s*×\s*\?|\?\s*×\s*(\d[\d,]*)/.exec(text);
  const known = m ? Number((m[1] ?? m[2]).replace(/,/g, "")) : NaN;
  const rest = numbers.filter((n) => n !== known);
  return Number.isNaN(known) || rest.length !== 1 ? null : [known, rest[0]];
}

function timesFact(kind: string, parts: readonly [number, number]): boolean {
  if (kind === "multiply") return parts.every((n) => n <= 12);
  const [whole, by] = kind === "divide" ? parts : [parts[1], parts[0]];
  return by > 0 && whole % by === 0 && by <= 12 && whole / by <= 12;
}

export function writtenTwoWaysProblem(level: number, place: string | null | undefined, p: TwoWaysInput): string | null {
  if (place !== "solve-it-two-ways" || !TWO_WAYS_LEVELS.has(level) || twoWaysMethods({ ...p, level })) return null;
  return "Use 2 ways needs a sum or product with two methods: numbers of 20 or more, not a times-table fact, not a probability story";
}
