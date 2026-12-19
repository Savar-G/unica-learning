import { PRINT_RULES, type PageModel } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import type { PlacedText, PlacedTexts } from "./texts";

export function titleInstructionGaps(pages: readonly PageModel[], { texts }: PlacedTexts) {
  const placements = new Map<PageModel, { title?: PlacedText; instruction?: PlacedText }>();
  for (const item of texts) {
    const { page, region, ink, drawn } = item;
    if (!page.preserveTitleGap) continue;
    const pair = placements.get(page) ?? {};
    if (region.role === "heading" && ink.role === PRINTED_ROLES.heading &&
        (!pair.title || drawn.start.y > pair.title.drawn.start.y)) pair.title = item;
    if (region.role === "instruction" && (!pair.instruction || drawn.start.y < pair.instruction.drawn.start.y)) pair.instruction = item;
    placements.set(page, pair);
  }

  return pages.filter(page => page.preserveTitleGap).map(page => {
    const { title, instruction } = placements.get(page) ?? {};
    if (!title || !instruction) return { page };
    const measured = instruction.drawn.start.y - instruction.drawn.natural.above - title.drawn.start.y - title.drawn.natural.below;
    const frame = PRINT_RULES.frame;
    const instructionBaseline = frame.instruction.top + (frame.instruction.h + instruction.drawn.natural.capitals) / 2;
    const minimum = instructionBaseline - instruction.drawn.natural.above - frame.heading.baseline - title.drawn.natural.below;
    return { page, measured, minimum };
  });
}
