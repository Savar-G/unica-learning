import { notationToken, tokenText, wordToken, type FlowToken, type Ink, type PageModel, type Rect } from "../contract";
import { readNotation, SIGNS, type Notation, type Sign } from "../notation";
import { WORKSHEET_MATH_GAP, worksheetEquationPieces, worksheetMathWidth } from "./worksheet-math-ink";
import { PRINTED_ROLES, TYPE_ROLES, type TypeRoleName } from "../type-roles";

const NEEDS_NOTATION = /\^|(?:sqrt|√)\s*\(/i;
const FRACTION_COEFFICIENT = /(?<![\w/])([−-]?\d+[/⁄]\d+)\s*(?=[a-z]\b|[a-z]\^)/gi;
const parenthesizeCoefficients = (text: string) => text.replace(FRACTION_COEFFICIENT, "($1)");
const SUPERSCRIPT_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";

const printedPrompt = (text: string): string => text
  .replace(/\^(?:\((\d+)\)|(\d+)(?![\d.^]))/g, (_match, grouped: string | undefined, digits: string) =>
    [...(grouped ?? digits)].map(digit => SUPERSCRIPT_DIGITS[Number(digit)]).join(""))
  .replace(/sqrt\s*(?=\()/gi, "√");
const LEXEME = /sqrt|√|\d+~\d+\/\d+|\d+(?:\.\d+)?|[a-zA-Zαβθπ]|[()+−×÷·±=≠<>≤≥/⁄^*-]/g;
const SIGNS_BY_TEXT = new Map<string, Sign>([...SIGNS.filter(sign => sign !== "(" && sign !== ")").map(sign => [sign, sign] as const), ["-", "−"], ["*", "×"]]);
const row = (items: Notation[]): Notation => items.length === 1 ? items[0] : { kind: "row", items };
const fractionPart = (node: Notation): Notation =>
  node.kind === "power" || node.kind === "row" ? { kind: "group", body: node } : node;

function printedExpression(text: string, mixedNumbers = false): Notation | null {
  const input = mixedNumbers ? text.replace(/(\d+) (\d+[/⁄]\d+)/g, "$1~$2").replaceAll("⁄", "/") : text;
  if (/\d\s+\d/.test(input)) return null;
  const source = input.replace(/\s/g, "").replaceAll("+/-", "±");
  const tokens = source.match(LEXEME);
  if (!tokens || source.length > 240 || tokens.join("") !== source) return null;
  let at = 0;
  const bracket = (): Notation => {
    at++;
    const inside = expression();
    if (tokens[at++] !== ")") throw new Error("Unclosed bracket");
    return inside;
  };
  const atom = (): Notation => {
    const next = tokens[at];
    if (next === "(") return { kind: "group", body: bracket() };
    at++;
    if ((next === "sqrt" || next === "√") && tokens[at] === "(") return { kind: "root", radicand: bracket(), index: null };
    const mixed = /^(\d+)~(\d+)\/(\d+)$/.exec(next ?? "");
    if (mixed) {
      const [whole, num, den] = mixed.slice(1).map(text => ({ kind: "num" as const, text }));
      return { kind: "mixed", form: "inline", whole, num, den };
    }
    if (/^\d/.test(next ?? "")) return { kind: "num", text: next };
    if (/^[a-zA-Zαβθπ]$/.test(next ?? "")) return { kind: "var", name: next };
    throw new Error("Missing math term");
  };
  const power = (): Notation => {
    const base = atom();
    if (tokens[at] !== "^") return base;
    at++;
    const next = tokens[at];
    let exponent: Notation;
    if (next === "(") exponent = bracket();
    else if (next === "-" || next === "−" || next === "+") {
      at++;
      exponent = row([{ kind: "sign", sign: next === "+" ? "+" : "−" }, atom()]);
    } else exponent = atom();
    return { kind: "power", base, exponent };
  };
  const product = (): Notation => {
    const items: Notation[] = [];
    while (at < tokens.length && !SIGNS_BY_TEXT.has(tokens[at]) && ![")", "/", "⁄"].includes(tokens[at])) items.push(power());
    if (!items.length) throw new Error("Missing math term");
    return row(items);
  };
  const expression = (): Notation => {
    const items: Notation[] = [];
    while (at < tokens.length && tokens[at] !== ")") {
      const sign = SIGNS_BY_TEXT.get(tokens[at]);
      if (sign) {
        items.push({ kind: "sign", sign });
        at++;
      } else {
        let term = product();
        if (tokens[at] === "/" || tokens[at] === "⁄") {
          at++;
          term = { kind: "frac", form: "inline", num: fractionPart(term), den: fractionPart(power()) };
        }
        items.push(term);
      }
    }
    return row(items);
  };
  try {
    const notation = expression();
    if (at !== tokens.length) return null;
    const read = readNotation(notation);
    return read.ok ? read.notation : null;
  } catch {
    return null;
  }
}

function printedMathTokens(text: string): FlowToken[] {
  if (!NEEDS_NOTATION.test(text)) return text.split(" ").map(wordToken);
  const tokens: FlowToken[] = [];
  let start = 0, depth = 0;
  const put = (word: string) => {
    if (!word) return;
    const trailing = /[.,:;!?]$/.exec(word)?.[0] ?? "";
    const notation = NEEDS_NOTATION.test(word) && printedExpression(trailing ? word.slice(0, -1) : word);
    if (notation) {
      const token = notationToken(notation);
      tokens.push(trailing ? { ...token, pieces: [...token.pieces, trailing], punctuation: trailing } : token);
    } else tokens.push(...word.split(/ +/).filter(Boolean).map(word => printTokenMinus(wordToken(word))));
  };
  for (let at = 0; at < text.length; at++) {
    if (text[at] === "(") depth++;
    else if (text[at] === ")") depth--;
    else if (/[ \u00a0]/.test(text[at]) && depth <= 0 && !(text[at + 1] === "(" && /sqrt$/i.test(text.slice(start, at)))) {
      put(text.slice(start, at));
      start = at + 1;
    }
  }
  put(text.slice(start));
  return tokens;
}

function printedMathLine(rect: Rect, text: string, role: TypeRoleName, align: "left" | "center" | "right"): Ink {
  if (NEEDS_NOTATION.test(text)) {
    const formula = !/[a-zA-Z]{3}/.test(text.replaceAll("sqrt", "")) && printedExpression(text);
    if (formula) {
      const h = Math.max(rect.h, TYPE_ROLES[role].lineHeight);
      return { kind: "math", rect: { ...rect, y: rect.y - (h - rect.h) / 2, h }, role, notation: formula, align };
    }
    const tokens = printedMathTokens(text);
    if (tokens.some(token => token.notation)) {
      // External (STIX Two Math): delimiters around a raised term extend above and below the standard prose line.
      const hasTallGroup = tokens.some(token => token.notation && /\([^)]*\^/.test(tokenText(token)));
      const { size } = TYPE_ROLES[role];
      const mathLineEdges = hasTallGroup ? { rise: 1.1 * size, fall: 0.35 * size } : undefined;
      return { kind: "flow", rect, role, tokens: keepAmountWithUnit(tokens), middle: true, ...(mathLineEdges && { mathLineEdges }) };
    }
  }
  return { kind: "text", rect, role, text, align };
}

function printMinus(text: string): string {
  const mathematical = !/[a-z]{3}/i.test(text);
  const numbers = text.replace(/(^|[\s(=])-(?=[\d(]|[a-z](?:[ \t]*=|[+)]|[-−](?:\d|[a-z](?![a-z]))))/g, "$1−")
    .replace(/\s+-\s+(?=[\da-z(])/gi, gap => gap.replace("-", "−"))
    .replace(/(?<=[\d])-(?=[\da-z(])/gi, "−")
    .replace(/(?<![a-z])([a-z])-(?=[\d(]|[a-z](?:[ \t]*=|[+)]))/g, "$1−");
  return mathematical ? numbers.replace(/(?<=[a-z)])-(?=[\da-z(])|^-$|^-(?=[a-z])/gi, "−") : numbers;
}

function printTokenMinus(token: FlowToken): FlowToken {
  if (token.notation) return token;
  const text = tokenText(token);
  const printed = printMinus(text);
  return text === printed ? token : { ...token, pieces: wordToken(printed).pieces };
}

const AMOUNT = /^(?:[−+-]?\d+(?:\.\d+|[/⁄]\d+)?(?:[xy](?:\^\d+)?)?|[xy](?:[+−-]\d+)?)$/;
const MEASURE = /^(?:g|kg|cm|mm|m|km|km\/h|litres?|liters?|grams?|kilograms?|h|centimetres?|centimeters?|dollars?|hours?|minutes?)[,.?]?$/;

const SQUARED_OR_CUBIC = /^(?:square|cubic)$/;
const LENGTH_UNIT = /^(?:cm|mm|m|km|centimet(?:re|er)s?|millimet(?:re|er)s?|met(?:re|er)s?|kilomet(?:re|er)s?)[,.?]?$/;
const compoundUnit = (word: string, next: string) => SQUARED_OR_CUBIC.test(word) && LENGTH_UNIT.test(next);

export function keepPrintedUnits(text: string): string {
  const words = text.split(" ");
  return words.map((word, i) => {
    if (i === 0) return word;
    const joined = AMOUNT.test(words[i - 1]) && (MEASURE.test(word) || compoundUnit(word, words[i + 1] ?? "")) ||
      i >= 2 && AMOUNT.test(words[i - 2]) && compoundUnit(words[i - 1], word);
    return (joined ? "\u00a0" : " ") + word;
  }).join("");
}

function keepAmountWithUnit(tokens: readonly FlowToken[]): FlowToken[] {
  const kept: FlowToken[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const unit = tokens[i + 1];
    const suffix = tokens[i + 2];
    const value = tokenText(token);
    if ((!token.notation && !AMOUNT.test(value)) || !unit || unit.notation) {
      kept.push(token);
      continue;
    }
    const unitText = tokenText(unit);
    const compound = suffix && !suffix.notation && compoundUnit(unitText, tokenText(suffix));
    if (compound || MEASURE.test(unitText)) {
      const measure = compound ? `${unitText}\u00a0${tokenText(suffix)}` : unitText;
      if (token.notation) kept.push(token, { ...wordToken(measure), noBreakBefore: true });
      else kept.push(wordToken(`${value}\u00a0${measure}`));
      i += compound ? 2 : 1;
    } else {
      kept.push(token);
    }
  }
  return kept;
}

function algebraSource(text: string): string {
  return parenthesizeCoefficients(text
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, run => "^" + [...run].map(digit => SUPERSCRIPT_DIGITS.indexOf(digit)).join(""))
);
}

const MATH_WORD = /^(?:(?![a-z]{3})[0-9a-zαβθπ().+−×÷·±=≠<>≤≥/⁄^*√-])+$/i;
const MATH_FEATURE = /[()\-+−×÷·±=≠<>≤≥⁰¹²³⁴⁵⁶⁷⁸⁹/^*√]|\d[a-z]|[a-z]\d|^[a-z]$/i;
const LEXICAL_WORD = /^(?:a|an|as|at|be|by|do|go|if|in|is|it|no|of|on|or|so|to|we|cm|km|kg|mm|km\/h)$/i;

function inlineMathSpan(text: string): Notation | null {
  const body = algebraSource(text);
  const expression = printedExpression(body, true);
  if (expression) return expression;
  if (body === "(" || body === ")") return { kind: "sign", sign: body };
  const prefix = body.startsWith(")");
  const suffix = body.endsWith("(");
  if (prefix || suffix) {
    const middle = printedExpression(body.slice(prefix ? 1 : 0, suffix ? -1 : undefined).trimEnd(), true);
    if (middle) return row([
      ...(prefix ? [{ kind: "sign" as const, sign: ")" as const }] : []),
      middle,
      ...(suffix ? [{ kind: "sign" as const, sign: "(" as const }] : []),
    ]);
  }
  return null;
}

function levelEightTokens(text: string): FlowToken[] {
  const parts = text.split(/\s+/).filter(Boolean);
  const tokens: FlowToken[] = [];
  let math: string[] = [];
  const flush = () => {
    if (!math.length) return;
    const written = math.join(" ");
    const punctuation = /[.,;:?!]$/.exec(written)?.[0] ?? "";
    const body = punctuation ? written.slice(0, -1) : written;
    const notation = inlineMathSpan(body);
    if (!notation) tokens.push(...math.map(wordToken));
    else {
      const token = notationToken(notation);
      tokens.push(punctuation ? { ...token, pieces: [...token.pieces, punctuation], punctuation } : token);
    }
    math = [];
  };
  for (const part of parts) {
    const word = part.replace(/[.,;:?!]$/, "");
    const nextMath = !LEXICAL_WORD.test(word) && (MATH_WORD.test(word) ||
      MATH_WORD.test(algebraSource(word))) && (MATH_FEATURE.test(word) || /^\d+(?:\.\d+)?$/.test(word) ||
      /^\([a-z\d]+\)$/i.test(word) || /^[xyzuvwmn]{2}$/i.test(word) || /^\d+$/.test(word));
    if (nextMath) {
      const label = math.length === 0 && /^\([1-4]\)$/.test(word) &&
        (!tokens.length || tokenText(tokens.at(-1)!).endsWith(";"));
      math.push(part);
      if (label || part !== word) flush();
    } else {
      flush();
      tokens.push(wordToken(part));
    }
  }
  flush();
  return keepAmountWithUnit(tokens);
}

function houseMathInk(mark: Ink, reserveEquals: boolean): Ink {
  if (mark.kind === "flow") {
    const tokens: FlowToken[] = [];
    let raw: string[] = [];
    const flush = () => {
      tokens.push(...levelEightTokens(raw.join(" ")));
      raw = [];
    };
    for (const token of mark.tokens) {
      if (!token.notation) raw.push(printMinus(tokenText(token)));
      else {
        flush();
        tokens.push(token);
      }
    }
    flush();
    return { ...mark, tokens: keepAmountWithUnit(tokens) };
  }
  if (mark.kind !== "text" || /^\d+\.$/.test(mark.text)) return mark;
  const value = algebraSource(printMinus(mark.text));
  const notation = !/[a-z]{3}/i.test(value.replaceAll("sqrt", "")) && inlineMathSpan(value);
  const h = mark.role === PRINTED_ROLES.exampleMaths ? Math.max(mark.rect.h, TYPE_ROLES[mark.role].lineHeight) : mark.rect.h;
  const rect = { ...mark.rect, y: mark.rect.y - (h - mark.rect.h) / 2, h };
  if (notation) {
    if (reserveEquals && mark.role === PRINTED_ROLES.tokens && mark.align === "left" && mark.text === "=") {
      const w = TYPE_ROLES[mark.role].size;
      return { kind: "math", rect: { ...rect, x: rect.x + rect.w - w, w }, align: "right", role: mark.role, notation };
    }
    return { kind: "math", rect, align: mark.align, role: mark.role, notation };
  }
  const tokens = levelEightTokens(printMinus(mark.text));
  return tokens.some(token => token.notation) && mark.align === "left"
    ? { kind: "flow", rect, role: mark.role, tokens, middle: true }
    : mark;
}

export function printedMathPages(pages: readonly PageModel[]): PageModel[] {
  return pages.map(page => {
    const regions = page.regions.map(region => {
      const mathematical = region.role === "question" || region.role === "example";
      const directions = page.printSymbols && (region.role === "note" || region.role === "instruction");
      if (!mathematical && !directions) return region;
      if (page.mathStyle === "stix" && (mathematical || region.role === "note")) {
        return { ...region, ink: region.ink.map(mark => houseMathInk(mark, region.role === "question" && page.fullAdvanceClearance === true)) };
      }
      const ink = region.ink.map(source => {
        const mark = !page.printSymbols ? source
          : source.kind === "text" ? { ...source, text: printMinus(source.text) }
          : source.kind === "flow" ? { ...source, tokens: region.role === "question" && source.role === PRINTED_ROLES.story
            ? keepAmountWithUnit(source.tokens.map(printTokenMinus)) : source.tokens.map(printTokenMinus) }
          : source;
        if (page.printSymbols && mark.kind === "text" && region.role === "question" && /×\s*x\b|\bx\s*×/.test(mark.text)) {
          const notation = printedExpression(mark.text);
          if (notation) return { kind: "math" as const, role: mark.role, align: mark.align, rect: mark.rect, notation };
        }
        if (page.printSymbols && region.role === "example" && mark.kind === "text") {
          const value = parenthesizeCoefficients(mark.text);
          if (mark.role === PRINTED_ROLES.exampleMaths) {
            const notation = printedExpression(value);
            if (notation) {
              const h = Math.max(mark.rect.h, TYPE_ROLES[mark.role].lineHeight);
              const rect = { ...mark.rect, y: mark.rect.y - (h - mark.rect.h) / 2, h };
              return { kind: "math" as const, role: mark.role, align: mark.align, rect, notation };
            }
            const prefix = value.startsWith("At ") ? [wordToken("At")] : [];
            const expressions = value.replace(/^At /, "").split(/, */);
            const parts = expressions.map(part => printedExpression(part));
            if (parts.every(part => part !== null)) {
              const h = TYPE_ROLES["example-headline"].lineHeight;
              const rect = { ...mark.rect, y: mark.rect.y - (h - mark.rect.h) / 2, h };
              return { kind: "flow" as const, rect, role: "example-headline" as const, middle: true as const,
                tokens: [...prefix, ...parts.map((part, i) => {
                  const token = notationToken(part!);
                  return i < parts.length - 1 ? { ...token, pieces: [...token.pieces, ","], punctuation: "," } : token;
                })] };
            }
          }
          return NEEDS_NOTATION.test(value) ? printedMathLine(mark.rect, value, mark.role, mark.align)
            : { ...mark, text: value };
        }
        if (mark.kind === "text" && NEEDS_NOTATION.test(mark.text)) {
          const prompt = printedPrompt(mark.text);
          if (region.role === "question" && !prompt.includes("^")) return { ...mark, text: prompt };
          return printedMathLine(mark.rect, mark.text, mark.role, mark.align);
        }
        if (mark.kind === "flow") {
          const raw = (token: FlowToken) => !token.notation && NEEDS_NOTATION.test(tokenText(token));
          if (mark.tokens.some(raw)) return {
            ...mark,
            tokens: mark.tokens.flatMap(token => {
              if (!raw(token)) return [token];
              const prompt = printedPrompt(tokenText(token));
              return prompt.includes("^") ? printedMathTokens(tokenText(token))
                : [{ ...token, pieces: token.pieces.map(printedPrompt) }];
            }),
          };
        }
        return mark.kind === "text" && source.kind === "text" && source.text === mark.text ? source : mark;
      });
      const spaced = page.printSymbols && page.leftAnchored && region.role === "question" ? ink.flatMap(mark => {
        if (mark.kind !== "text" || mark.role !== PRINTED_ROLES.tokens || mark.align !== "left") return [mark];
        const pieces = worksheetEquationPieces(mark.text);
        if (pieces.length === 1) return [mark];
        let x = mark.rect.x;
        return pieces.map(text => {
          const w = worksheetMathWidth(text);
          const placed = { ...mark, text, rect: { ...mark.rect, x, w } };
          x += w + WORKSHEET_MATH_GAP;
          return placed;
        });
      }) : ink;
      return spaced.length !== region.ink.length || spaced.some((mark, i) => mark !== region.ink[i]) ? { ...region, ink: spaced } : region;
    });
    return regions.some((region, i) => region !== page.regions[i]) ? { ...page, regions } : page;
  });
}
