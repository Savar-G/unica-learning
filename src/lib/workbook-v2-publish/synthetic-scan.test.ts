import { expect, it, vi } from "vitest";
import { cropPlan } from "@/lib/scan-calibration";
import { buildBook, wholeBook } from "@/lib/workbook-v2/build/build-book";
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

it.each([
  { level: "3", layout: "reference alignment", priorPageLayout: undefined },
  { level: "5", layout: "reissued division review", priorPageLayout: null },
])("maps Level $level QR links to answer areas and keys with $layout", async ({ level, priorPageLayout }) => {
  const groups = level === "5" ? [[1, 2, 3, 4]] : [[1, 2], [11], [21], [31], [41]];
  const topics = groups.map((numbers, i) => ({
    id: `topic-${i + 1}`, code: `${level}-${i + 1}`, title: level === "5" ? "Division" : i ? "Multiplication" : "Addition",
    sheets: numbers.map(n => `sheet-${n}`),
  }));
  const sheets = groups.flatMap((numbers, i) => numbers.map(n => {
    const side = level === "5" ? division : facts([0, 3, 5, 7, 9][i]);
    return { id: `sheet-${n}`, firstPage: 2 * n - 1, front: side, back: { ...side, rows: side.rows.map(row => ({ ...row, id: `back-${row.id}` })) } };
  }));
  const input = request({
    snapshot: { format: 1, id: "synthetic-scan", level: { id: `level-${level}`, name: level }, topics, sheets },
    sheets: sheets.map(({ id }, i) => ({ sheetId: id, attempt: 1, startsDay: i % 2 === 0, day: 1 + Math.floor(i / 2) })),
  });
  const qrTokens = sheets.flatMap(({ id }) => ["front", "back"].map(side => `synthetic-${id}-${side}`.padEnd(24, "x")));
  const plan = allocationOf(input, {
    priorPageLayout,
    workbookId: "77777777-7777-4777-8777-777777777777", parentId: PARENT, allocatedAt: "2026-11-27T02:35:00.000Z", qrTokens,
  });
  if (!plan.ok) throw Error(plan.problems.join("\n"));
  const allocation = { ...plan.candidate, parentId: PARENT, workbookNumber: 1 };
  const built = await buildBook({ snapshot: input.snapshot, book: allocation.allocation.book }, fakeRenderer(), wholeBook(4));
  if (built.status !== "built") throw Error(built.problems.join("\n"));
  const { payload } = writeBook(built, allocation);
  expect(payload.pages.map(page => page.qrToken)).toEqual(qrTokens);
  expect(built.pages).toHaveLength(qrTokens.length);
  for (const [i, { model }] of built.pages.entries()) {
    expect(model.qr).toBe(`https://unicalearning.com/tutor/p/${qrTokens[i]}`);
    expect(model.side).toBe(i % 2 ? "back" : "front");
    const questions = payload.questions.filter(q => q.pageNumber === i + 1);
    const { crops, notSupported } = cropPlan([...questions].reverse(), true);
    if (level === "5" && i === 7) {
      expect(model.topicCode).toBe("5-1");
      expect(model.template).toBe("division-review-2-plus-4");
      const third = questions[2];
      const regions = third.regions.map(r => r.id === "remainder" ? { ...r, box: null } : r);
      expect(cropPlan([{ ...third, regions }], true)).toEqual({ crops: [], notSupported: [3] });
    }
    expect(notSupported).toEqual([]);
    expect(crops).toHaveLength(level === "5" ? 6 : 20);
    for (const [index, crop] of crops.entries()) {
      const key = payload.itemAnswers.find(a => a.pageNumber === i + 1 && a.questionNumber === index + 1)!;
      expect(key.sheetId).toBe(sheets[Math.floor(i / 2)].id);
      expect(crop.itemId).toBe(`v2:${key.itemId}`);
      const bracket = level === "5" && index >= 2;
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
