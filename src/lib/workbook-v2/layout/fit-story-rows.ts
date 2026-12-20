import { PRINT_RULES, type PageModel, type Rect, type Region } from "../contract";
import { EPSILON } from "../checks/rects";
import type { PlacedFlow } from "../checks/texts";
import { isRationalStoryTemplate } from "./rational-story-place";
import { BOOK_FRACTION_STORY_TEMPLATE, BOOK_STORY_TEMPLATE } from "./story-place";

export function usesMeasuredStoryFlow(page: PageModel): boolean {
  return page.leftAnchored === true && (
    page.template === BOOK_STORY_TEMPLATE || page.template === BOOK_FRACTION_STORY_TEMPLATE ||
    (page.measuredStoryLayout === true && isRationalStoryTemplate(page.template))
  );
}

function extendRow(region: Region, extra: number): Region {
  const deeper = (rect: Rect) => ({ ...rect, h: rect.h + extra });
  const lower = (rect: Rect) => ({ ...rect, y: rect.y + extra });
  if (region.role === "slot") return { ...region, rect: deeper(region.rect) };
  if (region.role === "question") {
    const ink = region.ink.map(mark => ({ ...mark, rect: mark.kind === "flow" ? deeper(mark.rect) : lower(mark.rect) }));
    return { ...region, rect: deeper(region.rect), ink };
  }
  if (region.role === "work" || region.role === "answer" || region.role === "reach") {
    return { ...region, rect: lower(region.rect), ink: region.ink.map(mark => ({ ...mark, rect: lower(mark.rect) })) };
  }
  return region;
}

export function fitStoryRows(pages: readonly PageModel[], flows: readonly PlacedFlow[]): readonly PageModel[] {
  const extensions = new Map<PageModel, Map<string, number>>();
  for (const { page, region, ink, pieces } of flows) {
    if (!region.item || !usesMeasuredStoryFlow(page)) continue;
    const descent = Math.max(...pieces.map(({ drawn }) => drawn.start.y + drawn.natural.below)) - ink.rect.y;
    // External (Quartz at 300 dpi): glyphs can paint below their measured descent.
    const used = descent + (page.measuredStoryLayout ? 0.6 : 0);
    if (used <= ink.rect.h + EPSILON || used > PRINT_RULES.story.flow.h + EPSILON) continue;
    const rows = extensions.get(page) ?? new Map<string, number>();
    rows.set(region.item, used - ink.rect.h);
    extensions.set(page, rows);
  }
  if (!extensions.size) return pages;
  return pages.map(page => {
    const rows = extensions.get(page);
    if (!rows) return page;
    return { ...page, regions: page.regions.map(region => {
      const extra = region.item && rows.get(region.item);
      return extra ? extendRow(region, extra) : region;
    }) };
  });
}
