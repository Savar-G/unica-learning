// The type table of every workbook page (D-351), read from design/tokens.json: the one file that defines a font, weight,
// size, line height or ink of a printed text. The drawing file reads the same file, the PDF and image checks take what they
// allow from here, and the table in .design/workbooks/DESIGN.md section 2 is written from it (npm run design:type-table).
// This module only gives the file its types and refuses a file whose roles name a font, ink or role that it does not hold.
// It imports nothing else, so that the contract may name its roles. All lengths are points.
import TOKENS from "./design/tokens.json";

/** The font files of the table: the family and the weight of each. Their names are the PostScript names of the files. */
export const FONT_FILES = TOKENS.fonts;
export type FontFile = keyof typeof TOKENS.fonts;

/** The height of the ascender and the descender together, in ems: the same in every file of the table. */
export const LINE_BOX_EMS = TOKENS.lineBoxEms;

/**
 * The inks of text, and the one grey that prints each (0 is black, 255 is white). A grey prints with black only, so the PDF
 * has greys and no colour: each value is the lightness of its colour (0.2126 red, 0.7152 green, 0.0722 blue), rounded.
 */
export const TEXT_INKS = TOKENS.inks;
export type TextInk = keyof typeof TOKENS.inks;

export interface TypeRole {
  /** The name of the role in the table of DESIGN.md. */
  name: string;
  font: FontFile;
  size: number;
  /** The distance from one line to the next. */
  lineHeight: number;
  /** The space between glyphs, in points. */
  tracking: number;
  /** The approved tracking for a row of individually placed digits. */
  digitTracking?: number;
  ink: TextInk;
}

export type TypeRoleName = keyof typeof TOKENS.roles;
type Element = keyof typeof TOKENS.elements;

/** The token file in its types, or an error that names the first role or element that points at nothing in it. */
export function readTokens(tokens: typeof TOKENS): { roles: Record<TypeRoleName, TypeRole>; elements: Record<Element, TypeRoleName> } {
  const has = (record: object, key: string) => Object.hasOwn(record, key);
  for (const [name, role] of Object.entries(tokens.roles)) {
    if (!has(tokens.fonts, role.font)) throw new Error(`The role "${name}" has the font "${role.font}", which the token file does not hold.`);
    if (!has(tokens.inks, role.ink)) throw new Error(`The role "${name}" has the ink "${role.ink}", which the token file does not hold.`);
  }
  for (const [element, role] of Object.entries(tokens.elements)) {
    if (!has(tokens.roles, role)) throw new Error(`The text "${element}" has the role "${role}", which the token file does not hold.`);
  }
  return tokens as { roles: Record<TypeRoleName, TypeRole>; elements: Record<Element, TypeRoleName> };
}

const READ = readTokens(TOKENS);

/** The roles in the order of the table. A new role comes only with founder approval (docs/agents/design-review.md). */
export const TYPE_ROLES = READ.roles;

/**
 * The role of each text that the v2 renderer draws. The heading prints two texts on one baseline: the unit code
 * (`unitCode`) and the title (`heading`), as on the section 09 sheets (UNI-181). A bracket sign, the numbers of a figure and
 * the prompt of a place-value question have no frame of their own yet, so each takes the nearest role that fits its place.
 */
export const PRINTED_ROLES = READ.elements;

/** The longest token of a line that is one number, term or sign of a fact. */
export const FACT_TOKEN_CHARACTERS = 6;

/**
 * The role of a text of a line of tokens. A number, a term or a sign of a fact such as "3 + 4 =" is in the role of the
 * tokens. A token that is a whole expression or a prompt is in the role of an expression: it holds a space or a word of two
 * letters, or it is longer than a number of a fact ("Value of last digit in 1.05", "(x+5)(x-3);R(-5)=-12").
 */
export const tokenRole = (text: string): TypeRoleName =>
  (/\s/.test(text) || /[A-Za-z]{2}/.test(text) || [...text].length > FACT_TOKEN_CHARACTERS ? PRINTED_ROLES.expression : PRINTED_ROLES.tokens);

/** Geist Mono advances each digit by 600 of its 1000 font units. */
const stack = TYPE_ROLES[PRINTED_ROLES.stack];
export const STACK_DIGIT_PITCH = 0.6 * stack.size + (stack.digitTracking ?? stack.tracking);

export const isTypeRole = (name: string): name is TypeRoleName => Object.hasOwn(TYPE_ROLES, name);

/** What a text of a role is drawn in: the family, the weight, the size, the grey and the room between two lines. */
export interface RoleStyle { family: string; weight: number; size: number; grey: number; leading: number; tracking: number }

export function roleStyle(name: TypeRoleName): RoleStyle {
  const { font, size, lineHeight, ink, tracking } = TYPE_ROLES[name];
  return { ...FONT_FILES[font], size, grey: TEXT_INKS[ink], leading: lineHeight - LINE_BOX_EMS * size, tracking };
}

/** The token file as the drawing file reads it: the same text for the same tokens. */
export const tokensFile = (): string => JSON.stringify(TOKENS);
