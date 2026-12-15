import { expect, it } from "vitest";
import { buildBook, wholeBook } from "../build/build-book";
import { REFERENCE_PAGE_ALIGNMENT } from "../build/book-input";
import { contentRulesFor } from "../checks/content-rules";
import bookFacts from "../fixtures/book-facts.json";
import snapshotFacts from "../fixtures/snapshot-facts.json";
import { canonicalJson, sha256 } from "../hash";
import { fakeRenderer } from "../testing/fake-renderer";

it("keeps the Level 3 publisher's original facts book", async () => {
  // Level 3 publisher scope, D-347: preserve the existing print, including ordered ×1 and both faces of the facts sheet.
  // These synthetic items and page models were generated on main c425bf2be8ae41cfd343085a0fe6e1ead176c449.
  const snapshot = structuredClone(snapshotFacts);
  snapshot.level.name = "3";
  for (const topic of snapshot.topics) topic.code = topic.code.replace(/^2-/, "3-");
  const book = {
    ...bookFacts, pageLayout: REFERENCE_PAGE_ALIGNMENT,
    sheets: bookFacts.sheets.slice(0, 2).map((sheet, i) => ({ ...sheet, startsDay: i === 0 })),
  };
  expect(contentRulesFor(snapshot.level.name)).toBeUndefined();
  const result = await buildBook({ snapshot, book }, fakeRenderer(), wholeBook(4));
  if (result.status !== "built") throw new Error(result.problems.join("\n"));
  expect(result.record.inputHash).toBe("5b4f32ab82f3623b1a0cebecbdd0843034743038525f207a18dae79ddb1963ff");
  expect(sha256(canonicalJson(result.items))).toBe("d638ae4aca4f08aa429aa4da14959bf90172ff555ab889a84248ee3ee8ac043e");
  expect(result.pages.map(({ model }) => sha256(canonicalJson(model)))).toEqual([
    "7fae0ca55676604dac2e419eaa3fcd18b677f1acdc740befdbbbd24983e5a3c4",
    "7861fbbd6034ecbf85966a35543a59457cb643dab05b50a2b6de91d41794f51f",
    "f602c2c04de504ccc69efd1a3e5496e7650a24d5b52ae4b22fac979bd7f53a05",
    "18abd1c689270c5d2a78e8f01da161d43feb22071d8bb4514e03f222e481bf74",
  ]);
});
