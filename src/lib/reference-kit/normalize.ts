const SUPERSCRIPT_DIGITS: Record<string, string> = {
  "\u2070": "^0",
  "\u00B9": "^1",
  "\u00B2": "^2",
  "\u00B3": "^3",
  "\u2074": "^4",
  "\u2075": "^5",
  "\u2076": "^6",
  "\u2077": "^7",
  "\u2078": "^8",
  "\u2079": "^9",
};

const SUPERSCRIPT_RE = /[\u2070\u00B9\u00B2\u00B3\u2074-\u2079]/g;

export function normalizeProseText(text: string): string {
  // NFC, not NFKC: a compatibility form would turn a raised 3 into a plain 3 ("2 cubed" into "23").
  return text
    .replace(SUPERSCRIPT_RE, (ch) => SUPERSCRIPT_DIGITS[ch] ?? ch)
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?:;,]+$/g, "")
    .trim();
}


const SUPER_RUN = /[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g;
const SUB_RUN = /[₀-₉]+/g;
const OPEN_TERM = /[\s([{=≤≥<>≠+−‐-―\-±∓*/×÷·∗⁄∕,;:|]/u;
const startsTerm = (text: string, offset: number): boolean => offset === 0 || OPEN_TERM.test(text[offset - 1]);
const superscriptNumber = (digits: string) => Array.from(digits, digit =>
  digit === "⁺" ? "+" : digit === "⁻" ? "-" : SUPERSCRIPT_DIGITS[digit].slice(1)).join("");
const subscriptNumber = (digits: string) => Array.from(digits, digit => digit.charCodeAt(0) - 0x2080).join("");
const COMMANDS: Readonly<Record<string, string>> = {
  le: "≤", leq: "≤", leqq: "≤", ge: "≥", geq: "≥", geqq: "≥",
  ne: "≠", neq: "≠", times: "*", cdot: "*", div: "/", square: "□", Box: "□",
  log: "log", sin: "sin", cos: "cos", tan: "tan", lim: "lim", int: "∫",
  infty: "∞", alpha: "α", beta: "β", theta: "θ", pi: "π",
  left: "", right: "", displaystyle: "", quad: " ", qquad: " ",
};

/** Display and storage spellings. Leave the rest of the printed text and its spacing alone. */
export function canonicalNotationText(text: string): string {
  let previousPowerEnd = -1;
  return text
    .replace(/[^\S\r\n\u2028\u2029]*\^(?:\{\s*([+\-−]?\d+)\s*\}|([+\-−]?\d+))(?![\d.⁰¹²³⁴⁵⁶⁷⁸⁹])/gu,
      (match: string, grouped: string | undefined, bare: string | undefined, offset: number, input: string) => {
        // Keep a caret separator after a preceding caret or Unicode power.
        const followsPower = offset === previousPowerEnd || /[⁺⁻⁰¹²³⁴⁵⁶⁷⁸⁹]/u.test(input[offset - 1]);
        previousPowerEnd = offset + match.length;
        if (followsPower || startsTerm(input, offset)) return match;
        return Array.from(grouped ?? bare ?? "", char =>
          char === "+" ? "⁺" : /[-−]/.test(char) ? "⁻" : "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(char)]).join("");
      })
    .replace(/\\le(?:qq?)?(?![A-Za-z])|<=|≦/g, "≤")
    .replace(/\\ge(?:qq?)?(?![A-Za-z])|>=|≧/g, "≥");
}

function wholeGroup(text: string): boolean {
  if (!text.startsWith("(") || !text.endsWith(")")) return false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    if (text[i] === ")" && --depth === 0) return i === text.length - 1;
  }
  return false;
}

// Recognise a quotient only when both operands are unambiguous. In particular,
// a/b+c and a/(b+c) must remain different.
function quotient(text: string): string {
  let inner = text;
  while (wholeGroup(inner)) inner = inner.slice(1, -1);
  let depth = 0;
  let slash = -1;
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === "(") depth++;
    if (inner[i] === ")") depth--;
    if (inner[i] !== "/" || depth !== 0) continue;
    if (slash >= 0) return text;
    slash = i;
  }
  if (slash < 0) return text;
  const operands = [inner.slice(0, slash), inner.slice(slash + 1)];
  if (!operands.every(value => /^(?:\p{L}|[+-]?\d+(?:\.\d+)?)$/u.test(value) || wholeGroup(value))) return text;
  return `(${operands.map(value => wholeGroup(value) ? value : `(${value})`).join("/")})`;
}

function system(text: string): string {
  const cases = /^\{?\s*\\begin\{cases\}([\s\S]+)\\end\{cases\}\s*\}?$/.exec(text);
  const brace = /^\{([\s\S]+)\}?$/.exec(text);
  const contents = cases?.[1] ?? brace?.[1]?.replace(/\}$/, "") ?? text;
  const rows = contents.split(/\\\\|[;\n]/).map(row => row.trim());
  if (rows.length < 2 || !rows.every(row => /^[^{}]*[=≤≥<>≠][^{}]+$/.test(row))) return text;
  return rows.join(";");
}

export function normalizeNotationText(text: string): string {
  let out = text.trim()
    .replace(/\\(?:left|right)\./g, "")
    .replace(/\\sqrt(?![A-Za-z])/g, "√")
    .replace(/\\([A-Za-z]+)/g, (match, command: string) => Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : match)
    .replace(/\\[,;:! ]/g, " ")
    .replace(/\\([{}])/g, "$1")
    // An attached superscript is a power on its base. A root index starts a new term.
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+√/g, (match: string, offset: number, input: string) =>
      startsTerm(input, offset) ? `√[${superscriptNumber(match.slice(0, -1))}]` : match)
    .replace(/∛/g, "√[3]").replace(/∜/g, "√[4]")
    .replace(SUPER_RUN, digits => `^{${superscriptNumber(digits)}}`)
    .replace(SUB_RUN, digits => `_{${subscriptNumber(digits)}}`)
    .replace(/√\[2\]/g, "√")
    .replace(/(√(?:\[\d+\])?)\s*(?:\{([^{}]+)\}|([\p{L}]|\d+(?:\.\d+)?))/gu,
      (_match, root: string, group: string | undefined, atom: string | undefined) => `${root}(${group ?? atom})`)
    .replace(/([_^])\s*\{([+-]?\d+|[A-Za-z])\}(?![\p{L}\p{N}.])/gu, "$1$2")
    .replace(/<=|≦/g, "≤").replace(/>=|≧/g, "≥")
    .replace(/[×·∗]/g, "*")
    .replace(/[÷⁄∕]/g, "/")
    .replace(/[\u2010-\u2015\u2212]/g, "-");
  let previous = "";
  while (previous !== out) {
    previous = out;
    out = out.replace(/\\(?:d|t)?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g,
      (_match, num: string, den: string) => `((${num})/(${den}))`);
  }
  return system(out)
    .replace(/\s+/g, " ")
    .replace(/(?<![\p{L}\p{N}])\s+|\s+(?![\p{L}\p{N}])/gu, "")
    .split(/([=≤≥<>≠;])/).map(quotient).join("");
}
