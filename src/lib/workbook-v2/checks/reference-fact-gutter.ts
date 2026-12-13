import { PRINT_RULES, type PageModel } from "../contract";
import { BOOK_FACT_GUTTER, isTwoColumnBookFacts } from "../layout/reference-fact-gutter";
import { EPSILON, near, right } from "./rects";

export function referenceFactGutterProblem(page: PageModel): string | undefined {
  if (!page.leftAnchored || !isTwoColumnBookFacts(page.template)) return undefined;
  const labels = page.regions.filter(region => region.role === "label");
  const left = Math.min(...labels.map(label => label.rect.x));
  const next = Math.min(...labels.filter(label => !near(label.rect.x, left)).map(label => label.rect.x));
  if (!Number.isFinite(next)) return undefined;
  const items = new Set(labels.filter(label => near(label.rect.x, left)).map(label => label.item));
  const edge = Math.max(...page.regions
    .filter(region => region.role === "answer" && items.has(region.item))
    .map(region => right(region.rect) + PRINT_RULES.answer.outline / 2));
  if (next - edge < BOOK_FACT_GUTTER - EPSILON) {
    return `the left answer boxes must leave ${BOOK_FACT_GUTTER} points before the right question numbers`;
  }
}
