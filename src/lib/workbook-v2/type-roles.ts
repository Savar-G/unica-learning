import TOKENS from "./design/tokens.json";

export const FONT_FILES = TOKENS.fonts;
export type FontFile = keyof typeof TOKENS.fonts;

export const LINE_BOX_EMS = TOKENS.lineBoxEms;

export const TEXT_INKS = TOKENS.inks;
export type TextInk = keyof typeof TOKENS.inks;

export interface TypeRole {
  name: string;
  font: FontFile;
  size: number;
  lineHeight: number;
  tracking: number;
  digitTracking?: number;
  ink: TextInk;
}

export type TypeRoleName = keyof typeof TOKENS.roles;
type Element = keyof typeof TOKENS.elements;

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

export const TYPE_ROLES = READ.roles;

export const PRINTED_ROLES = READ.elements;

export const FACT_TOKEN_CHARACTERS = 6;

export const tokenRole = (text: string): TypeRoleName =>
  (/\s/.test(text) || /[A-Za-z]{2}/.test(text) || [...text].length > FACT_TOKEN_CHARACTERS ? PRINTED_ROLES.expression : PRINTED_ROLES.tokens);

const stack = TYPE_ROLES[PRINTED_ROLES.stack];
export const STACK_DIGIT_PITCH = 0.6 * stack.size + (stack.digitTracking ?? stack.tracking);

export const isTypeRole = (name: string): name is TypeRoleName => Object.hasOwn(TYPE_ROLES, name);

export interface RoleStyle { family: string; weight: number; size: number; grey: number; leading: number; tracking: number }

export function roleStyle(name: TypeRoleName): RoleStyle {
  const { font, size, lineHeight, ink, tracking } = TYPE_ROLES[name];
  return { ...FONT_FILES[font], size, grey: TEXT_INKS[ink], leading: lineHeight - LINE_BOX_EMS * size, tracking };
}

export const tokensFile = (): string => JSON.stringify(TOKENS);
