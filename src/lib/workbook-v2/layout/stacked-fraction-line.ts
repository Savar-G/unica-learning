import { PRINT_RULES, type FaceToken, type Ink, type Rect } from "../contract";
import { PRINTED_ROLES as ROLE, TYPE_ROLES } from "../type-roles";
import { FRACTION_BOX, FRACTION_RULE_HEIGHT, NUMERATOR_BOX, isFractionNumber } from "./stacked-fraction-geometry";
import type { Notation } from "../notation";

export const FRACTION_GAP = 4;
export const BOOK_REWRITE_ASIDE_LABEL = "Rewrite";
const STYLE = TYPE_ROLES[ROLE.tokens];
const DIGIT = 0.6 * STYLE.size;
const TYPE_HEIGHT = 13.5;
const BAR = FRACTION_RULE_HEIGHT;

export type FractionAtom =
  | { kind: "text"; text: string }
  | { kind: "fraction"; top: string; bottom: string; whole?: string }
  | { kind: "blank"; name: string; denominator?: string };

const atom = (text: string): FractionAtom => {
  const fraction = /^(?:(\d+) )?(\d+)\/(\d+)$/.exec(text);
  return fraction
    ? { kind: "fraction", top: fraction[2], bottom: fraction[3], ...(fraction[1] && { whole: fraction[1] }) }
    : { kind: "text", text };
};

function notationAtoms(node: Notation): FractionAtom[] | null {
  if (node.kind === "row") {
    const terms = node.items.map(notationAtoms);
    return terms.every(term => term !== null) ? terms.flat() : null;
  }
  if (node.kind === "sign" || node.kind === "num") return [atom(node.kind === "sign" ? node.sign.replaceAll("−", "-") : node.text)];
  if ((node.kind === "frac" || node.kind === "mixed") && node.num.kind === "num" && node.den.kind === "num") {
    return [{ kind: "fraction", top: node.num.text, bottom: node.den.text, ...(node.kind === "mixed" && { whole: node.whole.text }) }];
  }
  return null;
}

/** Decode ordinary typed notation and the native replay tokens of a guided rewrite. */
export function fractionAtoms(tokens: readonly FaceToken[]): FractionAtom[] | null {
  const atoms: FractionAtom[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if ("notation" in token) {
      const terms = notationAtoms(token.notation);
      if (!terms) return null;
      atoms.push(...terms);
    } else if ("text" in token) {
      atoms.push(atom(token.text));
    } else {
      const next = tokens[i + 1];
      const below = next && "text" in next ? /^\/(\d+)$/.exec(next.text) : null;
      atoms.push({ kind: "blank", name: token.blank, ...(below && { denominator: below[1] }) });
      if (below) i++;
    }
  }
  return atoms;
}

export const monoWidth = (text: string) => [...text].length * DIGIT;
const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
export function monoText(text: string, x: number, baseline: number, w = monoWidth(text), align: "left" | "center" = "left"): Ink {
  const height = isFractionNumber(text) ? TYPE_HEIGHT : 18;
  return { kind: "text", text, role: ROLE.tokens, rect: rect(x, baseline - 0.355 * STYLE.size - height / 2, w, height), align };
}

function fractionWidth(top: string, bottom: string): number {
  return Math.max(monoWidth(top), monoWidth(bottom)) + FRACTION_GAP;
}

export function fractionAtomWidth(term: FractionAtom, rewritten = false): number {
  if (term.kind === "text") return monoWidth(term.text);
  if (term.kind === "blank") return term.denominator ? NUMERATOR_BOX.w : FRACTION_BOX.w;
  return (term.whole ? monoWidth(term.whole) + FRACTION_GAP : 0) +
    Math.max(fractionWidth(term.top, term.bottom), rewritten ? NUMERATOR_BOX.w : 0);
}

export function paintFractionAtom(term: Exclude<FractionAtom, { kind: "blank" }>, x: number, axis: number, rewritten = false, extraWidth = 0): Ink[] {
  if (term.kind === "text") return [monoText(term.text, x, axis + 5)];
  const whole = term.whole ? [monoText(term.whole, x, axis + 5)] : [];
  const left = x + (term.whole ? monoWidth(term.whole) + FRACTION_GAP : 0);
  const w = Math.max(fractionWidth(term.top, term.bottom), rewritten ? NUMERATOR_BOX.w : 0) + extraWidth;
  return [
    ...whole,
    monoText(term.top, left, axis - (rewritten ? 10 : 5), w, "center"),
    { kind: "fill", rect: rect(left, axis - BAR / 2, w, BAR), color: "black" },
    monoText(term.bottom, left, axis + 15, w, "center"),
  ];
}

/** The denominator is immediately below the numerator box. The lower edge of the outline is its fraction bar. */
export function fractionDenominator(text: string, box: Rect): Ink {
  return monoText(text, box.x, box.y + box.h + 15, box.w, "center");
}

export const fractionReach = { left: 4, right: 4, top: 2.5, bottom: 2 } as const;
export const resultReach = { ...fractionReach, right: PRINT_RULES.reach.right, bottom: 2.5 } as const;
