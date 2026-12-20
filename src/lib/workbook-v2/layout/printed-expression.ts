import { readNotation, SIGNS, type Notation, type Sign } from "../notation";

const LEXEME = /sqrt|√|\d+(?:\.\d+)?|[a-zA-Zαβθπ]|[()+−×÷·±=≠<>≤≥/⁄^*-]/g;
const SIGNS_BY_TEXT = new Map<string, Sign>([...SIGNS.map(sign => [sign, sign] as const), ["-", "−"], ["*", "×"]]);
const fractionPart = (node: Notation): Notation => node.kind === "power" || node.kind === "row" ? { kind: "group", body: node } : node;
const row = (items: Notation[]): Notation => items.length === 1 ? items[0] : { kind: "row", items };
export function printedExpression(text: string): Notation | null {
  if (/\d\s+\d/.test(text)) return null;
  const source = text.replaceAll("−", "-").replace(/\s/g, "").replaceAll("+/-", "±").replaceAll("<=", "≤").replaceAll(">=", "≥")
    .replace(/([+−-])\(([−-])([\d.]+)\)/g, (_match, sign: string, _negative: string, number: string) =>
      (sign === "+" ? "−" : "+") + number);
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
