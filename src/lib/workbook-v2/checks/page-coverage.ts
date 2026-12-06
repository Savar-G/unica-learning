import { PRINT_RULES, SCAN_LAYOUTS, V2_SCAN_LAYOUT_VERSION, templateFamily, type Ink, type PageModel, type Rect } from "../contract";
import { bottom, EPSILON, right } from "./rects";

/** Count the guaranteed anchor of text. The model does not know how far its glyphs extend. */
function inkExtent(ink: Ink): Rect {
  const { rect } = ink;
  if (ink.kind === "flow") return { x: rect.x, y: rect.y, w: 0, h: 0 };
  if (ink.kind !== "text" && ink.kind !== "math") return rect;
  const x = ink.align === "left" ? rect.x : ink.align === "right" ? right(rect) : rect.x + rect.w / 2;
  return { x, y: rect.y + rect.h / 2, w: 0, h: 0 };
}

/** Questions should reach both outer quarters of the usable width and the question band of the page. */
export function pageCoverageProblems(page: PageModel): string[] {
  const slots = page.regions.filter(region => region.role === "slot");
  if (slots.length < 2) return [];
  const scan = SCAN_LAYOUTS[V2_SCAN_LAYOUT_VERSION][page.side];
  const { x, w } = scan.content;
  const top = PRINT_RULES.outerMargin + PRINT_RULES.frame.instruction.top + PRINT_RULES.frame.instruction.h;
  const bandBottom = scan.qr.y;
  const used = page.regions.flatMap(({ role, rect, ink }) => {
    if (role === "answer" || role === "work" || role === "graph") return [rect];
    return role === "question" ? ink.filter(part => part.kind !== "fill").map(inkExtent) : [];
  });
  const problems: string[] = [];
  if (!used.some(rect => rect.x <= x + w / 4 + EPSILON) || !used.some(rect => right(rect) >= x + 3 * w / 4 - EPSILON)) {
    problems.push("the questions leave a large unused side margin");
  }
  // A single pair fills the width and sits in the middle of the band.
  if (templateFamily(page.template) === "fractions" && slots.length === 2 && slots[0].rect.y === slots[1].rect.y) return problems;
  const vertical = [...used, ...page.regions.filter(region => region.role === "example").map(region => region.rect)];
  const quarter = (bandBottom - top) / 4;
  if (!vertical.some(rect => rect.y <= top + quarter + EPSILON) || !vertical.some(rect => bottom(rect) >= bandBottom - quarter - EPSILON)) {
    problems.push("the questions leave a large unused band above or below the work");
  }
  return problems;
}
