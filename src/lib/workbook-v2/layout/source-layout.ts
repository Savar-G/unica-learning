import { CONTENT_WIDTH, isBookLcm } from "../contract";
import { deepFrozen, ownCopy } from "./copies";
import { REWRITE_BOX, STACKED_REWRITE_TEMPLATE } from "./fraction-rewrite-place";
import type { ItemPlace, PageTemplate } from "./template-types";


export const sourcePlace = <P extends ItemPlace>(place: P): P =>
  "run" in place || "rewrite" in place || "guidedFraction" in place ? { ...place, sourceLayout: true as const } : place;

export function sourceTemplate(template: PageTemplate): PageTemplate {
  if (template.sourceLayout) return template;
  const marked = (base: ItemPlace): ItemPlace => {
    const place = sourcePlace(base);
    if (isBookLcm(template.id) && "run" in place) return { ...place, workBesideAnswer: true };
    if (template.id === STACKED_REWRITE_TEMPLATE && "rewrite" in place) return { ...place, secondTermOffset: 3 * CONTENT_WIDTH / 4 - REWRITE_BOX.w };
    return place;
  };
  const { front, back } = template.sides;
  return { ...template, sourceLayout: true, sides: {
    front: { ...front, places: front.places.map(marked) }, back: { ...back, places: back.places.map(marked) },
  } };
}

const made = new WeakMap<ReadonlyMap<string, PageTemplate>, ReadonlyMap<string, PageTemplate>>();
export function sourceLibrary(templates: ReadonlyMap<string, PageTemplate>): ReadonlyMap<string, PageTemplate> {
  const known = made.get(templates);
  if (known) return known;
  const library = new Map([...templates].map(([id, template]) => [id, deepFrozen(ownCopy(sourceTemplate(template)))]));
  made.set(templates, library);
  return library;
}
