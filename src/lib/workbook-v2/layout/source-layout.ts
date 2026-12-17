import { CONTENT_WIDTH, isBookLcm } from "../contract";
import { deepFrozen, ownCopy } from "./copies";
import { REWRITE_BOX, STACKED_REWRITE_TEMPLATE } from "./fraction-rewrite-place";
import type { ItemPlace, PageTemplate } from "./template-types";

// The positions that came with the source content rules. Only a template of a book on those rules is marked. A template
// with no mark is the one in the library, and its pages print where they printed before the rules.

/** A place of a marked template: the equation, rewrite and guided rows have new positions. The other rows have none. */
export const sourcePlace = <P extends ItemPlace>(place: P): P =>
  "run" in place || "rewrite" in place || "guidedFraction" in place ? { ...place, sourceLayout: true as const } : place;

export function sourceTemplate(template: PageTemplate): PageTemplate {
  if (template.sourceLayout) return template;
  const marked = (base: ItemPlace): ItemPlace => {
    const place = sourcePlace(base);
    // Listing multiples uses the writing room beside the finished answer.
    if (isBookLcm(template.id) && "run" in place) return { ...place, workBesideAnswer: true };
    // Keep each equation compact and give the second one its own column.
    if (template.id === STACKED_REWRITE_TEMPLATE && "rewrite" in place) return { ...place, secondTermOffset: 3 * CONTENT_WIDTH / 4 - REWRITE_BOX.w };
    return place;
  };
  const { front, back } = template.sides;
  return { ...template, sourceLayout: true, sides: {
    front: { ...front, places: front.places.map(marked) }, back: { ...back, places: back.places.map(marked) },
  } };
}

const made = new WeakMap<ReadonlyMap<string, PageTemplate>, ReadonlyMap<string, PageTemplate>>();
/** The same library with each template marked. */
export function sourceLibrary(templates: ReadonlyMap<string, PageTemplate>): ReadonlyMap<string, PageTemplate> {
  const known = made.get(templates);
  if (known) return known;
  const library = new Map([...templates].map(([id, template]) => [id, deepFrozen(ownCopy(sourceTemplate(template)))]));
  made.set(templates, library);
  return library;
}
