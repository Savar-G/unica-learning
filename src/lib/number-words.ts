export interface ReadNumber {
  value: number;
  form: "whole" | "decimal" | "fraction" | "percent" | "time" | "colon";
  clock?: true;
  money?: true;
  currency?: "¢" | "$";
  coin?: true;
  given?: "coin";
}

export const isCoin = (value: number, unit: string) => (unit === "¢" && [1, 5, 10, 25].includes(value)) || (unit === "$" && [1, 2].includes(value));

const CARDINALS = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
  "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
  "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
  "hundred", "thousand", "million", "billion",
];
const ORDINAL_OF: Record<string, string> = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
export const ordinalOf = (cardinal: string) => ORDINAL_OF[cardinal] ?? (cardinal.endsWith("y") ? `${cardinal.slice(0, -1)}ieth` : `${cardinal}th`);
const ORDER_WORDS = new Set(["first", "second", "third"]);
const ORDINALS = CARDINALS.filter((c) => c !== "zero").map(ordinalOf).filter((o) => !ORDER_WORDS.has(o));

export const NUMBER_WORDS: readonly string[] = [
  ...CARDINALS,
  ...["hundred", "thousand", "million", "billion"].map((w) => `${w}s`),
  "dozen", "dozens", "score", "scores", "half", "halves", "quarter", "quarters", "thirds",
  ...ORDINALS, ...ORDINALS.map((o) => `${o}s`),
  "twice",
];
export const OPERATOR_WORDS: readonly string[] = ["point", "minus", "negative", "plus", "times", "percent", "per cent"];
const THIRD_FRACTION = /\b(a|one|two)\s+third\b|\bthird\s+of\b/i;

const ALLOWED: readonly RegExp[] = [
  /\b(which|each|this|that|the)\s+one\b/gi,
  /\b(ones|tens|hundreds|thousands)\s+(digits?|places?|columns?)\b/gi,
  /\b\d+\s+(ones|tens|hundreds|thousands)\b/gi,
  /\b(ten|five)-frames?\b/gi,
];
const ONE_MORE_LESS = /\bone\s+(more|less)\b/gi;
const QUARTER_COIN = /\b(a\s+)?quarters?\b/gi;
export const isOneMoreLessSkill = (skill: string) => /one-more-less/.test(skill);

const wordRe = (w: string) => w.replace(" ", "\\s+");
const NUMBER_RE = new RegExp(`\\b(${NUMBER_WORDS.map(wordRe).join("|")})\\b`, "i");
const NEAR = `(?:\\d|\\b(?:${NUMBER_WORDS.map(wordRe).join("|")})\\b)`;
const OPERATOR_RE = new RegExp(`${NEAR}[\\s-]*\\b(?:${OPERATOR_WORDS.map(wordRe).join("|")})\\b|\\b(?:${OPERATOR_WORDS.map(wordRe).join("|")})\\b[\\s-]*[−-]?${NEAR}`, "i");

export interface WordContext { skill: string | null; money: boolean }

export function numberWordProblem(text: string, { skill, money }: WordContext): string | null {
  const operator = text.match(OPERATOR_RE);
  if (operator) return `"${operator[0]}" is a number in words: write every number in digits and signs`;
  let rest = text;
  for (const re of ALLOWED) rest = rest.replace(re, " ");
  if (skill && isOneMoreLessSkill(skill)) rest = rest.replace(ONE_MORE_LESS, " ");
  if (money) rest = rest.replace(QUARTER_COIN, " ");
  const word = rest.match(THIRD_FRACTION) ?? rest.match(NUMBER_RE);
  return word ? `"${word[0]}" is a number in words: write every number in digits` : null;
}

export type SignOperation = "subtraction" | "multiplication" | "division" | "comparison";

export function signOperation(sign: string): SignOperation | null {
  switch (sign) {
    case "-": case "−": return "subtraction";
    case "×": case "*": return "multiplication";
    case "÷": return "division";
    case "<": case ">": case "≤": case "≥": return "comparison";
    default: return null;
  }
}

