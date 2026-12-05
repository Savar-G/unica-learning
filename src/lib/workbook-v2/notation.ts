// Math notation as typed data. A bank file and a snapshot hold notation as these nodes, never as markup: no string is
// ever read as math by the typesetter. Typst draws each node with a fixed function, and the fit checks measure the result.

/** A number as printed: digits, with one decimal point. A placeholder in brackets stands for one until a question is filled. */
export interface NumberNode { kind: "num"; text: string }
/** A letter that names a value, drawn in italics. */
export interface VariableNode { kind: "var"; name: string }
/** A sign between two terms: an operation or a comparison. */
export interface SignNode { kind: "sign"; sign: Sign }
/** Terms one after the other on the line. */
export interface RowNode { kind: "row"; items: Notation[] }
/** A term in round brackets. */
export interface GroupNode { kind: "group"; body: Notation }
/** "stacked" puts the numerator over a bar; "inline" prints them on the line with a slash. */
export interface FractionNode { kind: "frac"; form: "stacked" | "inline"; num: Notation; den: Notation }
/** A whole number and a stacked fraction beside it. */
export interface MixedNode { kind: "mixed"; whole: NumberNode; num: NumberNode; den: NumberNode }
export interface PowerNode { kind: "power"; base: Notation; exponent: Notation }
/** A square root, or with `index` a root of that degree. */
export interface RootNode { kind: "root"; radicand: Notation; index: Notation | null }
export interface AbsoluteNode { kind: "abs"; body: Notation }
/** A function and its arguments: f(x), g(2, y), sin(x). */
export interface ApplyNode { kind: "apply"; name: string; args: Notation[] }
/** The limit of `body` as `variable` goes to `to`. */
export interface LimitNode { kind: "limit"; variable: VariableNode; to: Notation; body: Notation }
/** The integral of `body` in `variable`, with its bounds or none. */
export interface IntegralNode { kind: "integral"; lower: Notation | null; upper: Notation | null; body: Notation; variable: VariableNode }

export type Notation =
  | NumberNode | VariableNode | SignNode | RowNode | GroupNode | FractionNode | MixedNode
  | PowerNode | RootNode | AbsoluteNode | ApplyNode | LimitNode | IntegralNode;

export const SIGNS = ["+", "−", "×", "÷", "·", "±", "=", "≠", "<", ">", "≤", "≥"] as const;
export type Sign = (typeof SIGNS)[number];
/** Functions that print upright by their name. A single letter is a function that prints in italics. */
export const NAMED_FUNCTIONS = ["sin", "cos", "tan", "log", "ln", "exp"] as const;
/** The letters a variable may be. */
const LETTERS = /^(?:[a-zA-Z]|[αβθπ])$/;
const NUMBER = /^(?:\d+(?:\.\d+)?|\[[a-z][a-z0-9-]*\])$/;
/** Limits that keep a node small enough to draw and check: how deep it nests, and how many nodes it has. */
export const NOTATION_LIMITS = { depth: 8, nodes: 64, args: 4 } as const;

/**
 * Parts that print as one unit with no brackets around them, so they can be the base of a power or a part of a fraction on
 * the line: anything else must be a group. A fraction or a mixed number is not one: 1/2/3 and 2/3² cannot be read.
 */
const ATOMIC = new Set<Notation["kind"]>(["num", "var", "group", "abs", "apply", "root"]);

type Read = { ok: true; notation: Notation } | { ok: false; problem: string };

/**
 * Reads notation from a bank file or a snapshot. Every node is an object with a known kind and only its own fields; a
 * string is refused, so markup such as LaTeX from a reference record can never reach the page.
 */
