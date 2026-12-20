import { expect, it, vi } from "vitest";
import { cropPlan } from "@/lib/scan-calibration";
import { buildBook, wholeBook } from "@/lib/workbook-v2/build/build-book";
import { MIXED_DIVISION_TEMPLATE } from "@/lib/workbook-v2/contract";
import { openRenderer } from "@/lib/workbook-v2/render/typst";
import { skipTypstTests, testAssets } from "@/lib/workbook-v2/testing/typst";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { writeBook } from "./contract-writer";
import { allocationOf } from "./input";
import { PARENT, request } from "./publish.fixtures";

vi.mock("server-only", () => ({}));

const division = {
  instruction: "Divide.", template: "division-review-2-plus-4",
  rows: [
    { id: "inline", shape: "div.fact", items: 2, limits: {
      divisors: [3, 4, 5, 6, 7, 8, 9], quotient: { min: 2, max: 9 }, order: "mixed", form: "line",
    } },
    { id: "brackets", shape: "div.mental-bracket", items: 4, limits: {
      dividend: { min: 12, max: 99 }, divisor: { min: 2, max: 9 }, remainder: "some",
    } },
  ],
};

function facts(top: number) {
  return {
    instruction: top ? "Multiply." : "Add.", template: "facts-2x10",
    rows: [{ id: "facts", shape: top ? "fact.mul" : "fact.add", items: 20, limits: {
      tables: top ? [top - 1, top] : [1, 2, 3, 4, 5, 6, 7, 8, 9],
      second: { min: 0, max: 10 }, result: { min: 0, max: top ? 100 : 20 }, order: "mixed",
    } }],
  };
}

function compactDivision(n: number) {
  const [inline, brackets] = division.rows;
  const facts = { ...inline, items: 16 };
  const front = n === 1 ? {
    instruction: "Divide.", template: "example-book-facts-2x8", rows: [facts],
    authoredExample: { equation: "12 ÷ 2 = 6", explanation: "Six groups of two make twelve." },
  } : { instruction: "Divide.", template: "book-facts-2x8", rows: [facts] };
  const back = n === 4 ? {
    instruction: "Divide. Do the four facts above, and then write the quotient and remainder in each box.",
    template: MIXED_DIVISION_TEMPLATE, rowOrder: "authored", rowFit: "balanced",
    rows: [{ ...inline, id: "back-inline", items: 4 }, brackets],
  } : { instruction: "Divide.", template: "book-facts-2x8", rows: [{ ...facts, id: "back-inline" }] };
  return { front, back };
}

async function buildScan(input: ReturnType<typeof request>, priorPageLayout?: null) {
  const qrTokens = input.sheets.flatMap(({ sheetId: id }) => ["front", "back"].map(side => `synthetic-${id}-${side}`.padEnd(24, "x")));
  const plan = allocationOf(input, {
    priorPageLayout,
    workbookId: "77777777-7777-4777-8777-777777777777", parentId: PARENT, allocatedAt: "2026-11-27T02:35:00.000Z", qrTokens,
  });
  if (!plan.ok) throw Error(plan.problems.join("\n"));
  const allocation = { ...plan.candidate, parentId: PARENT, workbookNumber: 1 };
  const renderer = skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1") ? fakeRenderer() : await openRenderer(testAssets());
  const built = await buildBook({ snapshot: input.snapshot, book: allocation.allocation.book }, renderer, wholeBook(4));
  if (built.status !== "built") throw Error(built.problems.join("\n"));
  const { payload } = writeBook(built, allocation);
  expect(payload.pages.map(page => page.qrToken)).toEqual(qrTokens);
  expect(built.pages).toHaveLength(qrTokens.length);
  return { built, payload, qrTokens };
}

