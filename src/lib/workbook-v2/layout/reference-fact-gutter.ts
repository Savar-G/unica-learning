import { PRINT_RULES, type BookItem, type Rect, type Side } from "../contract";
import { bookEquationRails, bookLinePlace } from "./book-equation";
import type { PageTemplate, TokenPlace } from "./template-types";

// The approved minimum between the printed outline and the next question number, in points.
export const BOOK_FACT_GUTTER = 8.5;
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

/** Keep both columns aligned and take any missing clearance from the outer margin. */
export function withReferenceFactGutter(template: PageTemplate, side: Side, onSide: readonly Pick<BookItem, "face" | "answer" | "number">[]): PageTemplate {
  if (!template.sourceLayout || !isTwoColumnBookFacts(template.id) || onSide.length < 2) return template;
  const part = template.sides[side];
  const places = part.places.filter(bookLinePlace);
  if (places.length !== part.places.length) return template;
  const [left, right] = places;
  const leftBox = left.forms[0].at(-1)?.area?.answer;
  if (!leftBox) return template;
  const anchored = places.map(place => ({ ...place, fixedMathCells: undefined, leftAnchored: true as const }));
  const rail = bookEquationRails(anchored, onSide).get(left.slot.x);
  if (rail === undefined) return template;
  const gap = right.label.x - (rail + leftBox.w + PRINT_RULES.answer.outline / 2);
  const extra = Math.ceil((BOOK_FACT_GUTTER - gap - 1e-9) * 100) / 100;
  if (extra <= 0) return template;
  const outward = side === "front" ? right.slot.x : left.slot.x;
  const dx = side === "front" ? extra : -extra;
  return { ...template, sides: { ...template.sides, [side]: {
    ...part, places: places.map(place => place.slot.x === outward ? shift(place, dx) : place),
  } } };
}
