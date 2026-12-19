import { LEVEL_SIX_EQUALS_CLEARANCE } from "../layout/worksheet-math-ink";
import { equalsOutlineClearance } from "./printed-answer-gaps";
import { EPSILON } from "./rects";
import type { PlacedTexts } from "./texts";

export function answerGapProblems({ texts }: PlacedTexts) {
  return texts.flatMap(({ page, region, ink, drawn }) => {
    if (!page.fullEqualsClearance || region.role !== "question" || !region.item ||
        ink !== region.ink.at(-1) || !drawn.text.endsWith("=")) return [];
    const answer = page.regions.find(box => box.role === "answer" && box.item === region.item);
    const outline = answer?.ink.find(mark => mark.kind === "outline");
    if (!answer || outline?.kind !== "outline") return [];
    const advance = Math.max(drawn.end.x, drawn.start.x + drawn.natural.w);
    const gap = equalsOutlineClearance(answer.rect.x, outline.width, advance);
    return gap < LEVEL_SIX_EQUALS_CLEARANCE - EPSILON ? [{ page, region, gap }] : [];
  });
}
