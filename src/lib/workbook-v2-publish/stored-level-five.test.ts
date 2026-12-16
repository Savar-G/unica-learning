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
// code on main before the content rules (daae8cd5): they change only with a new engine version, never to fit a layout edit.
const STORED: readonly [start: string, layout: BookPageLayout | undefined, inputHash: string, pagesHash: string][] = [
  ["invented-1-2", undefined, "9cf39b6563436d2892eb7d03b8a71b057abe50a17e875175d2010db419594205", "21febf8ee109573a8a481c08faede6c0b3b4ded3546ceb685d259e6d95974eea"],
  ["invented-1-2", "reference-alignment", "19f29d5541f7cf803cca66cdf2eb2390ea36c21793e3c4e5563cc5676bbe2471", "728790b30ec8c3bde9111b635a8988e28df0f9290cc8aeca6b51d76c920d12c4"],
  ["invented-4-1", "level-5-compact", "de6dbacfcbcff0e71135940ca9954b68c101c4066fb6d18bae451f093e96db6f", "01e8953a7be92fe6de9def1143717abeccf90280ae2912e61348f8a8a859b49e"],
  ["invented-4-1", "reference-alignment", "7bf9eba7419f5e2984780863e5f8590e5bce86d6cd9ed6ca58220e339792d3a2", "c14b725688a6a70e8966b2473851b12d12aa302c6459797ff0970a23bfacfe7e"],
  ["invented-11-1", "level-5-compact", "e928310c9900a6b42f7b7c0cfb9d23d8a51faf7af2e024a6be755900adef8a67", "3760ad8bdb41a448a6b1e13f35e4eab4f18827c916dea2bb69cdb4888dba086c"],
  ["invented-15-1", "level-5-compact", "dbb2344c3edb3f871a6a986272fb1416a3a8eb18286d65abcdc9b00c994b1865", "e176da2047cc3e57306b47d3806439cff6083627730b3e606ef545c190218c4d"],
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