export function readNotation(raw: unknown): Read {
  let count = 0;
  const fail = (at: string, problem: string): never => { throw new NotationError(`${at}: ${problem}`); };
  const node = (value: unknown, at: string, depth: number): Notation => {
    if (depth > NOTATION_LIMITS.depth) fail(at, `the notation nests deeper than ${NOTATION_LIMITS.depth}`);
    if (++count > NOTATION_LIMITS.nodes) fail(at, `the notation has more than ${NOTATION_LIMITS.nodes} nodes`);
    if (typeof value === "string") fail(at, "notation must be typed nodes, not a string of markup");
    if (typeof value !== "object" || value === null || Array.isArray(value)) fail(at, "a node must be an object");
    const record = value as Record<string, unknown>;
    const fields = (...names: string[]) => {
      const extra = Object.keys(record).filter((k) => k !== "kind" && !names.includes(k));
      if (extra.length > 0) fail(at, `the node "${String(record.kind)}" has no field ${extra.map((e) => `"${e}"`).join(", ")}`);
    };
    const child = (name: string) => node(record[name], `${at}.${name}`, depth + 1);
    const optional = (name: string) => (record[name] === null ? null : child(name));
    const text = (name: string, pattern: RegExp, what: string): string => {
      const v = record[name];
      return typeof v === "string" && pattern.test(v) ? v : fail(at, `"${name}" must be ${what}, not ${JSON.stringify(v)}`);
    };
    const atomic = (name: string): Notation => {
      const part = child(name);
      return ATOMIC.has(part.kind) ? part : fail(`${at}.${name}`, `a "${part.kind}" must be in a group here, so that it prints with brackets`);
    };
    const number = (name: string): NumberNode => {
      const part = child(name);
      return part.kind === "num" ? part : fail(`${at}.${name}`, "must be a number");
    };
    const variable = (name: string): VariableNode => {
      const part = child(name);
      return part.kind === "var" ? part : fail(`${at}.${name}`, "must be a variable");
    };
    switch (record.kind) {
      case "num": fields("text"); return { kind: "num", text: text("text", NUMBER, "digits with at most one decimal point, or a placeholder") };
      case "var": fields("name"); return { kind: "var", name: text("name", LETTERS, "one letter") };
      case "sign": {
        fields("sign");
        const sign = record.sign;
        return SIGNS.includes(sign as Sign) ? { kind: "sign", sign: sign as Sign } : fail(at, `"sign" must be one of ${SIGNS.join(" ")}`);
      }
      case "row": {
        fields("items");
        const items = record.items;
        if (!Array.isArray(items) || items.length < 2) return fail(at, "a row has two items or more");
        return { kind: "row", items: items.map((item, i) => node(item, `${at}.items[${i}]`, depth + 1)) };
      }
      case "group": fields("body"); return { kind: "group", body: child("body") };
      case "frac": {
        fields("form", "num", "den");
        const form = record.form === "stacked" || record.form === "inline" ? record.form : fail(at, '"form" must be "stacked" or "inline"');
        return form === "inline" ? { kind: "frac", form, num: atomic("num"), den: atomic("den") } : { kind: "frac", form, num: child("num"), den: child("den") };
      }
      case "mixed": fields("whole", "num", "den"); return { kind: "mixed", whole: number("whole"), num: number("num"), den: number("den") };
      case "power": fields("base", "exponent"); return { kind: "power", base: atomic("base"), exponent: child("exponent") };
      case "root": fields("radicand", "index"); return { kind: "root", radicand: child("radicand"), index: optional("index") };
      case "abs": fields("body"); return { kind: "abs", body: child("body") };
      case "apply": {
        fields("name", "args");
        const name = record.name;
        const args = record.args;
        if (typeof name !== "string" || !(LETTERS.test(name) || (NAMED_FUNCTIONS as readonly string[]).includes(name))) return fail(at, `"name" must be one letter or one of ${NAMED_FUNCTIONS.join(", ")}`);
        if (!Array.isArray(args) || args.length < 1 || args.length > NOTATION_LIMITS.args) return fail(at, `a function has 1 to ${NOTATION_LIMITS.args} arguments`);
        return { kind: "apply", name, args: args.map((arg, i) => node(arg, `${at}.args[${i}]`, depth + 1)) };
      }
      case "limit": fields("variable", "to", "body"); return { kind: "limit", variable: variable("variable"), to: child("to"), body: child("body") };
      case "integral": {
        fields("lower", "upper", "body", "variable");
        const [lower, upper] = [optional("lower"), optional("upper")];
        if ((lower === null) !== (upper === null)) fail(at, "an integral has both bounds or neither");
        return { kind: "integral", lower, upper, body: child("body"), variable: variable("variable") };
      }
      default: return fail(at, `"${String(record.kind)}" is not a kind of notation`);
    }
  };
  try {
    return { ok: true, notation: node(raw, "notation", 0) };
  } catch (error) {
    if (error instanceof NotationError) return { ok: false, problem: error.message };
    throw error;
  }
}

