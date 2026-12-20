import type { PageModel, Region } from "../contract";
import { LEVEL_SIX_EQUALS_CLEARANCE, WORKSHEET_MATH_GAP, worksheetAnswerGap } from "../layout/worksheet-math-ink";
import { bottom, EPSILON } from "./rects";
import type { PlacedTexts } from "./texts";

export function answerGapProblems({ texts }: PlacedTexts): { page: PageModel; region: Region; gap: number }[] {
  const answersByPage = new Map<PageModel, Map<string, Region[]>>();
  return texts.flatMap(({ page, region, ink, drawn }) => {
    if (region.role !== "question" || !region.item || !drawn.text.endsWith("=")) return [];
    let byItem = answersByPage.get(page);
    if (!byItem) {
      byItem = new Map();
      for (const box of page.regions) {
        if (box.role !== "answer" || !box.item || box.ink[0]?.kind !== "outline") continue;
        const answers = byItem.get(box.item);
        if (answers) answers.push(box);
        else byItem.set(box.item, [box]);
      }
      answersByPage.set(page, byItem);
    }
    const axis = ink.rect.y + ink.rect.h / 2;
    const boxes = byItem.get(region.item) ?? [];
    const next = region.ink[region.ink.indexOf(ink) + 1];
    const finalBox = page.preserveTitleGap && boxes.length === 1 && !next ? boxes[0] : undefined;
    const answer = finalBox ?? boxes.filter(({ rect }) => rect.x >= drawn.start.x - EPSILON &&
      axis >= rect.y - EPSILON && axis <= bottom(rect) + EPSILON &&
      (!next || next.rect.x >= rect.x - EPSILON || next.rect.y >= bottom(rect) - EPSILON))
      .sort((a, b) => a.rect.x - b.rect.x)[0];
    if (!answer) return [];
    if (page.preserveTitleGap) {
      const outline = answer.ink[0];
      const edge = Math.max(drawn.end.x, drawn.start.x + drawn.natural.w);
      const gap = answer.rect.x - (outline.kind === "outline" ? outline.width / 2 : 0) - edge;
      return gap < LEVEL_SIX_EQUALS_CLEARANCE - EPSILON ? [{ page, region, gap }] : [];
    }
    const minimum = page.stackedWorking && boxes.length === 1 ? WORKSHEET_MATH_GAP : worksheetAnswerGap(drawn.text);
    const gap = answer.rect.x - drawn.end.x;
    return gap < minimum - EPSILON ? [{ page, region, gap }] : [];
  });
}
