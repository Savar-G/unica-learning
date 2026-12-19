import type { BookCheckInput } from "./book-input";
import type { BookFinding } from "./findings";
import { checkLayout } from "./layout-check";
import { checkLevel } from "./level-check";
import { checkSource } from "./source-check";

export { PART_OF_BOOK, wholeBook, type BookCheckInput, type BookCheckOptions, type CheckedSheet } from "./book-input";
export { formatFinding, type BookFinding } from "./findings";
export { checkLayout } from "./layout-check";
export { checkLevel } from "./level-check";
export { checkSource } from "./source-check";

export const BOOK_CHECK_STEPS = {
  source: (input: BookCheckInput): BookFinding[] => checkSource(input),
  layout: (input: BookCheckInput): BookFinding[] => checkLayout({ ...input, wholeBook: input.book === "whole" }),
  level: (input: BookCheckInput): BookFinding[] => checkLevel(input),
} as const;

export function checkBook(input: BookCheckInput): BookFinding[] {
  return [...BOOK_CHECK_STEPS.source(input), ...BOOK_CHECK_STEPS.layout(input), ...BOOK_CHECK_STEPS.level(input)];
}
