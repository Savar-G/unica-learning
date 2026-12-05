// The variants of a template: its example sheet, with the panel of a worked example on top, and the variant whose answer
// areas print with no box. Both keep the rectangles of the template they come from, and both are frozen with them.
import { isExampleTemplate, OPEN_TEMPLATE_SUFFIX, PAPER, PRINT_RULES, type Rect, type Side } from "../contract";
import { deepFrozen } from "./copies";
import type { ItemPlace, PageTemplate, TemplateSide } from "./templates";

const LIVE = PAPER.w - PRINT_RULES.spineZone - PRINT_RULES.outerMargin;
const liveLeft = (side: Side) => (side === "front" ? PRINT_RULES.spineZone : PRINT_RULES.outerMargin);
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/**
 * The same template with the panel of a worked example across the top of each side: the places that start below it stay
 * where they are, and the others go. So an example side holds fewer questions, in the same rectangles as its template.
 */
export function withExample<P extends ItemPlace>(base: PageTemplate<P>, id: string): PageTemplate<P> {
  // The page rules want the panel on a page exactly when its template id says so.
  if (!isExampleTemplate(id)) throw new Error(`the example sheet "${id}" must have an id that says it is one`);
  const side = (s: Side): TemplateSide<P> => {
    const { frame, places } = base.sides[s];
    const top = Math.min(...places.map((p) => p.slot.y));
    // The border is drawn on the rectangle, so the panel stands its width inside the live area.
    const edge = PRINT_RULES.example.outline;
    const example: Rect = { x: liveLeft(s) + edge, y: top, w: LIVE - 2 * edge, h: PRINT_RULES.example.h };
    const kept = places.filter((p) => p.slot.y >= top + example.h + PRINT_RULES.frame.gap);
    // A line above a question parts it from the one above; the first one left in its column has none above it any more.
    const parted = kept.map((p) => (("forms" in p || "fields" in p) && p.rule && !kept.some((o) => o !== p && near(o.slot.x, p.slot.x) && o.slot.y < p.slot.y) ? { ...p, rule: null } : p));
    return { frame, places: parted, example };
  };
  // Everything else comes from the template, so that a short side lays out its questions as the template does.
  return deepFrozen({ ...base, id, sides: { front: side("front"), back: side("back") } });
}

/** The variant of a template whose answer areas print with no box, for the answer-box test. */
export const openVariant = <P extends ItemPlace>(base: PageTemplate<P>): PageTemplate<P> => deepFrozen({ ...base, id: `${base.id}${OPEN_TEMPLATE_SUFFIX}`, open: true });
