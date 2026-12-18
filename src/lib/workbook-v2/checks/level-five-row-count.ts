import { DIVISION_REVIEW, MIXED_REWRITE_TEMPLATE, type PageModel } from "../contract";
import { isCompactBookFraction } from "../layout/guided-fraction";
import { RATIONAL_STORY_SEVEN_TEMPLATE } from "../layout/rational-story-place";
import { BOOK_FRACTION_STORY_TEMPLATE, BOOK_STORY_TEMPLATE } from "../layout/story-place";
import type { SnapshotSheet } from "../bank/snapshot";
import { finder, pagePlace, type BookFinding } from "./findings";

const TEMPLATE_EXAMPLES: Readonly<Record<string, { count: number; physical: number }>> = {
  "book-facts-2x8": { count: 16, physical: 24 },
  "example-book-facts-2x8": { count: 16, physical: 3 },
  [DIVISION_REVIEW.template]: { count: 6, physical: 9 },
  "book-mixed-division-4-4": { count: 8, physical: 10 },
  "book-mixed-division-6-4": { count: 10, physical: 17 },
  "book-mixed-division-4-6": { count: 10, physical: 17 },
  "book-mixed-division-2-2-4-2": { count: 10, physical: 17 },
  "book-mixed-division-10-2": { count: 12, physical: 18 },
  [BOOK_STORY_TEMPLATE]: { count: 3, physical: 25 },
  [BOOK_FRACTION_STORY_TEMPLATE]: { count: 3, physical: 45 },
  [RATIONAL_STORY_SEVEN_TEMPLATE]: { count: 3, physical: 181 },
  "example-book-stories-1x3": { count: 3, physical: 25 },
  "book-lcm-1x8": { count: 8, physical: 88 },
  "example-book-lcm-1x8": { count: 8, physical: 87 },
  "fraction-rewrite-singles-2x6": { count: 12, physical: 69 },
  "book-rewrite-pairs-1x8": { count: 8, physical: 97 },
  [MIXED_REWRITE_TEMPLATE]: { count: 8, physical: 98 },
};

const GUIDED_COUNTS: Readonly<Record<number, readonly [number, number]>> = {
  61: [6, 6], 63: [12, 7], 65: [6, 6], 67: [6, 6], 69: [6, 6],
  71: [7, 8], 73: [8, 7], 75: [8, 8], 77: [7, 7],
};

function referenceCount(page: PageModel, sourcePage: number) {
  if (!isCompactBookFraction(page.template)) return TEMPLATE_EXAMPLES[page.template];
  const guided = page.topicCode === "5-4" && GUIDED_COUNTS[sourcePage];
  return guided
    ? { count: guided[page.side === "front" ? 0 : 1], physical: sourcePage + 6 + (page.side === "front" ? 0 : 1) }
    : { count: 8, physical: 28 };
}

export function levelFiveRowCountFindings(pages: readonly PageModel[], sheets: readonly { sheet: Pick<SnapshotSheet, "id" | "firstPage"> }[]): BookFinding[] {
  const sourcePages = new Map(sheets.map(({ sheet }) => [sheet.id, sheet.firstPage]));
  const findings: BookFinding[] = [];
  const tell = finder("layout", findings);
  for (const page of pages) {
    const sourcePage = sourcePages.get(page.sheetId);
    const reference = sourcePage === undefined ? undefined : referenceCount(page, sourcePage);
    if (!reference) {
      tell("page-rule", pagePlace(page), `the template "${page.template}" needs an approved item-count reference`);
      continue;
    }
    const count = page.regions.filter(region => region.role === "slot").length;
    if (count !== reference.count) {
      tell("page-rule", pagePlace(page), `the page has ${count} items and needs ${reference.count} to match reference page ${reference.physical}`);
    }
  }
  return findings;
}
