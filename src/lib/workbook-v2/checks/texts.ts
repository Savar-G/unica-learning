import type { DrawnText, FlowToken, Ink, PageModel, Rect, Region } from "../contract";
import { notationText } from "../notation";
import { near } from "./rects";

export type TextInk = Extract<Ink, { kind: "text" }>;
export type FlowInk = Extract<Ink, { kind: "flow" }>;
export type MathInk = Extract<Ink, { kind: "math" }>;

interface Place { page: PageModel; region: Region }
export interface PlacedText extends Place { ink: TextInk; drawn: DrawnText; lineRect?: TextInk["rect"] }
export interface PlacedPiece { token: FlowToken; text: string; drawn: DrawnText }
export interface PlacedFlow extends Place { ink: FlowInk; pieces: PlacedPiece[] }
export interface PlacedMath extends Place { ink: MathInk; sourceInk?: TextInk; drawn: DrawnText; lineRect?: Rect }

const printRect = ({ rect, displayInset = 0 }: TextInk | MathInk): Rect => ({ ...rect, x: rect.x + displayInset, w: rect.w - displayInset });

export interface PlacedTexts { texts: PlacedText[]; flows: PlacedFlow[]; maths: PlacedMath[]; problems: string[] }

export function placeTexts(pages: readonly PageModel[], drawn: readonly DrawnText[]): PlacedTexts {
  const found: PlacedTexts = { texts: [], flows: [], maths: [], problems: [] };
  const onSheet = new Map<number, DrawnText[]>();
  for (const text of drawn) onSheet.set(text.sheet, [...(onSheet.get(text.sheet) ?? []), text]);
  pages.forEach((page, index) => {
    const left = onSheet.get(index + 1) ?? [];
    for (const region of page.regions) {
      for (const ink of region.ink) {
        if (ink.kind === "math" || ink.kind === "text" && ink.displayNotation) {
          const mathInk: MathInk = ink.kind === "math" ? ink : {
            kind: "math", notation: ink.displayNotation!, role: ink.displayRole ?? ink.role,
            rect: ink.rect, align: ink.displayAlign ?? ink.align,
          };
          const text = notationText(mathInk.notation);
          const at = left.findIndex((t) => t.notation !== undefined && t.flow === null && t.text === text);
          if (at < 0) found.problems.push(`the notation "${text}" of "${region.id}" was not drawn.`);
          else found.maths.push({ page, region, ink: mathInk, ...(ink.kind === "text" && { sourceInk: ink }), lineRect: printRect(ink), drawn: left.splice(at, 1)[0] });
          continue;
        }
        if (ink.kind !== "text") continue;
        const values = ink.displayLines ?? [ink.displayText ?? ink.text];
        for (const [index, value] of values.entries()) {
          const rect = printRect(ink);
          const h = rect.h / values.length;
          const lineRect = { ...rect, h, y: rect.y + index * h };
          const at = left.findIndex((t) => near(t.x, lineRect.x) && near(t.y, lineRect.y));
          if (at < 0) found.problems.push(`"${value}" of "${region.id}" was not drawn at its place.`);
          else {
            const [one] = left.splice(at, 1);
            if (one.text === value) found.texts.push({ page, region, ink, drawn: one, lineRect });
            else found.problems.push(`"${region.id}" prints "${value}" and the typesetter drew "${one.text}".`);
          }
        }
      }
    }
    for (const region of page.regions) {
      for (const ink of region.ink) {
        if (ink.kind !== "flow") continue;
        const wanted = ink.tokens.flatMap((token) => (token.displayPieces ?? token.pieces).map((text) => ({ token, text })));
        const pieces = wanted.flatMap((piece) => (left[0]?.text === piece.text ? [{ ...piece, drawn: left.splice(0, 1)[0] }] : []));
        if (pieces.length < wanted.length) found.problems.push(`the flow text of "${region.id}" was not drawn as the model says it.`);
        else found.flows.push({ page, region, ink, pieces });
      }
    }
    onSheet.set(index + 1, left);
  });
  for (const texts of onSheet.values()) for (const text of texts) found.problems.push(`"${text.text}" on page ${text.sheet} of the file is not in the model.`);
  return found;
}
