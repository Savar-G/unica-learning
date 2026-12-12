import { beforeEach, describe, expect, it } from "vitest";
import type { PageRecord } from "@/lib/reference-record/types";
import type { SheetBasis, SheetRow } from "@/lib/workbook-v2-bank/types";
import { loadSheetReview } from "./load";
import { citedRefs, MOST_CITES, pageFeatures, referencePanel, type ReferenceReader, type ReferenceRecordRow } from "./reference-panel";
import { reviewWorld, SYNTH_SHEETS, type ReviewWorld } from "./review.fixtures";

// The reference panel beside a sheet (UNI-271). Every record here is invented ("synth:Z:..."), never a real page.

const page = (ref: string): PageRecord => ({
  kind: "page", source_ref: ref, topic: { title: "Invented adding", number: 1 },
  sections: [{
    instruction: "Add.", scaffolds: [],
    items: [
      { n: 1, printed: "38 + 5 =", form: "horizontal", expr: { kind: "arith", op: "add", operands: [38, 5] }, responses: [{ position: "after_equals", cue: null, answer: "43", answer_source: "computed" }] },
      { n: 2, printed: "21 + 4 =", form: "horizontal", expr: { kind: "arith", op: "add", operands: [21, 4] }, responses: [{ position: "after_equals", cue: null, answer: "25", answer_source: "computed" }] },
    ],
  }],
  examples: [], score_bands: [[0, 0], [1, 1], [2, 2], [3, 3], [4, "open"]],
});

function reader(rows: ReferenceRecordRow[]): ReferenceReader & { asked: string[][] } {
  const asked: string[][] = [];
  return {
    asked,
    async readRecords(refs) { asked.push([...refs]); return rows.filter((r) => refs.includes(r.source_ref)); },
    photoLink: (path) => `https://photos.invalid/${path}?signed=1`,
  };
}

const row = (ref: string, transcript: unknown = page(ref), path: string | null = `synth/${ref}.jpg`): ReferenceRecordRow =>
  ({ source_ref: ref, kind: "page", path, transcript, transcript_status: "double_read" });

let world: ReviewWorld;
let sheet: SheetRow;
beforeEach(async () => {
  world = await reviewWorld();
  const found = [...world.bank.tables.sheets.values()].find((s) => s.sheet_id === SYNTH_SHEETS.columns);
  if (!found) throw new Error("no synthetic sheet");
  sheet = found;
});
const withBasis = (basis: SheetBasis): SheetRow => ({ ...sheet, basis });

describe("citedRefs", () => {
  it("reads cites from the sheet, each side and each row, once each, with where they are cited", () => {
    expect(citedRefs({
      sheet: { cites: ["synth:Z:1a"] }, front: { cites: ["synth:Z:1a", "synth:Z:2a"] }, back: { cites: ["synth:Z:2b"] },
      rows: { r1: { cites: ["synth:Z:2a"] } },
    })).toEqual({
      refs: [{ ref: "synth:Z:1a", where: ["sheet", "front"] }, { ref: "synth:Z:2a", where: ["front", "row r1"] }, { ref: "synth:Z:2b", where: ["back"] }],
      unreadable: [],
    });
  });

  it("lists a cite that is not a source ref instead of reading it, and reads nothing from a basis with no cites", () => {
    expect(citedRefs({ front: { cites: ["page 51", 7, "synth:Z:3a", "synth:Z:51", "synth:Z:contents"] } }))
      .toEqual({ refs: [{ ref: "synth:Z:3a", where: ["front"] }, { ref: "synth:Z:contents", where: ["front"] }], unreadable: ["page 51", "7", "synth:Z:51"] });
    expect(citedRefs({ front: { plan: "Add twos." } })).toEqual({ refs: [], unreadable: [] });
    expect(citedRefs(null)).toEqual({ refs: [], unreadable: [] });
  });
});