it.each([
  { level: "3", layout: "reference alignment", priorPageLayout: undefined },
  { level: "5", layout: "compact division review", priorPageLayout: undefined },
  { level: "5", layout: "reissued division review", priorPageLayout: null },
])("maps Level $level QR links to answer areas and keys with $layout", async ({ level, priorPageLayout }) => {
  const compact = level === "5" && priorPageLayout === undefined;
  const groups = level === "5" ? [[1, 2, 3, 4]] : [[1, 2], [11], [21], [31], [41]];
  const topics = groups.map((numbers, i) => ({
    id: `topic-${i + 1}`, code: `${level}-${i + 1}`, title: level === "5" ? "Division" : i ? "Multiplication" : "Addition",
    sheets: numbers.map(n => `sheet-${n}`),
  }));
  const sheets = groups.flatMap((numbers, i) => numbers.map(n => {
    if (compact) return { id: `sheet-${n}`, firstPage: 2 * n - 1, ...compactDivision(n) };
    const side = level === "5" ? division : facts([0, 3, 5, 7, 9][i]);
    return { id: `sheet-${n}`, firstPage: 2 * n - 1, front: side, back: { ...side, rows: side.rows.map(row => ({ ...row, id: `back-${row.id}` })) } };
  }));
  const input = request({
    snapshot: { format: 1, id: "synthetic-scan", level: { id: `level-${level}`, name: level }, topics, sheets },
    sheets: sheets.map(({ id }, i) => ({ sheetId: id, attempt: 1, startsDay: i % 2 === 0, day: 1 + Math.floor(i / 2) })),
  });
  const { built, payload, qrTokens } = await buildScan(input, priorPageLayout);
  for (const [i, { model }] of built.pages.entries()) {
    expect(model.qr).toBe(`https://unicalearning.com/tutor/p/${qrTokens[i]}`);
    expect(model.side).toBe(i % 2 ? "back" : "front");
    const questions = payload.questions.filter(q => q.pageNumber === i + 1);
    const { crops, notSupported } = cropPlan([...questions].reverse(), true);
    const inlineCount = compact ? (i === 7 ? 4 : 16) : 2;
    if (level === "5" && i === 7) {
      expect(model.topicCode).toBe("5-1");
      expect(model.template).toBe(compact ? MIXED_DIVISION_TEMPLATE : "division-review-2-plus-4");
      const firstBracket = questions[inlineCount];
      const regions = firstBracket.regions.map(r => r.id === "remainder" ? { ...r, box: null } : r);
      expect(cropPlan([{ ...firstBracket, regions }], true)).toEqual({ crops: [], notSupported: [inlineCount + 1] });
    }
    expect(notSupported).toEqual([]);
    expect(crops).toHaveLength(level === "3" ? 20 : inlineCount + (compact && i !== 7 ? 0 : 4));
    for (const [index, crop] of crops.entries()) {
      const key = payload.itemAnswers.find(a => a.pageNumber === i + 1 && a.questionNumber === index + 1)!;
      expect(key.sheetId).toBe(sheets[Math.floor(i / 2)].id);
      expect(crop.itemId).toBe(`v2:${key.itemId}`);
      const bracket = level === "5" && index >= inlineCount;
      const names = bracket ? ["quotient", "remainder"] : ["answer"];
      expect(crop.regionIds ?? [crop.regionId]).toEqual(names);
      expect(key.parts.map(p => p.name)).toEqual(names);
      const { dividend, divisor, form, a, b } = key.params as Record<string, number | string>;
      if (level === "5") expect(form).toBe(bracket ? "bracket" : "line");
      const answer = level === "5" ? Math.floor(+dividend / +divisor) : i < 4 ? +a + +b : +a * +b;
      expect(key.parts.map(p => p.value)).toEqual(bracket ? [String(answer), String(+dividend % +divisor)] : [String(answer)]);
      const image = payload.pages[i].printContract.coordinates.image;
      const areas = model.regions.filter(r => r.item === key.itemId && r.role === "answer");
      expect(areas.map(r => r.part)).toEqual(names);
      for (const [j, { rect }] of areas.entries()) {
        const region = questions[index].regions[j];
        expect(region.id).toBe(names[j]);
        if (!region.box) throw Error(`Missing ${region.id} on ${key.itemId}`);
        expect(region.box.width).toBeCloseTo(rect.w * image.width / model.size.w, 2);
        expect(region.box.height).toBeCloseTo(rect.h * image.height / model.size.h, 2);
        const x = (rect.x + rect.w / 2) * image.width / model.size.w;
        const y = (rect.y + rect.h / 2) * image.height / model.size.h;
        expect(region.box.x + region.box.width / 2).toBeCloseTo(x, 2);
        expect(region.box.y + region.box.height / 2).toBeCloseTo(y, 2);
        expect(crop.box.x).toBeLessThanOrEqual(region.box.x);
        expect(crop.box.y).toBeLessThanOrEqual(region.box.y);
        expect(crop.box.x + crop.box.width).toBeGreaterThanOrEqual(region.box.x + region.box.width - 0.001);
        expect(crop.box.y + crop.box.height).toBeGreaterThanOrEqual(region.box.y + region.box.height - 0.001);
      }
    }
  }
});

