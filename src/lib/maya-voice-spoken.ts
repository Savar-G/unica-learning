import { spokenLcm } from "./maya/spoken-question";

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function words(digits: string): string {
  const n = Number(digits.replace(/,/g, ""));
  if (!Number.isInteger(n) || n < 0 || n >= 100 || !/^\d[\d,]*$/.test(digits)) return digits;
  if (n < 20) return ONES[n];
  return n % 10 ? `${TENS[Math.floor(n / 10)]} ${ONES[n % 10]}` : TENS[Math.floor(n / 10)];
}

const DENOMINATORS = ["", "", "half", "third", "quarter", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth",
  "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth"];

function fraction(numerator: string, denominator: string): string {
  const d = Number(denominator);
  if (!/^\d+$/.test(numerator) || !/^\d+$/.test(denominator) || d < 2 || d >= DENOMINATORS.length) return `${numerator} over ${denominator}`;
  const one = Number(numerator) === 1;
  const name = DENOMINATORS[d];
  return `${words(numerator)} ${one ? name : name === "half" ? "halves" : `${name}s`}`;
}

const VULGAR: Record<string, [string, string]> = {
  "½": ["1", "2"], "⅓": ["1", "3"], "⅔": ["2", "3"], "¼": ["1", "4"], "¾": ["3", "4"], "⅕": ["1", "5"], "⅖": ["2", "5"],
  "⅗": ["3", "5"], "⅘": ["4", "5"], "⅙": ["1", "6"], "⅚": ["5", "6"], "⅐": ["1", "7"], "⅛": ["1", "8"], "⅜": ["3", "8"],
  "⅝": ["5", "8"], "⅞": ["7", "8"], "⅑": ["1", "9"], "⅒": ["1", "10"],
};
const VULGAR_CLASS = Object.keys(VULGAR).join("");

const UNITS: Record<string, [string, string]> = {
  mm: ["millimetre", "millimetres"], cm: ["centimetre", "centimetres"], dm: ["decimetre", "decimetres"], m: ["metre", "metres"],
  km: ["kilometre", "kilometres"], mg: ["milligram", "milligrams"], g: ["gram", "grams"], kg: ["kilogram", "kilograms"],
  mL: ["millilitre", "millilitres"], ml: ["millilitre", "millilitres"], L: ["litre", "litres"],
};
const UNIT_PATTERN = "mm|cm|dm|km|mg|kg|mL|ml|m|g|L";
const LENGTHS = new Set(["mm", "cm", "dm", "m", "km"]);

function unit(name: string, power: string | undefined, single: boolean): string {
  const [one, many] = UNITS[name];
  const said = single ? one : many;
  if (power && LENGTHS.has(name)) return `${power === "²" ? "square" : "cubic"} ${said}`;
  if (power) return `${said} ${power === "²" ? "squared" : "cubed"}`;
  return said;
}

function money(dollars: string, cents: string | undefined): string {
  const whole = dollars.replace(/,/g, "");
  const c = cents === undefined ? 0 : Number(cents.padEnd(2, "0"));
  const dollarText = `${dollars} ${whole === "1" ? "dollar" : "dollars"}`;
  const centText = `${c} ${c === 1 ? "cent" : "cents"}`;
  if (c === 0) return dollarText;
  if (Number(whole) === 0) return centText;
  return `${dollarText} and ${centText}`;
}

function time(hour: string, minute: string, meridiem: boolean): string {
  const h = words(String(Number(hour)));
  const m = Number(minute);
  if (m === 0) return meridiem ? h : `${h} o'clock`;
  return m < 10 ? `${h} oh ${ONES[m]}` : `${h} ${words(String(m))}`;
}

const SUPERSCRIPT: Record<string, string> = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9" };
const power = (p: string) => (p === "2" ? " squared" : p === "3" ? " cubed" : ` to the power of ${p}`);

function parts(word: string): [string, string, string] {
  const m = /^([("'[“‘]*)([\s\S]*?)([)"'\]”’.,;:!?]*)$/.exec(word);
  return m ? [m[1], m[2], m[3]] : ["", word, ""];
}

function leftOperand(word: string | undefined): boolean {
  if (word === undefined) return false;
  const core = word.replace(/[)\]]+$/, "");
  if (/^(\?|□|_{2,})$/.test(core)) return true;
  if (new RegExp(`^(${UNIT_PATTERN})[²³]?$`).test(core)) return true;
  return new RegExp(`[\\d${VULGAR_CLASS}²³⁰¹⁴⁵⁶⁷⁸⁹%¢°_]$`).test(core);
}

function rightOperand(word: string | undefined): boolean {
  if (word === undefined) return false;
  const core = word.replace(/^[([]+/, "");
  if (/^(\?|□)[.,;:!?)]*$/.test(core)) return true;
  return new RegExp(`^([$]?\\d|[−–-][$]?\\d|\\.\\d|[${VULGAR_CLASS}]|_{2,}|√)`).test(core);
}

const numberBefore = (word: string | undefined) => word !== undefined && new RegExp(`[\\d${VULGAR_CLASS}]$`).test(word.replace(/[)\]]+$/, ""));

