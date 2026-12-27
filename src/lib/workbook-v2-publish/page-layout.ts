import { LEVEL_5_PAGE_LAYOUT, REFERENCE_PAGE_ALIGNMENT, type BookPageLayout } from "../workbook-v2/build/book-input";

export function issuedPageLayout(levelName: unknown): BookPageLayout {
  return levelName === "5" ? LEVEL_5_PAGE_LAYOUT : REFERENCE_PAGE_ALIGNMENT;
}