export function textOperations(text: string): SignOperation[] {
  const out = new Set<SignOperation>();
  for (const c of text) {
    const op = c === "-" || c === "−" ? null : signOperation(c);
    if (op) out.add(op);
  }
  if (/(\d|\))\s*[-−]\s*[\d(]|(^|[^A-Za-z])[A-Za-z]\s+[-−]\s+[\dA-Za-z(]/.test(text)) out.add("subtraction");
  if (/\d\s*[xX](?![A-Za-z])|(?<![A-Za-z])[xX]\s*\d/.test(text)) out.add("multiplication");
  return [...out];
}

export function groupingWords(text: string): string | null {
  return text.match(/\b\d+\s+(?:groups|lots|rows)\s+of\s+\d+/i)?.[0] ?? text.match(/\b(?:lots|rows)\s+of\b/i)?.[0] ?? null;
}

const NORMALISE: [RegExp, string][] = [[/[‘’]/g, "'"], [/[“”]/g, '"'], [/–/g, "-"]];
export const normaliseAiText = (text: string) => NORMALISE.reduce((t, [re, to]) => t.replace(re, to), text);

const ALLOWED_CHAR = /[A-Za-z0-9 .,?!'"\-\u2212:()$¢%/+=×÷<>]/;

export const NUMBER_FORMS: readonly { name: string; form: RegExp; example: string }[] = [
  { name: "whole number", form: /^\d+$/, example: "345" },
  { name: "thousands", form: /^\d{1,3}(,\d{3})+$/, example: "12,500" },
  { name: "decimal", form: /^\d+\.\d+$/, example: "0.5" },
  { name: "fraction", form: /^\d+\/\d+$/, example: "1/2" },
  { name: "percent", form: /^\d+(\.\d+)?%$/, example: "50%" },
  { name: "clock time (on a time skill) or ratio", form: /^\d+:\d+$/, example: "3:30" },
  { name: "dollars", form: /^\$(\d+|\d{1,3}(,\d{3})+)(\.\d{2})?$/, example: "$4.75" },
  { name: "cents", form: /^\d+¢$/, example: "25¢" },
];

function numberTokenProblem(text: string): string | null {
  const spaced = text.match(/\d \d{3}(?!\d)/);
  if (spaced) return `"${spaced[0]}" is not a number form we print: a number split by a space; write 10,000`;
  const re = /[0-9.,:/%$¢-]+/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    let token = m[0];
    if (!/[0-9%$¢]/.test(token)) continue;
    token = token.replace(/(?<=[0-9%¢])[.,:]+$/, "");
    if (token.startsWith("-") && /^-[0-9$]/.test(token)) token = token.slice(1);
    if (!NUMBER_FORMS.some((f) => f.form.test(token))) return `"${m[0]}" is not a number form we print: write numbers like ${NUMBER_FORMS.map((f) => f.example).join(", ")}`;
  }
  return null;
}

export function aiTextProblem(raw: string, context: WordContext): string | null {
  const text = normaliseAiText(raw);
  const bad = [...text].find((c) => !ALLOWED_CHAR.test(c));
  if (bad !== undefined) return `the character "${bad}" (U+${bad.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}) is not allowed: use plain letters, digits and - for minus`;
  return numberTokenProblem(text) ?? numberWordProblem(text, context);
}

export function readNumbers(text: string): ReadNumber[] {
  const out: ReadNumber[] = [];
  const re = /([−-])?(\$)?(\d+:\d+|\d{1,3}(?:[ ,  ]\d{3})+(?!\d)|\d+(?:\.\d+)?(?:\/\d+)?)(%|¢)?/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const [, minus, dollar, body, after] = m;
    const prior = text.slice(0, m.index).trimEnd();
    const sign = minus && !/(\d|\)|(^|[^A-Za-z])[A-Za-z])$/.test(prior) ? -1 : 1;
    if (body.includes(":")) {
      const [h, min] = body.split(":").map(Number);
      const clock = /^\d{1,2}:\d{2}$/.test(body) && h <= 24 && min <= 59 ? { clock: true as const } : {};
      out.push({ value: h, form: "colon", ...clock }, { value: min, form: "colon", ...clock });
      continue;
    }
    if (body.includes("/")) {
      const [a, b] = body.split("/").map(Number);
      out.push({ value: sign * a, form: "fraction" }, { value: b, form: "fraction" });
      continue;
    }
    const value = sign * Number(body.replace(/[ ,  ]/g, ""));
    if (after === "%") { out.push({ value, form: "percent" }); continue; }
    const unit = dollar ? "$" : after === "¢" ? "¢" : null;
    const r: ReadNumber = { value, form: Number.isInteger(value) ? "whole" : "decimal" };
    out.push(unit ? { ...r, money: true, currency: unit, ...(isCoin(value, unit) ? { coin: true as const } : {}) } : r);
  }
  return out;
}
