import { CONTENT_WIDTH, contentLeft, PRINT_RULES, SCAN_LAYOUT_VERSION, SCAN_LAYOUTS, templateFamily, type Ink, type PageModel, type Rect } from "../contract";
import { isBookFractionTemplate } from "../layout/guided-fraction";
import { bottom, EPSILON, right } from "./rects";

/** Count the guaranteed anchor of text. The model does not know how far its glyphs extend. */
function inkExtent(ink: Ink): Rect {
  const { rect } = ink;
  if (ink.kind === "flow") return { x: rect.x, y: rect.y, w: 0, h: 0 };
  if (ink.kind !== "text" && ink.kind !== "math") return rect;
  const x = ink.align === "left" ? rect.x : ink.align === "right" ? right(rect) : rect.x + rect.w / 2;
  return { x, y: rect.y + rect.h / 2, w: 0, h: 0 };
}

/** Questions should reach the outer quarters. Compact fraction rows end at their natural shared answer column. */
export function pageCoverageProblems(page: PageModel): string[] {
  if (page.regions.filter(region => region.role === "slot").length < 2) return [];
  const [x, w] = [contentLeft(page.side), CONTENT_WIDTH];
  const top = PRINT_RULES.frame.instruction.top + PRINT_RULES.frame.instruction.h;
  const bandBottom = SCAN_LAYOUTS[SCAN_LAYOUT_VERSION][page.side].qr.y;
  const used = page.regions.flatMap(({ role, rect, ink }) => {
    if (role === "answer" || role === "work" || role === "graph") return [rect];
    return role === "question" ? ink.filter(part => part.kind !== "fill").map(inkExtent) : [];
  });
  const problems: string[] = [];
  const reachesLeft = used.some(rect => rect.x <= x + w / 4 + EPSILON);
  const reachesRight = isBookFractionTemplate(page.template) || used.some(rect => right(rect) >= x + 3 * w / 4 - EPSILON);
  if (!reachesLeft || !reachesRight) {
    problems.push("the questions leave a large unused side margin");
  }
  const vertical = [...used, ...page.regions.filter(region => region.role === "example").map(region => region.rect)];
  const quarter = (bandBottom - top) / 4;
  if (!vertical.some(rect => rect.y <= top + quarter + EPSILON) || !vertical.some(rect => bottom(rect) >= bandBottom - quarter - EPSILON)) {
    problems.push("the questions leave a large unused band above or below the work");
  }
  return problems;
}

/**
 * Short facts with at least two questions can reach both outer quarters of the printable width. This holds for every
 * template of the fact grid: with or without answer boxes, and on an example sheet. A question uses what it prints and
 * its answer areas, which print nothing on a page with no answer boxes.
 */
export function checkFactWidth(page: PageModel, live: Rect, count: number, tell: (message: string) => void): void {
  if (templateFamily(page.template) !== "facts" || count < 2) return;
  const used = page.regions.filter((r) => r.item !== null).flatMap((r) => [...r.ink.map((ink) => ink.rect), ...(r.role === "answer" ? [r.rect] : [])]);
  const quarter = live.w / 4;
  if (!used.some((r) => r.x < live.x + quarter) || !used.some((r) => right(r) > right(live) - quarter)) {
    tell("the facts leave a large unused side margin");
  }
}
