import { describe, expect, it } from "vitest";
import { applyTransform, answerPlacement, calibratePhoto, cropBox, cropInPhoto, perspectiveTransform, photoPoint } from "@/lib/scan-calibration";
import { readV2Region, v2ItemResult } from "@/lib/scan-marking-v2";
import { cropCut, drawDigit, photographed, readDigit } from "@/lib/scan-synthetic";
import { type Box, type Point } from "@/lib/workbook-print-contract";
import { type AnswerPart } from "@/lib/workbook-v2/contract";
import { W, H, LINK, stored } from "@/lib/scan-calibration.fixtures";
import { layout, box, v3, ready, v3Page, phoneSize, phoneCorners, photoPane, frontOn } from "@/lib/scan-calibration-layout3.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  const families = [
    { name: "single arithmetic box", columns: [236], names: ["answer"] },
    { name: "quotient and remainder", columns: [260, 124], names: ["quotient", "remainder"] },
    { name: "fraction with intermediate parts", columns: [112, 130, 290], names: ["blank-1", "blank-2", "answer"] },
    { name: "two bounds", columns: [152, 270], names: ["blank-1", "blank-2"] },
  ];
  const boxCorners = ({ x, y, width, height }: Box) => [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];

  it.each(families)("retains flat reads, marks and crop corners at 20°, 30° and 40°: $name", async ({ columns, names }) => {
    const expected = ["right", "wrong", null, "blank"];
    const questions = expected.map((_, row) => {
      let x = box.x + 80;
      return columns.map((width, i) => {
        const digit = 2 + (row + i * 2) % 6;
        const fraction = names.length === 3 && i === 2;
        const area = { x, y: 710 + row * 204, width, height: 96 };
        x += width + 26;
        const part: AnswerPart = { kind: fraction ? "fraction" : "whole-number", name: names[i], value: fraction ? `${digit} 1/3` : String(digit) };
        return { box: area, part, digit, fraction };
      });
    });
    const regions = questions.flat();
    const print = v3Page(false, regions);
    const marked = { ...print, data: print.data.slice() };
    const slots = (area: Box, count: number) => Array.from({ length: count }, (_, i) => ({
      ...area, x: area.x + area.width * i / count, width: area.width / count,
    }));
    questions.forEach((row, q) => row.forEach(({ box, digit, fraction }, i) => {
      if (q === 3) return;
      if (q === 2 && i === 0) {
        const [a, b] = slots(box, 2);
        drawDigit(marked, a, digit);
        drawDigit(marked, b, (digit + 1) % 10);
        return;
      }
      const value = q === 1 && i === 0 ? (digit + 1) % 10 : digit;
      if (!fraction) {
        drawDigit(marked, box, value);
        return;
      }
      slots(box, 3).forEach((slot, at) => drawDigit(marked, slot, [value, 1, 3][at]));
    }));
    const scan = async (quad: Point[]) => {
      const photo = await stored(photographed(marked, phoneSize, quad, { shade: 0.12 }));
      const writing = regions.map((region) => region.box);
      const result = calibratePhoto({ photo, printed: print, contract: ready, pageLink: LINK, writing });
      if (result.status !== "calibrated") throw new Error(JSON.stringify(result));
      const cal = result.calibration;
      const place = answerPlacement({ photo, printed: print, calibration: cal, layout, writing });
      const released: Point[][] = [];
      const readback = questions.map((question, q) => {
        const readings = question.map(({ box, part, fraction }, i) => {
          const placed = place(box, false);
          expect(placed.issue).toBeUndefined();
          expect(cropInPhoto(cal, v3, placed.box)).toBe(true);
          released.push(boxCorners(placed.box).map((p) => photoPoint(cal, { width: W, height: H }, p)));
          const cropped = cropBox(photo, cal, v3, placed.box);
          const cut = cropCut(placed.box);
          const ambiguous = q === 2 && i === 0;
          const areas = slots(placed.box, ambiguous ? 2 : fraction ? 3 : 1);
          const digits = areas.map((area) => readDigit(cropped, cut, area));
          const complete = digits.every((digit) => digit !== null);
          const text = complete && !ambiguous ? (fraction ? `${digits[0]} ${digits[1]}/${digits[2]}` : String(digits[0])) : digits.every((v) => v === null) ? "" : null;
          const issue = text === null ? "unreadable" : null;
          const state = text === null ? "uncertain" : text === "" ? "blank" : "written";
          return { digits, reading: readV2Region({ kind: "v2-answer", part, id: part.name, box: placed.box, printedReach: placed.box },
            { state, text, issue }, text, issue) };
        });
        return { readings, mark: v2ItemResult(question.map(({ part }) => part), readings.map(({ reading }) => reading)) };
      });
      return { readback, released, seed: result.details.qrSeed };
    };

    const flat = await scan(frontOn);
    expect(flat.readback.map(({ mark }) => mark)).toEqual(expected);
    expect(flat.seed).toBe("print-patches");
    const flatToPage = perspectiveTransform(frontOn, photoPane)!;
    for (const degrees of [20, 30, 40]) {
      const tilt = Math.sin(degrees * Math.PI / 180) / Math.sin(40 * Math.PI / 180);
      const quad = frontOn.map((p, i) => ({ x: p.x + tilt * (phoneCorners[i].x - p.x), y: p.y + tilt * (phoneCorners[i].y - p.y) }));
      const angled = await scan(quad);
      expect(angled.readback, `${degrees} degrees`).toEqual(flat.readback);
      if (degrees === 40) expect(angled.seed).toBe("paper-edges");
      const pageToAngle = perspectiveTransform(photoPane, quad)!;
      const deviations = flat.released.flatMap((box, i) => box.map((p, j) => {
        const expected = applyTransform(pageToAngle, applyTransform(flatToPage, p));
        const actual = angled.released[i][j];
        return Math.hypot(actual.x - expected.x, actual.y - expected.y);
      }));
      expect(Math.max(...deviations), `crop corners at ${degrees} degrees`).toBeLessThanOrEqual(4);
    }
  }, 40_000);
});