it("scans only the exact quotient above each of twelve mental division brackets", async () => {
  const side = (id: string, digits: number, zeroInside: string, zeroAtEnd: string) => ({
    instruction: "Divide.", template: "brackets-2x6",
    rows: [{ id, shape: "div.mental-bracket", items: 12, limits: {
      dividend: { min: 100, max: 999 }, divisor: { min: 2, max: 9 }, remainder: "none",
      quotientDigits: { min: digits, max: digits }, zeroInside, zeroAtEnd,
    } }],
  });
  const sheets = [
    { id: "sheet-1", firstPage: 1, front: side("two", 2, "never", "never"), back: side("three", 3, "never", "never") },
    { id: "sheet-2", firstPage: 3, front: side("inside", 3, "only", "never"), back: side("end", 3, "never", "only") },
  ];
  const { built, payload } = await buildScan(request({
    snapshot: { format: 1, id: "mental-scan", level: { id: "level-3", name: "3" },
      topics: [{ id: "division", code: "3-1", title: "Division", sheets: sheets.map(s => s.id) }], sheets },
    sheets: sheets.map(({ id }, i) => ({ sheetId: id, attempt: 1, startsDay: i === 0, day: 1 })),
  }));
  const patterns = [/^[1-9]{2}$/, /^[1-9]{3}$/, /^[1-9]0[1-9]$/, /^[1-9]{2}0$/];
  for (const [i, { model }] of built.pages.entries()) {
    const questions = payload.questions.filter(q => q.pageNumber === i + 1);
    const { crops, notSupported } = cropPlan(questions, true);
    expect(notSupported).toEqual([]);
    expect(crops).toHaveLength(12);
    const areas = model.regions.filter(r => r.role === "answer");
    expect(areas).toHaveLength(12);
    expect(new Set(areas.map(r => r.rect.x)).size).toBe(2);
    expect(new Set(areas.map(r => r.rect.y)).size).toBe(6);
    expect(model.regions.filter(r => r.role === "work").flatMap(r => r.ink)).toEqual([]);
    const pairs = new Set<string>();
    for (const [index, crop] of crops.entries()) {
      const key = payload.itemAnswers.find(a => a.pageNumber === i + 1 && a.questionNumber === index + 1)!;
      const { dividend, divisor } = key.params as Record<string, number>;
      pairs.add(`${dividend}/${divisor}`);
      const quotient = String(dividend / divisor);
      expect(quotient).toMatch(patterns[i]);
      expect(key.answerValue).toBe(quotient);
      expect(key.parts).toMatchObject([{ name: "answer", value: quotient }]);
      expect(crop).toMatchObject({ itemId: `v2:${key.itemId}`, regionId: "answer" });
      expect(built.items.find(item => item.id === key.itemId)?.face).toEqual({
        kind: "bracket", above: [{ blank: "answer" }], outside: String(divisor), inside: String(dividend), workLines: 0,
      });
      const ink = model.regions.find(r => r.item === key.itemId && r.role === "question")!.ink;
      const lines = ink.filter(mark => mark.kind === "fill");
      expect(lines).toHaveLength(1);
      const answer = areas.find(r => r.item === key.itemId)!.rect;
      expect(answer.y + answer.h).toBeLessThanOrEqual(lines[0].rect.y);
    }
    expect(pairs.size).toBe(12);
  }
});
