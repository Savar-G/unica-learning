import { expect, it, vi } from "vitest";
import { printedPixels } from "@/lib/workbook-print-layout";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { sheetItems } from "@/lib/workbook-v2/build/items";
import { checkPrintedAnswers } from "@/lib/workbook-v2/checks/printed-answers";
import { answerLine } from "@/lib/workbook-v2/contract";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { buildPages } from "@/lib/workbook-v2/layout/build-pages";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { boxOf, IMAGE, writeBook } from "./contract-writer";

vi.mock("server-only", () => ({}));

const sheetId = "invented-lcm-sheet";
const childId = "22222222-2222-4222-8222-222222222222";
const workbookId = "77777777-7777-4777-8777-777777777777";
const parentId = "11111111-1111-4111-8111-111111111111";
const qrTokens = ["splitrowfront0000000001", "splitrowback00000000002"];
const qr = { front: `https://unicalearning.com/tutor/p/${qrTokens[0]}`, back: `https://unicalearning.com/tutor/p/${qrTokens[1]}` };
const row = (id: string, ...multiples: number[]) => ({
  id, shape: "lcm.pair", items: multiples.length,
  limits: { numbers: { min: 2, max: 20 }, form: "nested", pairs: multiples.map(b => [2, b]) },
});
const side = { instruction: "Find each least common multiple.", template: "expressions-wide-1x10", rowOrder: "authored" };

function sheetWith(secondPracticeRow: string) {
  const source = {
    format: 1, id: "invented-lcm-bank", level: { id: "level-5", name: "5" },
    topics: [{ id: "topic-5", code: "5-5", title: "Least common multiples", sheets: [sheetId] }],
    sheets: [{ id: sheetId, firstPage: 81,
      front: { ...side, rows: [row("review", 18), row("practice", 12, 16), row(secondPracticeRow, 10, 14), row("recall", 6)] },
      back: { ...side, rows: [row("back-review", 4, 8)] },
    }],
  };
  const result = validateSnapshot(source);
  if (!result.ok) throw new Error(result.problems.join("\n"));
  const sheet = result.snapshot.sheets.get(sheetId);
  if (!sheet) throw new Error("Missing the test sheet");
  return { sheet, items: sheetItems(sheet, childId, 1), snapshot: { id: source.id, hash: sha256(canonicalJson(source)) } };
}

it("interleaves the base and large rows by difficulty within the authored page", () => {
  const { items } = sheetWith("practice-large");
  expect(items.filter(item => item.side === "front").map(item => [item.rowId, answerLine(item.answer)])).toEqual([
    ["review", "18"], ["practice-large", "10"], ["practice", "12"],
    ["practice-large", "14"], ["practice", "16"], ["recall", "6"],
  ]);
});

it("keeps authored order on an unsplit sheet, including a large row without its base beside it", () => {
  const { items } = sheetWith("review-large");
  expect(items.map(item => [item.side, item.number, item.rowId, answerLine(item.answer)])).toEqual([
    ["front", 1, "review", "18"], ["front", 2, "practice", "12"], ["front", 3, "practice", "16"],
    ["front", 4, "review-large", "10"], ["front", 5, "review-large", "14"], ["front", 6, "recall", "6"],
    ["back", 1, "back-review", "4"], ["back", 2, "back-review", "8"],
  ]);
});

it("stores each printed number with its own answer and marking regions after the split rows interleave", () => {
  const { sheet, items, snapshot } = sheetWith("practice-large");
  const layout = buildPages([{ sheet, items, qr, levelName: "5", attempt: 1, startsDay: true }]);
  if (!layout.ok) throw new Error(layout.problems.join("\n"));
  expect(checkPrintedAnswers(layout.pages, items, SHAPES)).toEqual([]);

  // The writer only reads the PNG header to convert the page model's positions to marking pixels.
  const image = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, ...new Uint8Array(16));
  const size = new DataView(image.buffer);
  size.setUint32(16, IMAGE.width);
  size.setUint32(20, IMAGE.height);
  const inputHash = "a".repeat(64);
  const { payload } = writeBook({
    status: "built", items, pdf: new Uint8Array(), positions: [], notices: [],
    record: { bookId: workbookId, engine: "test", snapshot, inputHash, typst: "0.0.0", program: "test", template: "test", fonts: {} },
    pages: layout.pages.map(model => ({ model, image })),
  }, {
    childId, parentId, workbookId, workbookNumber: 1, requestKey: "test-split-row-order",
    inputHash, inputPath: `${parentId}/${workbookId}/input.json`, allocatedAt: "2026-01-01T00:00:00.000Z",
    allocation: { format: 1, snapshotId: snapshot.id, snapshotHash: snapshot.hash, levels: [5], pagesPerDay: 2,
      days: [1], qrTokens, book: { bookId: workbookId, childId, sheets: [{ sheetId, attempt: 1, startsDay: true, qr }] } },
  });

  const front = layout.pages[0];
  const slots = front.regions.filter(region => region.role === "slot").sort((a, b) => a.rect.y - b.rect.y);
  const answers = payload.itemAnswers.filter(answer => answer.pageNumber === 1);
  const questions = payload.questions.filter(question => question.pageNumber === 1);
  expect(slots).toHaveLength(6);
  expect(answers).toHaveLength(6);
  expect(questions).toHaveLength(6);
  for (const [i, multiple] of [18, 10, 12, 14, 16, 6].entries()) {
    const number = i + 1;
    const itemId = `${sheetId}/1/front/${number}`;
    const regions = front.regions.filter(region => region.item === itemId);
    expect(regions.find(region => region.role === "label")?.ink).toEqual([expect.objectContaining({ text: `(${number})` })]);
    expect(answers[i]).toMatchObject({ itemId, questionNumber: number, params: { a: 2, b: multiple }, answerValue: String(multiple) });
    expect(slots[i].item).toBe(itemId);
    const answer = regions.find(region => region.role === "answer");
    const reach = regions.find(region => region.role === "reach");
    if (!answer || !reach) throw new Error(`Missing marking regions for question ${number}`);
    expect(questions[i]).toMatchObject({ number, box: boxOf(slots[i].rect), package: { item: { regions: [expect.objectContaining({
      answer: { type: "number", value: multiple },
    })] } } });
    expect(questions[i].regions).toEqual([expect.objectContaining({
      id: "answer", box: printedPixels(answer.rect, front.size, IMAGE), reach: printedPixels(reach.rect, front.size, IMAGE),
    })]);
  }
});
