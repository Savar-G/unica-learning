import { describe, expect, it } from "vitest";
import type { QuestionPackage } from "@/lib/question-package";
import { FIXTURES } from "@/lib/maya-gate/fixtures";
import { CALIBRATION_VERSION, answerPlacement, calibratePhoto, calibrationForPhoto, cropPlan, warpBox, type Calibration, type CropQuestion, type Raster, type Transform } from "@/lib/scan-calibration";
import { blankPage, photographed } from "@/lib/scan-synthetic";
import { printContractForPhoto, type Box } from "@/lib/workbook-print-contract";
import { REVISION, POINTS, contract, LINK, fill, stored, printed, written, square } from "./scan-calibration.page.fixtures";

describe("a photo and its printed revision", () => {
  const SIZE = { width: 1500, height: 1900 };

  it("a photo of an older revision gets no calibration, and a stored calibration serves only its own revision", async () => {
    // Disproved if a new revision's contract or calibration reads an old photo.
    const photo = await stored(photographed(written, SIZE, square(SIZE, 60)));
    const NEW = "b".repeat(28);
    const old = printContractForPhoto({ printedRevision: NEW }, { printContract: contract }, { printedRevision: REVISION });
    expect(old).toEqual({ status: "unavailable", reason: "other-revision" });
    expect(calibratePhoto({ photo, printed, contract: old, pageLink: LINK })).toEqual({ status: "unavailable", reason: "other-revision" });
    // Positive control: the same bytes against their own revision calibrate.
    const own = printContractForPhoto({ printedRevision: REVISION }, { printContract: contract }, { printedRevision: REVISION });
    const result = calibratePhoto({ photo, printed, contract: own, pageLink: LINK });
    if (result.status !== "calibrated") throw new Error("refused");
    expect(result.calibration.revision).toBe(REVISION);
    // The PostgreSQL receipt probe imports this same constant and proves admission.
    expect(result.calibration.version).toBe(CALIBRATION_VERSION);
    expect(calibrationForPhoto(result.calibration, { printedRevision: REVISION })).toBe(result.calibration);
    const legacy = { ...result.calibration, version: 1 };
    expect(calibrationForPhoto(legacy, { printedRevision: REVISION })).toBe(legacy);
    expect(calibrationForPhoto({ ...result.calibration, version: 3 }, { printedRevision: REVISION })).toBeNull();
    expect(calibrationForPhoto(result.calibration, { printedRevision: NEW })).toBeNull();
    expect(calibrationForPhoto(result.calibration, { printedRevision: null })).toBeNull();
  }, 20_000);

  it("a legacy book has no contract, so no calibration", async () => {
    const photo = await stored(photographed(written, SIZE, square(SIZE, 60)));
    const legacy = printContractForPhoto({ printedRevision: null }, { printContract: null }, { printedRevision: "2026-11-01 10:00:00+00" });
    expect(calibratePhoto({ photo, printed, contract: legacy, pageLink: LINK })).toEqual({ status: "unavailable", reason: "no-contract" });
  }, 20_000);
});

describe("answerPlacement at the shift limit", () => {
  const box: Box = { x: 60, y: 64, width: 108, height: 84 };
  const firstEdgeShift = 9;
  const boundedShift = 3;
  const markless = { version: 3, side: "front" } as const;
  const calibration: Calibration = {
    version: CALIBRATION_VERSION, revision: REVISION, photo: { width: 224, height: 224 },
    marks: POINTS, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1], quarterTurns: 0, pageFit: 1,
  };

  function edges(topShift: number, bottomShift: number) {
    const raster = blankPage(calibration.photo.width, calibration.photo.height);
    // Keep the vertical stroke fixed and move the horizontal strokes independently.
    fill(raster, box.x, box.y + 10, 2, box.height - 20);
    fill(raster, box.x + 10, box.y + topShift, box.width - 20, 2);
    fill(raster, box.x + 10, box.y + box.height + bottomShift, box.width - 20, 2);
    return raster;
  }

  function placement(bottomShift: number) {
    return {
      printed: edges(0, 0), photo: edges(firstEdgeShift, bottomShift),
      calibration, writing: [box],
    };
  }

  it("recovers a markless answer at the opposite printed edge", () => {
    const input = placement(boundedShift);
    expect(answerPlacement(input)(box, false)).toEqual({
      box, offset: { x: 0, y: firstEdgeShift }, issue: "alignment",
    });
    expect(answerPlacement({ ...input, layout: markless })(box, false)).toEqual({
      box: { ...box, y: box.y + boundedShift }, offset: { x: 0, y: boundedShift },
    });
  });

  it("holds a markless answer when both printed edge fits exceed the limit", () => {
    const input = placement(firstEdgeShift);
    expect(answerPlacement({ ...input, layout: markless })(box, false)).toEqual({
      box, offset: { x: 0, y: firstEdgeShift }, issue: "alignment",
    });
  });
});

