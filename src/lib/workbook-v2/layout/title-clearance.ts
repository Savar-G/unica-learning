import { PRINT_RULES, type PageModel, type Rect, type Region } from "../contract";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { ROWS_BOTTOM } from "./beside-frame";
import { onBaseline } from "./page-frame";

export function titleBodyOffset(heading: Region | undefined): number {
  const lines = heading?.ink.filter(ink => ink.kind === "text" && ink.role === PRINTED_ROLES.heading) ?? [];
  const last = lines.at(-1);
  if (!last || lines.length < 2) return 0;
  const { baseline, text } = PRINT_RULES.frame.heading;
  const single = onBaseline(0, baseline, 0, text, TYPE_ROLES[PRINTED_ROLES.heading].size);
  return last.rect.y + last.rect.h / 2 - single.y - single.h / 2;
}

const FIXED_REGIONS = new Set(["heading", "capture", "qr", "footer", "scan-mark"]);

export function moveTitleBody(page: PageModel, offset: number): PageModel {
  if (!page.preserveTitleGap || offset === 0) return page;
  const slots = page.regions.filter(region => region.role === "slot");
  const rowTops = [...new Set(slots.map(({ rect }) => rect.y))].sort((a, b) => a - b);
  const fullHeight = slots.some(({ rect }) => rect.y + rect.h >= ROWS_BOTTOM - 1);
  const byItem = new Map(slots.map(slot => [slot.item, slot.rect]));
  const storyGrid = fullHeight && page.regions.some(region => region.ink.some(ink => ink.kind === "flow"));
  const trim = fullHeight && !storyGrid ? offset / rowTops.length : 0;
  const overflow = Math.max(...slots.map(({ rect }) => rect.y + rect.h)) + offset - ROWS_BOTTOM;
  const step = storyGrid ? offset / Math.max(1, rowTops.length - 1)
    : !fullHeight && overflow > 0 && rowTops.length > 1 ? overflow / (rowTops.length - 1) : trim;
  return { ...page, regions: page.regions.map(region => {
    if (FIXED_REGIONS.has(region.role)) return region;
    const slot = byItem.get(region.item);
    const dy = slot ? offset - rowTops.indexOf(slot.y) * step : offset;
    const move = (rect: Rect): Rect => ({ ...rect, y: rect.y + dy });
    const rect = move(region.rect);
    if (slot && ["slot", "work", "question"].includes(region.role) &&
        Math.abs(region.rect.y + region.rect.h - slot.y - slot.h) < 0.01) rect.h -= trim;
    return { ...region, rect, ink: region.ink.map(ink => ({ ...ink, rect: move(ink.rect) })) };
  }) };
}
