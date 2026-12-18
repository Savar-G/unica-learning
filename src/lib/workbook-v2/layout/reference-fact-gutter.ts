import { CONTENT_WIDTH, contentLeft, isMixedBookDivision, PRINT_RULES, type BookItem, type Rect, type Side } from "../contract";
import { bookEquationRails, bookLinePlace } from "./book-equation";
import type { PageTemplate, TokenPlace } from "./template-types";
import { WORKSHEET_MATH_GAP } from "./worksheet-math-ink";

export const BOOK_FACT_GUTTER = 8.5;
export const BOOK_FACT_ROOM = 5;
export const isTwoColumnBookFacts = (id: string) => id === "book-facts-2x8" || id === "example-book-facts-2x8";

function shift(place: TokenPlace, dx: number): TokenPlace {
  const move = (rect: Rect) => ({ ...rect, x: rect.x + dx });
  return {
    ...place, slot: move(place.slot), label: move(place.label), question: move(place.question),
    forms: place.forms.map(form => form.map(cell => ({
      ...cell, text: cell.text && move(cell.text),
      area: cell.area && { answer: move(cell.area.answer), reach: move(cell.area.reach) },
    }))),
  };
}

export const hasTwoFactColumns = (id: string) => isTwoColumnBookFacts(id) || isMixedBookDivision(id);

const wider = (place: TokenPlace, by: number): TokenPlace => ({ ...place, slot: { ...place.slot, w: place.slot.w + by } });
export const roomiestFactPlace = (place: TokenPlace): TokenPlace => wider(place, BOOK_FACT_ROOM);

export function withReferenceFactGutter(template: PageTemplate, side: Side, onSide: readonly Pick<BookItem, "face" | "answer" | "number">[]): PageTemplate {
  if (!template.sourceLayout || !hasTwoFactColumns(template.id) || onSide.length < 2) return template;
  const part = template.sides[side];
  const at = part.places.flatMap((place, i) => bookLinePlace(place) ? [i] : []);
  const places = at.map(i => part.places[i] as TokenPlace);
  const asked = at.findIndex(i => !onSide[i]);
  const items = at.slice(0, asked < 0 ? at.length : asked).map(i => onSide[i]);
  const facts = isTwoColumnBookFacts(template.id);
  if (places.length < 2 || (facts && places.length !== part.places.length)) return template;
  const [left, right] = places;
  const leftBox = left.forms[0].at(-1)?.area?.answer;
  if (!leftBox) return template;
  const anchored = places.map(place => ({ ...place, ...(facts && { fixedMathCells: undefined }), leftAnchored: true as const }));
  const rails = bookEquationRails(anchored, items);
  const rail = rails.get(left.slot.x);
  if (rail === undefined) return template;
  const gap = right.label.x - (rail + leftBox.w + PRINT_RULES.answer.outline / 2);
  const extra = Math.max(0, Math.ceil((BOOK_FACT_GUTTER - gap - 1e-9) * 100) / 100);
  const room = new Map<number, number>();
  if (facts) for (let i = 0; i < items.length; i++) {
    const place = anchored[i];
    const answerRail = rails.get(place.slot.x);
    const answer = place.forms[0].at(-1)?.area?.answer;
    if (answerRail === undefined || !answer) continue;
    const reach = answerRail + answer.w + WORKSHEET_MATH_GAP;
    const needed = Math.ceil((reach - place.slot.x - place.slot.w - 1e-9) * 100) / 100;
    if (needed > (room.get(place.slot.x) ?? 0)) room.set(place.slot.x, needed);
  }
  if (extra === 0 && room.size === 0) return template;
  const rightRail = rails.get(right.slot.x) ?? rail;
  const spine = side === "back" ? Math.max(0, Math.ceil((rightRail + leftBox.w + PRINT_RULES.answer.outline / 2 - contentLeft(side) - CONTENT_WIDTH) * 100) / 100) : 0;
  const moveOf = (place: TokenPlace): number => side === "front" ? (place.slot.x === right.slot.x ? extra : 0)
    : -(place.slot.x === left.slot.x ? extra + spine : spine);
  return { ...template, sides: { ...template.sides, [side]: {
    ...part, places: part.places.map(place => bookLinePlace(place)
      ? wider(shift(place, moveOf(place)), Math.min(Math.max(extra, room.get(place.slot.x) ?? 0), BOOK_FACT_ROOM)) : place),
  } } };
}