describe("warpBox", () => {
  it("is the identity through the identity map, and white off the photo", () => {
    const r: Raster = { width: 4, height: 4, channels: 3, data: new Uint8Array(48).map((_, i) => i * 5) };
    const id: Transform = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const inside = warpBox(r, id, { x: 1, y: 1, width: 2, height: 2 }, { width: 2, height: 2 });
    expect([...inside.data.slice(0, 3)]).toEqual([...r.data.slice(15, 18)]);
    const off = warpBox(r, id, { x: 100, y: 100, width: 1, height: 1 }, { width: 1, height: 1 });
    expect([...off.data]).toEqual([255, 255, 255]);
  });
});

describe("cropPlan", () => {
  const pkg = (id: string, item: unknown): QuestionPackage => ({ id, item } as unknown as QuestionPackage);
  const box = (id: string) => ({ id, kind: "box", box: { x: 10, y: 10, width: 50, height: 40 } });

  it("keeps adjacent tick-and-number items in separate crops with both scored regions", () => {
    const questions: CropQuestion[] = [0, 1].map(n => {
      const p = structuredClone(FIXTURES.A);
      p.id = `tick-${n}`;
      p.item = { format: "tick-and-number", scorable: true, parentChecked: false, error: null,
        regions: [
          { id: "operation", kind: "choice", mark: "tick", label: null, choices: ["+", "−", "×", "÷"], answer: "+" },
          { id: "answer", kind: "box", label: null, answer: { type: "number", value: 66 } },
        ], checks: [{ kind: "operation-sign", region: "operation" }, { kind: "operation", region: "answer" }],
      };
      return { number: n + 1, package: p, regions: [
        { id: "operation", kind: "choice", box: { x: 10 + n * 200, y: 10, width: 100, height: 30 } },
        { id: "answer", kind: "box", box: { x: 120 + n * 200, y: 10, width: 40, height: 30 } },
      ] };
    });
    const plan = cropPlan(questions);
    expect(plan.notSupported).toEqual([]);
    expect(plan.crops.map(c => c.box)).toEqual([{ x: 10, y: 10, width: 150, height: 30 }, { x: 210, y: 10, width: 150, height: 30 }]);
    expect(plan.crops.map(c => c.regionIds)).toEqual([["operation", "answer"], ["operation", "answer"]]);
    questions[0].regions![1].box = null;
    expect(cropPlan(questions).notSupported).toEqual([1]);
  });

  it("crops supported, measured items in printed order and refuses untrusted shapes", () => {
    // Disproved if a fraction, a two-box item, an invalid choice package or an item with no measured box gets a crop.
    const write = (answer: unknown) => ({ format: "write-number", scorable: true, parentChecked: false, regions: [{ id: "a", kind: "box", label: null, answer }], checks: [], error: null });
    const plan = cropPlan([
      { number: 4, package: pkg("frac", write({ type: "fraction", numerator: 1, denominator: 2 })), regions: [box("a")] },
      { number: 1, package: pkg("whole", write({ type: "number", value: 12 })), regions: [box("a")] },
      { number: 2, package: pkg("decimal", write({ type: "number", value: 1.5 })), regions: [box("a")] },
      { number: 3, package: pkg("no-box", write({ type: "number", value: 7 })), regions: [{ id: "a", kind: "box", box: null }] },
      { number: 5, package: pkg("two", { format: "boxes", scorable: true, parentChecked: false, regions: [{ id: "a", kind: "box", answer: { type: "number", value: 1 } }, { id: "b", kind: "box", answer: { type: "number", value: 2 } }], checks: [], error: null }), regions: [box("a"), box("b")] },
      { number: 6, package: pkg("circle", { format: "circle", scorable: true, parentChecked: false, regions: [{ id: "a", kind: "choice", answer: "x" }], checks: [], error: null }), regions: [box("a")] },
      { number: 7, package: null, regions: null },
      { number: 8, package: pkg("legacy-no-regions", write({ type: "number", value: 9 })), regions: null },
    ]);
    expect(plan.crops).toEqual([{ number: 1, itemId: "whole", regionId: "a", box: box("a").box }]);
    expect(plan.notSupported).toEqual([2, 3, 4, 5, 6, 7, 8]);
  });
});
