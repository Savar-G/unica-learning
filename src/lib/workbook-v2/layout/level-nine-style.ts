import { notationText } from "../notation";
import { printedExpression } from "./printed-expression";
import { tokenText, type BookItem, type FlowToken, type Ink, type PageModel } from "../contract";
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
const mathRole = (role: keyof typeof TYPE_ROLES) =>
  TYPE_ROLES[role].size < 12 ? "workbook-maths-small" : "workbook-maths";

const needsNotation = /sqrt\s*\(|√\s*\(|\^|\//;
export function levelNinePrintedToken(token: FlowToken): FlowToken {
  if (token.notation) return token;
  const value = tokenText(token);
  const notation = token.kind === "math" && needsNotation.test(value) ? printedExpression(value) : null;
  if (notation) return { ...token, displayNotation: notation, displayPieces: [notationText(notation)] };
  const display = levelNineMathGlyphs(value);
  return {
    ...token,
    ...(display === value ? {} : { displayPieces: [display] }),
    ...(token.kind === "math" && { displayRole: mathRole(token.role ?? ROLE.story) }),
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

function plainPrompt(source: string): string {
  return source
    .replace(/^Square root of (\d+)$/, "Find the positive root of $1.")
    .replace(/^Axis (y=.*)$/, "Find the axis of $1.")
    .replace(/^Vertex of (y=.*)$/, "Find the vertex of $1.")
    .replace(/^Up\?$/, "Opens upward?")
    .replace(/^Value$/, "Extreme value")
    .replace(/^Low x$/, "Smaller x, exact")
    .replace(/^High x$/, "Greater x, exact")
    .replace(/^Equal sides of (\d+)$/, "Each side is $1.")
    .replace(/^Crossing distance: x\^2, (.+)$/, "Find the distance: y=x^2 meets y=$1.")
    .replace(/^Triangle\(sq units\) y=x\^2=(\d+),\(0,0\)$/, "Find the area from (0, 0) to the crossings of y=x^2 and y=$1.");
}

export function levelNinePrintedInk(mark: Ink): Ink {
  if (mark.kind === "flow") return { ...mark, tokens: mark.tokens.map(levelNinePrintedToken) };
  if (mark.kind !== "text") return mark;
  if (longGeometryPrompt(mark.text)) {
    const lines = geometryPromptLines(mark.text);
    if (lines.every(line => roleTextWidth(line, geometryPromptRole) <= mark.rect.w)) {
      return { ...mark, displayLines: lines, displayRole: geometryPromptRole, displayAlign: "left" };
    }
  }
  const source = plainPrompt(mark.text);
  const printed = needsNotation.test(source) ? printedExpression(source) : null;
  if (printed) return { ...mark, displayNotation: printed, displayRole: mathRole(mark.role) };
  const display = levelNineMathGlyphs(source);
  const role = isMathRun(display) ? mathRole(mark.role) :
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
    return { ...region, ink: region.ink.map(mark => levelNinePrintedInk(
      mark === first && (mark.kind === "text" || mark.kind === "math") ? { ...mark, displayAlign: "left" } : mark,
    )) };
  });
  return { ...page, regions };
}
