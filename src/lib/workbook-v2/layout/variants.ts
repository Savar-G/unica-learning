// The variants of a template: its example sheet, with the box of a worked example on top, and the variant whose answer
// areas print with no box. Both keep the rectangles of the template they come from, and both are frozen with them.
import { CONTENT_WIDTH, contentLeft, isExampleTemplate, OPEN_TEMPLATE_SUFFIX, PRINT_RULES, type Rect, type Side } from "../contract";
import { deepFrozen } from "./copies";
import type { ItemPlace, PageTemplate, TemplateSide } from "./templates";

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** The box of a worked example on a side: below the instruction, across the content width, with its border inside it. */
export const DENSE_FRACTION_PANEL_HEIGHT = 47;
/** Draft: two worked examples, one under the other. The first equation stands beside the caption, so eight rows still fit below. */
export const TWO_EXAMPLE_PANEL_HEIGHT = 76;

export function exampleBox(side: Side, compact?: "fact" | "fraction" | "dense-fraction" | "two-fraction"): Rect {
  const edge = PRINT_RULES.example.outline;
  return { x: contentLeft(side) + edge / 2, y: compact ? 88 : PRINT_RULES.example.top, w: CONTENT_WIDTH - edge, h: compact === "fact" ? 57 : compact === "fraction" ? 67 : compact === "dense-fraction" ? DENSE_FRACTION_PANEL_HEIGHT : compact === "two-fraction" ? TWO_EXAMPLE_PANEL_HEIGHT : PRINT_RULES.example.h };
}

/**
 * The same template with the box of a worked example across the top of each side (Carry-final): the places that start
 * below it stay where they are, and the others go. So an example side holds fewer questions, in the same rectangles as its
 * template. A note of the side stands across the box.
 */
export function withExample<P extends ItemPlace>(base: PageTemplate<P>, id: string): PageTemplate<P> {
  // The page rules want the panel on a page exactly when its template id says so.
  if (!isExampleTemplate(id)) throw new Error(`the example sheet "${id}" must have an id that says it is one`);
  const side = (s: Side): TemplateSide<P> => {
    const { frame, places } = base.sides[s];
    const example = exampleBox(s);
    const kept = places.filter((p) => p.slot.y >= example.y + example.h + PRINT_RULES.frame.gap);
    // A line above a question parts it from the one above; the first one left in its column has none above it any more.
    const parted = kept.map((p) => (("forms" in p || "fields" in p) && p.rule && !kept.some((o) => o !== p && near(o.slot.x, p.slot.x) && o.slot.y < p.slot.y) ? { ...p, rule: null } : p));
    return { frame, places: parted, example, noteSpan: { x: example.x, w: example.w } };
  };
  // Everything else comes from the template, so that a short side lays out its questions as the template does.
  return deepFrozen({ ...base, id, sides: { front: side("front"), back: side("back") } });
}

/** The variant of a template whose answer areas print with no box, for the answer-box test. */
export const openVariant = <P extends ItemPlace>(base: PageTemplate<P>): PageTemplate<P> => deepFrozen({ ...base, id: `${base.id}${OPEN_TEMPLATE_SUFFIX}`, open: true });

/** The same place `dy` lower: every rectangle in it moves. */
export function movedDown<T>(value: T, dy: number): T {
  if (Array.isArray(value)) return value.map((v) => movedDown(v, dy)) as T;
  if (value === null || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  if (typeof record.x === "number" && typeof record.y === "number" && typeof record.w === "number" && typeof record.h === "number") return { ...record, y: record.y + dy } as T;
  return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, movedDown(v, dy)])) as T;
}