describe("referencePanel", () => {
  it("says plainly that a sheet cites no page, reads nothing, and still shows our rows", async () => {
    const read = reader([]);
    const panel = await referencePanel(withBasis({}), read);
    expect(panel.pages).toEqual([]);
    expect(read.asked).toEqual([]);
    expect(panel.ours.length).toBeGreaterThan(0);
    expect(panel.ours[0].rows[0]).toMatchObject({ shape: expect.any(String), items: expect.any(Number) });
  });

  it("shows each cited page with its photo link, its readable record and its computed features", async () => {
    const panel = await referencePanel(withBasis({ front: { cites: ["synth:Z:1a"] } }), reader([row("synth:Z:1a")]));
    expect(panel.pages).toHaveLength(1);
    const [cited] = panel.pages;
    expect(cited).toMatchObject({ sourceRef: "synth:Z:1a", where: ["front"], found: true, status: "double_read", photo: "https://photos.invalid/synth/synth:Z:1a.jpg?signed=1", problem: null });
    expect(cited.markdown).toContain("38 + 5");
    expect(cited.features).toEqual(["2 items in 1 section", "Kinds: arith 2", "Operations: add", "Operands: 2 per item, 1 to 2 digits", "With a carry 1, a borrow 0, a remainder 0"]);
  });

  it("shows a page the bank has no record of, a record that does not read and a page with no photo, without failing", async () => {
    const panel = await referencePanel(withBasis({ front: { cites: ["synth:Z:1a", "synth:Z:2a", "synth:Z:3a"] } }),
      reader([row("synth:Z:2a", { kind: "page" }), row("synth:Z:3a", page("synth:Z:3a"), null)]));
    expect(panel.pages.map((p) => [p.sourceRef, p.found, p.problem, p.photo, p.noPhoto])).toEqual([
      ["synth:Z:1a", false, "The bank has no record of this page.", null, null],
      ["synth:Z:2a", true, "The record could not be read.", "https://photos.invalid/synth/synth:Z:2a.jpg?signed=1", null],
      ["synth:Z:3a", true, null, null, "no-path"],
    ]);
    const noStore = await referencePanel(withBasis({ front: { cites: ["synth:Z:1a"] } }), { ...reader([row("synth:Z:1a")]), photoLink: () => null });
    expect(noStore.pages[0]).toMatchObject({ photo: null, noPhoto: "no-store", problem: null });
  });

  it(`reads at most ${MOST_CITES} pages and says it cut the rest`, async () => {
    const refs = Array.from({ length: MOST_CITES + 3 }, (_, i) => `synth:Z:${i + 1}a`);
    const read = reader([]);
    const panel = await referencePanel(withBasis({ front: { cites: refs } }), read);
    expect(read.asked).toEqual([refs.slice(0, MOST_CITES)]);
    expect(panel.cut).toBe(true);
  });

  it("counts a page with no arithmetic by its items alone", () => {
    const plain: PageRecord = { ...page("synth:Z:9a"), sections: [{ instruction: null, scaffolds: [], items: [{ n: 1, printed: "unclear", form: null, expr: null, responses: [] }] }] };
    expect(pageFeatures(plain)).toEqual(["1 item in 1 section", "Kinds: not read 1"]);
  });
});

describe("the panel in the sheet review", () => {
  it("is read with the sheet's basis, and a failed read leaves the rest of the review as it was", async () => {
    const ok = await loadSheetReview({ ...world, references: reader([]) }, SYNTH_SHEETS.columns);
    expect(ok).toMatchObject({ status: "ok", reference: { pages: [], unreadable: [] } });

    const failing: ReferenceReader = { readRecords: async () => { throw new Error("down"); }, photoLink: () => null };
    const cited = [...world.bank.tables.sheets.values()].find((s) => s.sheet_id === SYNTH_SHEETS.columns);
    if (!cited) throw new Error("no sheet");
    cited.basis = { ...cited.basis, front: { ...cited.basis.front, cites: ["synth:Z:1a"] } };
    const down = await loadSheetReview({ ...world, references: failing }, SYNTH_SHEETS.columns);
    expect(down).toMatchObject({ status: "ok", reference: null, drawn: { problem: null } });

    expect(await loadSheetReview(world, SYNTH_SHEETS.columns)).toMatchObject({ status: "ok", reference: null });
  });
});
