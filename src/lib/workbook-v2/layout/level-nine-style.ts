import { notationText } from "../notation";
import { printedExpression } from "./printed-expression";
import { tokenText, type BookItem, type FlowToken, type Ink, type PageModel, type Rect } from "../contract";
import { isMathRun } from "../checks/level-nine-review";
import { roleTextWidth } from "./text-width";
import { PRINTED_ROLES as ROLE, roleStyle, TYPE_ROLES } from "../type-roles";

const superscripts = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const triangle = /\b(?:30-60-90|45-45-90)\b/g;
const fraction = /((?:[a-z]\^[0-9]+|[\da-z.²³⁴⁵⁶⁷⁸⁹)]+))\s*\/\s*(sqrt\([^)]+\)|\d+|\((?:[^()]|\([^()]*\))+\))/gi;

export function levelNineMathGlyphs(text: string): string {
  return text.replace(triangle, name => name.split("-").map(angle => angle + "°").join("–"))
    .replaceAll("<=", "≤").replaceAll(">=", "≥").replaceAll("+/-", "±")
    .replace(/\+\((-\d+)\)/g, "$1")
    .replace(/(^|[\s(=<>≤≥+,;])-(?=[\d(a-z]|$)/gi, "$1−")
    .replace(/([\dx-y²³)])-(?=[\dx-y(]|sqrt)/gi, "$1−")
    .replace(/\s-\s/g, " − ")
    .replace(/\^(\d+)/g, (_match, digits: string) => [...digits].map(digit => superscripts[Number(digit)]).join(""))
    .replace(fraction, "($1)⁄($2)")
    .replace(/\((\d+)\)⁄\((\d+)\)/g, "($1⁄$2)")
    .replace(/sqrt(?=\()/g, "√");
}

const printedBody = new Set(["instruction", "question", "graph", "example", "answer", "note"]);
const mathRole = (role: keyof typeof TYPE_ROLES) => {
  if (role === ROLE.stack) return "workbook-maths-stack";
  if (role === ROLE.graphNumber) return "workbook-maths-tick";
  return TYPE_ROLES[role].size < 12 ? "workbook-maths-small" : "workbook-maths";
};

const needsNotation = /sqrt\s*\(|√\s*\(|\^|\//;
export function levelNinePrintedToken(token: FlowToken): FlowToken {
  if (token.notation) return token;
  const value = tokenText(token);
  const trailing = /[),]$/.test(value) && /^[−-]?\d+[),]$/.test(value) ? value.at(-1) : undefined;
  const notation = token.kind === "math" && !trailing ? printedExpression(value) : null;
  if (notation) return { ...token, displayNotation: notation, displayPieces: [notationText(notation)] };
  const display = levelNineMathGlyphs(value);
  return {
    ...token,
    ...(display === value ? {} : { displayPieces: [display] }),
    ...(token.kind === "math" && !trailing && { displayRole: mathRole(token.role ?? ROLE.story) }),
  };
}

export const longGeometryPrompt = (text: string) => text.startsWith("Both triangles are 45°–45°–90°.");
export function geometryPromptLines(text: string): readonly string[] {
  const split = text.indexOf(" BC is ");
  const left = text.slice(0, split);
  const rest = text.slice(split + 1);
  const next = rest.indexOf(", and ");
  return [left, rest.slice(0, next + 1), rest.slice(next + 2)];
}
export const geometryPromptRole = "workbook-geometry-prompt";
export function geometryPromptFits(lines: readonly string[], rect: Rect): boolean {
  return rect.h >= lines.length * TYPE_ROLES[geometryPromptRole].lineHeight &&
    lines.every(line => roleTextWidth(line, geometryPromptRole) <= rect.w);
}

function plainPrompt(source: string): string {
  return source
    .replace(/^Square root of (\d+)$/, "Positive root of $1")
    .replace(/^Draw ([xy]=.*)$/, "Draw the line $1.")
    .replace(/^Axis (y=.*)$/, "Find the axis of $1.")
    .replace(/^Vertex of (y=.*)$/, "Find the vertex of $1.")
    .replace(/^Up\?$/, "Upward")
    .replace(/^Value$/, "Min/max")
    .replace(/^Low x$/, "Small x")
    .replace(/^High x$/, "Large x")
    .replace(/^Equal sides of (\d+)$/, "Each side is $1.")
    .replace(/^Crossing distance: x\^2, (.+)$/, "Find the distance: y=x^2 meets y=$1.")
    .replace(/^Triangle\(sq units\) y=x\^2=(\d+),\(0,0\)$/, "Find the area from (0, 0) to the crossings of y=x^2 and y=$1.");
}

export function levelNinePrintedInk(mark: Ink): Ink {
  if (mark.kind === "flow") {
    const tokens = mark.tokens.map(levelNinePrintedToken);
    const size = TYPE_ROLES[mark.role].size;
    const mathLineEdges = tokens.some(token => /sqrt|√|\^|\//.test(tokenText(token))) ? { rise: size * 1.08, fall: size * 0.39 } : undefined;
    return { ...mark, tokens, ...(mathLineEdges && { mathLineEdges }) };
  }
  if (mark.kind !== "text") return mark;
  if (longGeometryPrompt(mark.text)) {
    const lines = geometryPromptLines(mark.text);
    if (geometryPromptFits(lines, mark.rect)) {
      return { ...mark, displayLines: lines, displayRole: geometryPromptRole, displayAlign: "left" };
    }
  }
  const source = plainPrompt(mark.text);
  const printed = needsNotation.test(source) && isMathRun(source) ? printedExpression(source) : null;
  if (printed) return { ...mark, displayNotation: printed, displayRole: mark.rect.h <= 20 && /[√^/]|sqrt/.test(source) ? "workbook-maths-small" : mathRole(mark.role) };
  const display = levelNineMathGlyphs(source);
  const compactLabel = mark.role === ROLE.fieldsLabel && roleTextWidth(display, mark.role) > mark.rect.w;
  const narrowCoordinates = /^\([−-]?\d+, *[−-]?\d+\)$/.test(display) && mark.rect.w < 40;
  const role = narrowCoordinates ? "workbook-maths-small" : compactLabel ? ROLE.exampleStep : (mark.role === ROLE.stack && /^[()0-9a-z+−-]$/i.test(mark.text)) || isMathRun(display) ? mathRole(mark.role) : mark.role === ROLE.graphNumber ? "workbook-graph-label" :
    roleStyle(mark.role).family === roleStyle(ROLE.stack).family ? ROLE.expression : mark.role;
  return { ...mark, ...(role !== mark.role && { displayRole: role }), ...(display === mark.text ? {} : { displayText: display }) };
}

export function levelNinePresentation(page: PageModel, items: readonly BookItem[]): PageModel {
  const leftStarts = new Set(items.filter(item => item.face.kind !== "column" &&
    item.shape !== "geometry.area-proof").map(item => item.id));
  const regions = page.regions.map(region => {
    if (!printedBody.has(region.role)) return region;
    const first = region.role === "question" && region.item && leftStarts.has(region.item)
      ? region.ink.find(mark => mark.kind === "text" || mark.kind === "math" || mark.kind === "flow") : undefined;
    return { ...region, ink: region.ink.map(mark => {
      const ink = levelNinePrintedInk(mark);
      if (ink.kind !== "text" && ink.kind !== "math") return ink;
      const align = mark === first ? "left" : ink.displayAlign ?? ink.align;
      const italicStart = ink.kind === "text" && ink.displayRole === "workbook-maths" && /^[a-z]/i.test(ink.text);
      const inset = region.role === "question" && align === "left" && (italicStart || mark === first && ink.rect.w >= 52);
      return { ...ink, ...(mark === first && { displayAlign: "left" as const }), ...(inset && { displayInset: 1.2 }) };
    }) };
  });
  return { ...page, regions };
}
