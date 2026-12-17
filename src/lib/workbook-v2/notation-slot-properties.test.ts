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
import { notationToken, wordToken, type PageModel } from "./contract";
import { framePage, notationSlot, storySlot } from "./testing/notation-sheet";

const SMALL_TO_LARGE: readonly TypeRoleName[] = ["time-log", "instruction", "example-maths"];
const read = (raw: unknown) => readNotation(JSON.parse(JSON.stringify(raw)));

describe.skipIf(skipTypstTests())("seeded notation in slots and story lines", () => {
  let folder = "";
  let renderer: Renderer;
  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "workbook-v2-notation-"));
    renderer = await quickRenderer(folder);
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  // Typst set each of these notations, so the PDF check must take every one that fits its place and inks nothing else.
  it.each(SMALL_TO_LARGE)("passes the PDF check for random nested notation that fits, in a slot and in a story, in the role %s", async (role) => {
    const notations = fc.sample(nested(3), { numRuns: 150, seed: 7 }).filter((n) => read(n).ok);
    const frame = framePage();
    const pages = notations.flatMap((n, i): PageModel[] => [
      { ...frame, id: `${frame.id}-slot-${i}`, regions: [...frame.regions, notationSlot(frame, "slot-7", { x: 100, y: 150, w: 420, h: 300 }, n, role)] },
      { ...frame, id: `${frame.id}-story-${i}`, regions: [...frame.regions, storySlot(frame, "slot-story", { x: 60, y: 150, w: 500, h: 300 }, [wordToken("Find"), notationToken(n), wordToken("now.")], role)] },
    ]);
    const { pdf, texts, images } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const drawn = readPdf(pdf);
    if (typeof drawn === "string") throw new Error(drawn);
    let checked = 0;
    const refused = pages.flatMap((page, i) => {
      const own = { texts: placed.texts.filter((t) => t.page === page), flows: placed.flows.filter((f) => f.page === page), maths: placed.maths.filter((m) => m.page === page), problems: [] };
      if (checkFit(own).length > 0 || checkImages([page], [images[i]]).length > 0) return [];
      checked++;
      return checkPdfPages([page], placed, [drawn[i]]).map((problem) => `${notationText(notations[Math.floor(i / 2)])}: ${problem}`);
    });
    expect(refused).toEqual([]);
    expect(checked).toBeGreaterThan(pages.length / 3);
  }, 120_000);
});
