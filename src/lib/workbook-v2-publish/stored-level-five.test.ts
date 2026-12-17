import { expect, it } from "vitest";
import { planBookDays, planNextBook } from "@/lib/workbook-v2/assemble/plan-book";
import { position } from "@/lib/workbook-v2/assemble/position";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import type { BookPageLayout } from "@/lib/workbook-v2/build/book-input";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { inventedLevelFive } from "@/lib/workbook-v2/testing/invented-level-five";
import { CHILD } from "./publish.fixtures";
import { planStoredBook } from "./replay";

// Level 5 books that were issued before the book-wide content rules have no contentRules in their saved input. Each must
// plan again with every mark where it was printed, because scans and replays read those places. The hashes come from the
// code on main before the content rules (ae371167): they change only with a new engine version, never to fit a layout edit.
const STORED: readonly [start: string, layout: BookPageLayout | undefined, inputHash: string, pagesHash: string][] = [
  ["invented-1-2", undefined, "66075e4ece569dae21453679c0ecc3791b7cd9a18095a23e599f33acf508e402", "66f71a0b3dec9d9a971e1fd1234e5a967e37e9779a52ccb5c91c73c73a678da9"],
  ["invented-1-2", "reference-alignment", "b12e21a5eeff17362783c5502a38a1577316338cb33326db56fb0f165e7b1e53", "b127f7c313e856f24d9102589d4072e4a299f2f5308650a7cc56d20ba8d57a49"],
  ["invented-4-1", "level-5-compact", "cc5565291073fdfe6033b2752814efe2b3581256a3970bd09779d09bfa88fab7", "aa91255558f9caee772f8c0afc98fbb5930214902130b7e70dd24f3b04eda7c2"],
  ["invented-4-1", "reference-alignment", "862c4f2177ddbaf24188418c20a776aa5f4a5fd308f3e3b6cbf00bd275beafae", "dc1df3e7534ff6feb7cd43c420200f8acc3b80fc489fc1ea3126a01d212d7328"],
  ["invented-11-1", "level-5-compact", "568c544dde9b8fc289ca5cbe9ad7eb0dc03ac957a649429ebb691fc15da6690c", "3760ad8bdb41a448a6b1e13f35e4eab4f18827c916dea2bb69cdb4888dba086c"],
  ["invented-15-1", "level-5-compact", "254c71910bae61930a1cd2e97a741ac8925b6940772c21eef639639aa8c5bbe7", "e176da2047cc3e57306b47d3806439cff6083627730b3e606ef545c190218c4d"],
];

it.each(STORED)("plans the stored Level 5 book from %s (%s) with its printed pages", (startSheetId, pageLayout, inputHash, pagesHash) => {
  const snapshot = inventedLevelFive();
  const bank = validateSnapshot(structuredClone(snapshot));
  if (!bank.ok) throw new Error(bank.problems.join("\n"));
  const size = { pagesPerDay: 9, days: 10 };
  const child = position({ childId: CHILD, startSheetId }, [], [], [], bank.snapshot);
  if ("problems" in child) throw new Error(child.problems.join("\n"));
  const days = planBookDays(child, size, bank.snapshot);
  if (!days.ok) throw new Error(days.problems.join("\n"));
  const next = planNextBook({ ...size, bookId: "stored-level-five", childId: CHILD, snapshot: bank.snapshot, position: child,
    qrTokens: Array.from({ length: 2 * days.sheets.length }, (_, n) => `stored-level-five-${n}`) });
  if (!next.ok) throw new Error(next.problems.join("\n"));
  const book = { ...next.request, ...(pageLayout && { pageLayout }) };
  delete book.contentRules;

  const plan = planStoredBook({ snapshot, book });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  expect(plan.inputHash).toBe(inputHash);
  expect(plan.pages).toHaveLength(92);
  expect(sha256(canonicalJson(plan.pages))).toBe(pagesHash);
});