const STANDALONE: Record<string, string> = {
  "+": "plus", "×": "times", "÷": "divided by", "=": "equals", "<": "less than", ">": "greater than", "≤": "less than or equal to",
  "≥": "greater than or equal to", "≠": "is not equal to", "≈": "is about", "√": "the square root of",
};
const BETWEEN: Record<string, string> = { "−": "minus", "–": "minus", "-": "minus", "*": "times", x: "times", X: "times", "/": "divided by", R: "remainder", r: "remainder", ":": "to" };

const SIGNS = new Set([...Object.keys(STANDALONE), ...Object.keys(BETWEEN)].filter(k => !/^[a-zA-Z:]$/.test(k)));
const MIXED_NEXT = new RegExp(`^(\\d+)/(\\d+)(?![\\d/]|[.,]\\d)|^[${VULGAR_CLASS}]`);
const MATH = new RegExp(`[\\d$¢%²³⁰¹⁴⁵⁶⁷⁸⁹=+×÷<>≤≥≠≈√_□−–*^°${VULGAR_CLASS}]`);

function spokenWord(word: string, prev: string | undefined, next: string | undefined): string {
  if (Object.hasOwn(STANDALONE, word)) return STANDALONE[word];
  if (Object.hasOwn(BETWEEN, word)) return leftOperand(prev) && rightOperand(next) ? BETWEEN[word] : word;
  if (/^\?[.!?]*$/.test(word) && prev !== undefined && /=$/.test(prev)) return `what${word}`;
  if (word === "?" && next !== undefined && SIGNS.has(next)) return "what";
  if (/^(_{2,}|□)$/.test(word)) return "blank";

  const [lead, core, trail] = parts(word);
  const unitWord = new RegExp(`^(${UNIT_PATTERN})([²³])?$`).exec(core);
  if (unitWord && !lead && numberBefore(prev)) return `${unit(unitWord[1], unitWord[2], /^1$/.test(prev!.replace(/[)\]]+$/, "")))}${trail}`;
  const meridiem = /^([ap])\.?m\.?([,;:!?]*)$/i.exec(word);
  if (meridiem && numberBefore(prev)) return `${meridiem[1].toLowerCase()}.m.${meridiem[2]}`;

  if (/\d{4}-\d{1,2}-\d{1,2}/.test(word) || /\d{1,2}\/\d{1,2}\/\d{2,4}/.test(word)) return word;
  if (!MATH.test(word)) return word;
  if (/^\d+$/.test(word) && next !== undefined && MIXED_NEXT.test(next)) return words(word);

  let s = word;
  if (prev !== undefined && /^\d+$/.test(prev)) {
    s = s.replace(MIXED_NEXT, (all: string, n?: string, d?: string) => `and ${n !== undefined ? fraction(n, d!) : fraction(...VULGAR[all])} `);
  }
  s = s.replace(/(^|[([=<>≤≥≠≈+×÷*/:])[−–-](?=[$.]?\d)/g, (_all: string, before: string, at: number) =>
    at === 0 && !before && leftOperand(prev) ? "minus " : `${before}negative `);
  if (!/^\(?\d+-\d+-\d+[).,;:!?]*$/.test(word)) s = s.replace(/(?<=[\d)_%²³°])\s*[−–-]\s*(?=[\d(_$])/g, " minus ");
  s = s.replace(/\$(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d|[.,]\d)/g, (_all: string, d: string, c?: string) => ` ${money(d, c)} `);
  s = s.replace(/(?<![\d.])(\d+)¢/g, (_all: string, c: string) => ` ${c} ${c === "1" ? "cent" : "cents"} `);
  const meridiemNext = next !== undefined && /^[ap]\.?m\.?[,;:!?]*$/i.test(next);
  s = s.replace(/(?<![\d:.])(\d{1,2}):(\d{2})(\s*[ap]\.?m\.?(?![a-z]))?(?![\d:]|[.,]\d)/gi, (all: string, h: string, m: string, mer?: string) =>
    Number(h) > 23 || Number(m) > 59 ? all : ` ${time(h, m, !!mer || meridiemNext)}${mer ? ` ${mer.trim()[0].toLowerCase()}.m.` : ""} `);
  s = s.replace(/(?<![\d:.])(\d+):(\d)(?![\d:])/g, "$1 to $2");
  s = s.replace(/(?<![A-Za-z\d])(mm|cm|dm|km|m)([²³])/g, (_all: string, u: string, p: string) => ` ${unit(u, p, false)} `);
  s = s.replace(/(?<![A-Za-z])([A-Za-z])²/g, "$1 squared").replace(/(?<![A-Za-z])([A-Za-z])³/g, "$1 cubed");
  s = s.replace(/(\d)([²³⁰¹⁴⁵⁶⁷⁸⁹]+)(?![A-Za-z])/g, (_all: string, d: string, sup: string) => `${d}${power([...sup].map(c => SUPERSCRIPT[c]).join(""))}`);
  s = s.replace(/(\d)\^(\d+)/g, (_all: string, d: string, p: string) => `${d}${power(p)}`);
  s = s.replace(/(\d)\s*%/g, "$1 percent");
  s = s.replace(/(\d)\s*°\s*([CF](?![A-Za-z]))?/g, (_all: string, d: string, scale?: string) =>
    `${d} degrees${scale === "C" ? " Celsius" : scale === "F" ? " Fahrenheit" : ""} `);
  s = s.replace(new RegExp(`(\\d+)?([${VULGAR_CLASS}])`, "g"), (_all: string, whole: string | undefined, v: string) =>
    ` ${whole ? `${words(whole)} and ` : ""}${fraction(...VULGAR[v])} `);
  s = s.replace(/(?<![\d./,])(\d+)\/(\d+)(?![\d/]|[.,]\d)/g, (_all: string, n: string, d: string) => ` ${fraction(n, d)} `);
  s = s.replace(new RegExp(`(?<![\\d.,])(\\d[\\d,]*(?:\\.\\d+)?)(${UNIT_PATTERN})([²³])?(?![A-Za-z])`, "g"), (_all: string, n: string, u: string, p?: string) =>
    ` ${n} ${unit(u, p, n === "1")} `);
  s = s.replace(/(\d)\s*([ap])\.?m\.?(?![a-z])/gi, (_all: string, d: string, a: string) => `${d} ${a.toLowerCase()}.m. `);
  s = s.replace(/=\s*\?/g, " equals what?");
  s = s.replace(/(?<=[\d)_%])\s*\+\s*|\s*\+\s*(?=[\d($_.])/g, " plus ").replace(/\s*×\s*/g, " times ").replace(/\s*÷\s*/g, " divided by ");
  s = s.replace(/(?<=[\d)])\s*\*\s*(?=[\d(])/g, " times ").replace(/(?<=\d)\s*[xX]\s*(?=\d)/g, " times ");
  s = s.replace(/(?<=\d)\s*R\s*(?=\d)/g, " remainder ");
  s = s.replace(/\s*≤\s*/g, " less than or equal to ").replace(/\s*≥\s*/g, " greater than or equal to ")
    .replace(/\s*≠\s*/g, " is not equal to ").replace(/\s*≈\s*/g, " is about ");
  s = s.replace(/(?<=[\d)])\s*<\s*(?=[\d(])/g, " less than ").replace(/(?<=[\d)])\s*>\s*(?=[\d(])/g, " greater than ");
  s = s.replace(/\s*=\s*/g, " equals ");
  s = s.replace(/√\s*/g, " the square root of ");
  s = s.replace(/_{2,}|□/g, " blank ");
  const out = s.replace(/\s+/g, " ").replace(/\s+([.,;:!?)\]”’])/g, "$1").replace(/([(\[“‘])\s+/g, "$1").trim();
  return out || word;
}

export function spokenWords(text: string): string[] {
  try {
    const list = text.match(/\S+/g) ?? [];
    return list.map((word, i) => {
      try { return spokenWord(word, list[i - 1], list[i + 1]); } catch { return word; }
    });
  } catch {
    return text.match(/\S+/g) ?? [];
  }
}

export function spokenMath(printed: string): string {
  try {
    const text = spokenLcm(printed);
    const said = spokenWords(text);
    let n = 0;
    return text.replace(/\S+/g, (word) => said[n++] ?? word);
  } catch {
    return printed;
  }
}

export function spokenStream() {
  let held = "";
  return {
    push(chunk: string): string {
      held += chunk;
      const breaks = [...held.matchAll(/[.!?]["')\]”’]*\s+/g)].filter(b => !(held[b.index] === "?" && (b.index === 0 || /[\s=]/.test(held[b.index - 1]))));
      const last = breaks.at(-1);
      if (!last || last.index === undefined) return "";
      const cut = last.index + last[0].length;
      const ready = held.slice(0, cut);
      held = held.slice(cut);
      return spokenMath(ready);
    },
    end(): string {
      const rest = held;
      held = "";
      return spokenMath(rest);
    },
  };
}
