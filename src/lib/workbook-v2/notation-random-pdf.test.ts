import fc from "fast-check";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkFit } from "./checks/fit";
import { checkImages } from "./checks/images";
import { checkPdfPages } from "./checks/pdf";
import { readPdf } from "./checks/pdf-file";
import { placeTexts } from "./checks/texts";
import { notationText, readNotation } from "./notation";
import type { Renderer } from "./renderer";
import { nested } from "./testing/notation-arbitraries";
import { quickRenderer, skipTypstTests } from "./testing/typst";
import type { TypeRoleName } from "./type-roles";
import { notationPages as pagesOf } from "./testing/notation-sheet";

const SMALL_TO_LARGE: readonly TypeRoleName[] = ["time-log", "instruction", "example-maths"];
const read = (raw: unknown) => readNotation(JSON.parse(JSON.stringify(raw)));

describe.skipIf(skipTypstTests())("seeded notation in printed slots", () => {
  let folder = "";
  let renderer: Renderer;
  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "workbook-v2-notation-"));
    renderer = await quickRenderer(folder);
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  // UNI-356: no check of a painted extent, a tall sign or an exponent may refuse what the pinned Typst draws. At least
  // 1,000 random notations of every kind (seed 356), each alone in its slot in the three roles, pass where they fit.
  it("passes the PDF check for 1,000 random notations of every kind that fit their slot, with seed 356", async () => {
    const notations = fc.sample(nested(3), { numRuns: 3000, seed: 356 }).filter((n) => read(n).ok);
    const refused: string[] = [];
    let checked = 0;
    for (let start = 0, round = 0; start < notations.length && checked < 1000; start += 150, round++) {
      const batch = notations.slice(start, start + 150);
      const pages = pagesOf(batch, SMALL_TO_LARGE[round % SMALL_TO_LARGE.length]);
      const { pdf, texts, images } = await renderer.render(pages);
      const placed = placeTexts(pages, texts);
      const drawn = readPdf(pdf);
      if (typeof drawn === "string") throw new Error(drawn);
      pages.forEach((page, i) => {
        const own = { texts: [], flows: [], maths: placed.maths.filter((m) => m.page === page), problems: [] };
        if (checkFit(own).length > 0 || checkImages([page], [images[i]]).length > 0) return;
        checked++;
        refused.push(...checkPdfPages([page], placed, [drawn[i]]).map((problem) => `${notationText(batch[i])}: ${problem}`));
      });
    }
    expect(refused).toEqual([]);
    expect(checked).toBeGreaterThanOrEqual(1000);
  }, 900_000);
});