class NotationError extends Error {}

/** The same notation with each number's placeholders filled. `fill` gives the text of one placeholder, or null when it has none. */
export function fillNotation(notation: Notation, fill: (text: string) => string | null): Notation | string {
  const go = (n: Notation): Notation => {
    switch (n.kind) {
      case "num": {
        const text = fill(n.text);
        if (text === null || !/^\d+(?:\.\d+)?$/.test(text)) throw new NotationError(`the number "${n.text}" has no digits after filling`);
        return { kind: "num", text };
      }
      case "var": case "sign": return n;
      case "row": return { ...n, items: n.items.map(go) };
      case "group": case "abs": return { ...n, body: go(n.body) };
      case "frac": return { ...n, num: go(n.num), den: go(n.den) };
      case "mixed": return { ...n, whole: go(n.whole) as NumberNode, num: go(n.num) as NumberNode, den: go(n.den) as NumberNode };
      case "power": return { ...n, base: go(n.base), exponent: go(n.exponent) };
      case "root": return { ...n, radicand: go(n.radicand), index: n.index && go(n.index) };
      case "apply": return { ...n, args: n.args.map(go) };
      case "limit": return { ...n, to: go(n.to), body: go(n.body) };
      case "integral": return { ...n, lower: n.lower && go(n.lower), upper: n.upper && go(n.upper), body: go(n.body) };
    }
  };
  try {
    return go(notation);
  } catch (error) {
    if (error instanceof NotationError) return error.message;
    throw error;
  }
}

/**
 * The notation as one line of plain text, for the record of a page, for messages and for the scan side: 3/4, 1 2/3,
 * x^2, √(x), |x|, f(x), lim(x→0) …, ∫[0,1] x dx. Two notations that draw differently never have the same text.
 */
export function notationText(n: Notation): string {
  const part = (p: Notation) => (ATOMIC.has(p.kind) ? notationText(p) : `(${notationText(p)})`);
  switch (n.kind) {
    case "num": return n.text;
    case "var": return n.name;
    case "sign": return n.sign;
    case "row": return n.items.map(notationText).join(" ");
    case "group": return `(${notationText(n.body)})`;
    case "frac": return n.form === "inline" ? `${notationText(n.num)}/${notationText(n.den)}` : `${part(n.num)}⁄${part(n.den)}`;
    case "mixed": return `${n.whole.text} ${n.num.text}⁄${n.den.text}`;
    case "power": return `${part(n.base)}^${part(n.exponent)}`;
    case "root": return n.index ? `root(${notationText(n.index)}, ${notationText(n.radicand)})` : `√(${notationText(n.radicand)})`;
    case "abs": return `|${notationText(n.body)}|`;
    case "apply": return `${n.name}(${n.args.map(notationText).join(", ")})`;
    case "limit": return `lim(${n.variable.name}→${notationText(n.to)}) ${notationText(n.body)}`;
    case "integral": return `∫${n.lower && n.upper ? `[${notationText(n.lower)},${notationText(n.upper)}]` : ""} ${notationText(n.body)} d${n.variable.name}`;
  }
}

/** The text of each number of the notation: the only place where it holds digits or placeholders. */
export function notationNumbers(n: Notation): string[] {
  const all = (...parts: (Notation | null)[]) => parts.flatMap((p) => (p ? notationNumbers(p) : []));
  switch (n.kind) {
    case "num": return [n.text];
    case "var": case "sign": return [];
    case "row": return all(...n.items);
    case "group": case "abs": return all(n.body);
    case "frac": return all(n.num, n.den);
    case "mixed": return all(n.whole, n.num, n.den);
    case "power": return all(n.base, n.exponent);
    case "root": return all(n.index, n.radicand);
    case "apply": return all(...n.args);
    case "limit": return all(n.to, n.body);
    case "integral": return all(n.lower, n.upper, n.body);
  }
}
