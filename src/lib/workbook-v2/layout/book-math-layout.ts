import { CONTENT_WIDTH, PRINT_RULES, contentLeft, type Side } from "../contract";
import { ROWS_BOTTOM } from "./beside-frame";
import { mixedRewriteReview } from "./mixed-rewrite-review";
import { frame } from "./page-frame";
import { exampleBox } from "./variants";
import type { EndBlankLayout, PageTemplate, TokenPlace } from "./template-types";

/** The compact whole-number answer box measured on the reference print, including its LCM pages. */
export const BOOK_NUMBER_BOX = { w: 72, h: 40 } as const;
const AREA_CHARACTERS = Math.floor((BOOK_NUMBER_BOX.w - PRINT_RULES.answer.extra) / PRINT_RULES.answer.perCharacter);

type EndBlankPlace = (layout: EndBlankLayout, x: number, y: number) => TokenPlace;

function bookMathRows(id: string, columns: 1 | 2, columnPitch: number, endBlankPlace: EndBlankPlace, worked = false, workBesideAnswer = false): PageTemplate<TokenPlace> {
  const rows = 8, top = worked ? (columns === 2 ? 164 : 160) : 98, pitch = (ROWS_BOTTOM - top) / rows;
  const layout: EndBlankLayout = {
    columns, texts: columns === 2 ? [33, 13, 36, 13] : [104, 13],
    gap: 0, width: columns === 2 ? columnPitch - 3 : CONTENT_WIDTH,
    rows: { top, pitch, count: rows },
    area: { x: columns === 2 ? 130 : 160, ...BOOK_NUMBER_BOX }, run: "book",
  };
  const side = (side: Side) => ({ frame: frame(side), ...(worked && { example: exampleBox(side, columns === 2 ? "fact" : "fraction") }), places: Array.from({ length: rows * columns }, (_, i) =>
    ({
      ...endBlankPlace(layout, contentLeft(side) + (i % columns) * (columnPitch - 3), top + Math.floor(i / columns) * pitch),
      ...(workBesideAnswer && { workBesideAnswer: true as const }),
    })),
  });
  return {
    id, faces: ["equation"],
    holds: { "places in its line": columns === 2 ? 5 : 3, "characters in a number": columns === 2 ? 9 : 13, "characters in an answer": AREA_CHARACTERS },
    sides: { front: side("front"), back: side("back") },
  };
}

export function bookMathLayouts(columnPitch: number, endBlankPlace: EndBlankPlace): readonly PageTemplate[] {
  const lcm = bookMathRows("book-lcm-1x8", 1, columnPitch, endBlankPlace);
  return [
    bookMathRows("book-facts-2x8", 2, columnPitch, endBlankPlace),
    bookMathRows(lcm.id, 1, columnPitch, endBlankPlace, false, true),
    mixedRewriteReview(lcm),
    bookMathRows("example-book-facts-2x8", 2, columnPitch, endBlankPlace, true),
    bookMathRows("example-book-lcm-1x8", 1, columnPitch, endBlankPlace, true, true),
  ];
}
