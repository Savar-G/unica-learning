import type { DrawnText, FlowToken, Ink, PageModel, Region } from "../contract";
import { notationText } from "../notation";
import { near } from "./rects";

export type TextInk = Extract<Ink, { kind: "text" }>;
export type FlowInk = Extract<Ink, { kind: "flow" }>;
export type MathInk = Extract<Ink, { kind: "math" }>;

interface Place { page: PageModel; region: Region }
export interface PlacedText extends Place { ink: TextInk; drawn: DrawnText }
export interface PlacedPiece { token: FlowToken; text: string; drawn: DrawnText }
export interface PlacedFlow extends Place { ink: FlowInk; pieces: PlacedPiece[] }
export interface PlacedMath extends Place { ink: MathInk; drawn: DrawnText }

export interface PlacedTexts { texts: PlacedText[]; flows: PlacedFlow[]; maths: PlacedMath[]; problems: string[] }

export function placeTexts(pages: readonly PageModel[], drawn: readonly DrawnText[]): PlacedTexts {
  const found: PlacedTexts = { texts: [], flows: [], maths: [], problems: [] };
  const onSheet = new Map<number, DrawnText[]>();
  for (const text of drawn) onSheet.set(text.sheet, [...(onSheet.get(text.sheet) ?? []), text]);
  pages.forEach((page, index) => {
    const left = onSheet.get(index + 1) ?? [];
    for (const region of page.regions) {
      for (const ink of region.ink) {
        if (ink.kind === "math") {
          const text = notationText(ink.notation);
          const at = left.findIndex((t) => t.notation !== undefined && t.flow === null && t.text === text);
          if (at < 0) found.problems.push(`the notation "${text}" of "${region.id}" was not drawn.`);
          else found.maths.push({ page, region, ink, drawn: left.splice(at, 1)[0] });
          continue;
        }
        if (ink.kind !== "text") continue;
        const at = left.findIndex((t) => near(t.x, ink.rect.x) && near(t.y, ink.rect.y));
        if (at < 0) {
          found.problems.push(`"${ink.text}" of "${region.id}" was not drawn at its place.`);
          continue;
        }
        const [one] = left.splice(at, 1);
        if (one.text === ink.text) found.texts.push({ page, region, ink, drawn: one });
        else found.problems.push(`"${region.id}" prints "${ink.text}" and the typesetter drew "${one.text}".`);
      }
    }
    for (const region of page.regions) {
      for (const ink of region.ink) {
        if (ink.kind !== "flow") continue;
        const wanted = ink.tokens.flatMap((token) => token.pieces.map((text, index) => ({ token, text, first: index === 0 })));
        const pieces = wanted.flatMap(({ token, text, first }) => {
          if (first && token.noBreakBefore) {
            if (left[0]?.text !== "\u00a0") return [];
            left.shift();
          }
          return left[0]?.text === text ? [{ token, text, drawn: left.shift()! }] : [];
        });
        if (pieces.length < wanted.length) found.problems.push(`the flow text of "${region.id}" was not drawn as the model says it.`);
        else found.flows.push({ page, region, ink, pieces });
      }
    }
    onSheet.set(index + 1, left);
  });
  for (const texts of onSheet.values()) for (const text of texts) found.problems.push(`"${text.text}" on page ${text.sheet} of the file is not in the model.`);
  return found;
}
