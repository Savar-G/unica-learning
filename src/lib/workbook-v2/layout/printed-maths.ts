import { notationToken, tokenText, wordToken, type FlowToken, type Ink, type PageModel, type Rect } from "../contract";
import { readNotation, SIGNS, type Notation, type Sign } from "../notation";
import { TYPE_ROLES, type TypeRoleName } from "../type-roles";

const NEEDS_NOTATION = /\^|(?:sqrt|√)\s*\(/i;
const SUPERSCRIPT_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";

/** The bundled text faces have raised digits and a radical sign for the legacy one-line prompts. */
const printedPrompt = (text: string): string => text
  .replace(/\^(?:\((\d+)\)|(\d+)(?![\d.^]))/g, (_match, grouped: string | undefined, digits: string) =>
    [...(grouped ?? digits)].map(digit => SUPERSCRIPT_DIGITS[Number(digit)]).join(""))
  .replace(/sqrt\s*(?=\()/gi, "√");
const LEXEME = /sqrt|√|\d+(?:\.\d+)?|[a-zA-Zαβθπ]|[()+−×÷·±=≠<>≤≥/⁄^*-]/g;
const SIGNS_BY_TEXT = new Map<string, Sign>([...SIGNS.map(sign => [sign, sign] as const), ["-", "−"], ["*", "×"]]);
const row = (items: Notation[]): Notation => items.length === 1 ? items[0] : { kind: "row", items };
const fractionPart = (node: Notation): Notation =>
  node.kind === "power" || node.kind === "row" ? { kind: "group", body: node } : node;

/** Read the powers and roots in a printed expression. The answer and question data keep their canonical spelling. */
function printedExpression(text: string): Notation | null {
  // A space can separate a whole number from a fraction. Keep that spelling in the surrounding text.
  if (/\d\s+\d/.test(text)) return null;
  const source = text.replace(/\s/g, "").replaceAll("+/-", "±");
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
          // The quotient ends at the next powered atom. For example, 1/2x is a coefficient times x.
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

/** Keep a bracketed expression together even when its canonical spelling has spaces inside the brackets. */
function printedMathTokens(text: string): FlowToken[] {
  if (!NEEDS_NOTATION.test(text)) return text.split(" ").map(wordToken);
  const tokens: FlowToken[] = [];
  let start = 0, depth = 0;
  const put = (word: string) => {
    if (!word) return;
    const trailing = /[.,:;!?]$/.exec(word)?.[0] ?? "";
    const notation = NEEDS_NOTATION.test(word) && printedExpression(trailing ? word.slice(0, -1) : word);
    if (notation) {
      tokens.push(notationToken(notation));
      if (trailing) tokens.push(wordToken(trailing));
    } else tokens.push(...word.split(/\s+/).filter(Boolean).map(wordToken));
  };
  for (let at = 0; at < text.length; at++) {
    if (text[at] === "(") depth++;
    else if (text[at] === ")") depth--;
    else if (/\s/.test(text[at]) && depth <= 0 && !(text[at + 1] === "(" && /sqrt$/i.test(text.slice(start, at)))) {
      put(text.slice(start, at));
      start = at + 1;
    }
  }
  put(text.slice(start));
  return tokens;
}

function printedMathLine(rect: Rect, text: string, role: TypeRoleName, align: "left" | "center" | "right"): Ink {
  if (NEEDS_NOTATION.test(text)) {
    // A formula on its own has a display box. Mixed prose uses the inline notation that story questions use.
    const formula = !/[a-zA-Z]{3}/.test(text.replaceAll("sqrt", "")) && printedExpression(text);
    if (formula) {
      const h = Math.max(rect.h, TYPE_ROLES[role].lineHeight);
      return { kind: "math", rect: { ...rect, y: rect.y - (h - rect.h) / 2, h }, role, notation: formula, align };
    }
    const tokens = printedMathTokens(text);
    if (tokens.some(token => token.notation)) return { kind: "flow", rect, role, tokens, middle: true };
  }
  return { kind: "text", rect, role, text, align };
}

/** Convert the text that will be drawn while keeping the page's logical question and marking regions intact. */
export function printedMathPages(pages: readonly PageModel[]): PageModel[] {
  return pages.map(page => {
    const regions = page.regions.map(region => {
      if (region.role !== "question" && region.role !== "example") return region;
      const ink = region.ink.map(mark => {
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
        return mark;
      });
      return ink.some((mark, i) => mark !== region.ink[i]) ? { ...region, ink } : region;
    });
    return regions.some((region, i) => region !== page.regions[i]) ? { ...page, regions } : page;
  });
}
