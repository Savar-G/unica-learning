import { describe, expect, it } from "vitest";
import level8 from "../fixtures/snapshot-level-8-metric-units.json";
import { planBook, type BookPlan } from "../build/build-book";
import { checkLevel } from "../checks/level-check";
import type { Ink, PageModel } from "../contract";
import type { WordForms } from "./types";

type Pack = { id: string; units: Record<string, WordForms> };
const SENTINEL: WordForms = { one: "zzsentinelunit", many: "zzsentinelunits" };
const FAMILIES = ["word.perimeter", "word.monomial-measure", "word.polynomial-quotient", "word.polynomial-measure", "word.factored-measure"];

function snapshotWith(change: (packs: Map<string, Pack>) => void, regionalSpelling = true) {
  const copy = JSON.parse(JSON.stringify(level8));
  if (!regionalSpelling) delete copy.level.regionalSpelling;
  change(new Map(copy.regionPacks.map((pack: Pack) => [pack.id, pack])));
  return copy;
}

function plan(region: string, snapshot: unknown = level8) {
  const sheets = level8.sheets.map((sheet, i) => ({ sheetId: sheet.id, attempt: 1, startsDay: i === 0, qr: { front: `qa-${i}-front`, back: `qa-${i}-back` } }));
  return planBook({ snapshot, book: { bookId: `qa-level8-units-${region}`, childId: "22222222-2222-4222-8222-000000008001", region, sheets } });
}

function planned(region: string, snapshot?: unknown): BookPlan {
  const made = plan(region, snapshot);
  if (!made.ok) throw Error(made.problems.join("\n"));
  return made;
}

const levelFindings = (made: BookPlan, pages: readonly PageModel[] = made.pages) =>
  checkLevel({ ...made.source, pages, items: made.items, book: "part" }).map(found => found.message);

const inkText = (mark: Ink): string[] =>
  mark.kind === "text" ? [mark.text] : mark.kind === "flow" ? [mark.tokens.map(token => token.pieces.join("")).join(" ")] : [];
const printed = (made: BookPlan) =>
  made.pages.flatMap(page => [page.topicTitle, page.instruction, ...page.regions.flatMap(region => region.ink.flatMap(inkText))]).join("\n");
const units = (text: string) => [...text.matchAll(/\b(?:centimet(?:re|er)s?|zzsentinelunits?|inch(?:es)?)\b/g)].map(match => match[0]);
const keys = (made: BookPlan) => made.items.map(item => [item.shape, item.question, item.answer]);

describe("metric units in an opted-in level", () => {
  it("covers all five geometry families, and every one prints centimetres", () => {
    const made = planned("CA");
    expect([...new Set(made.items.map(item => item.shape))].filter(shape => FAMILIES.includes(shape)).sort()).toEqual([...FAMILIES].sort());
    for (const family of FAMILIES) {
      const pages = new Set(made.items.filter(item => item.shape === family).map(item => `${item.sheetId}/${item.side}`));
      const text = made.pages.filter(page => pages.has(`${page.sheetId}/${page.side}`)).map(page => JSON.stringify(page.regions)).join("");
      expect(text, family).toMatch(/centimetres/);
    }
  });

  it("checks facing story numbers in the revised edition while replaying the old snapshot", () => {
    const snapshot = snapshotWith(() => {});
    const sheet = snapshot.sheets.find(({ id }: { id: string }) => id === "l8-t13-s10");
    for (const side of [sheet.front, sheet.back]) side.mathStyle = "stix";
    const revised = plan("CA", snapshot);
    expect(revised.ok ? [] : revised.problems).toEqual([
      expect.stringContaining('Sheet "l8-t13-s10": story-one-number-change:'),
    ]);
    expect(plan("CA").ok).toBe(true);
  });

  it("prints CA centimetres and US centimeters from units.centimetre, with the same questions and keys, and passes the level check", () => {
    const ca = planned("CA"), us = planned("US");
    expect(new Set(units(printed(ca)))).toEqual(new Set(["centimetres"]));
    expect(new Set(units(printed(us)))).toEqual(new Set(["centimeters"]));
    expect(units(printed(us))).toHaveLength(units(printed(ca)).length);
    expect(printed(us).replace(/centimeters/g, "centimetres")).toBe(printed(ca));
    expect(keys(us)).toEqual(keys(ca));
    expect(levelFindings(ca)).toEqual([]);
    expect(levelFindings(us)).toEqual([]);
  });

  it("prints a sentinel from units.centimetre, never units.length, and the reader and level check still pass", () => {
    for (const region of ["CA", "US"]) {
      const sentinel = planned(region, snapshotWith(packs => { packs.get(region)!.units.centimetre = SENTINEL; }));
      const real = planned(region);
      expect(new Set(units(printed(sentinel)))).toEqual(new Set(["zzsentinelunits"]));
      expect(printed(sentinel).replace(/zzsentinelunits/g, region === "US" ? "centimeters" : "centimetres")).toBe(printed(real));
      expect(keys(sentinel)).toEqual(keys(real));
      expect(levelFindings(sentinel)).toEqual([]);
    }
    const lengthOnly = planned("US", snapshotWith(packs => { packs.get("US")!.units.length = SENTINEL; }));
    expect(printed(lengthOnly)).toBe(printed(planned("US")));
  });

  it("stops a book whose pack has no units.centimetre, in either region, even when units.length prints the same word", () => {
    for (const region of ["CA", "US"]) {
      const made = plan(region, snapshotWith(packs => { delete packs.get(region)!.units.centimetre; }));
      expect(made.ok).toBe(false);
      const problems = made.ok ? [] : made.problems;
      expect(problems.length).toBeGreaterThan(0);
      for (const problem of problems) expect(problem).toMatch(new RegExp(`prints "[Cc]entimetres", and region pack "${region}" has no units\\.centimetre token for it\\.$`));
      const other = region === "CA" ? "US" : "CA";
      expect(plan(other, snapshotWith(packs => { delete packs.get(region)!.units.centimetre; })).ok).toBe(true);
    }
    expect(level8.regionPacks.find(pack => pack.id === "CA")!.units.length).toEqual(level8.regionPacks.find(pack => pack.id === "CA")!.units.centimetre);
  });

  it("flags a Solution panel in the other region's spelling instead of reading it back to source spelling", () => {
    for (const [region, from, to] of [["CA", "centimetres", "centimeters"], ["US", "centimeters", "centimetres"]] as const) {
      const made = planned(region);
      let swapped = 0;
      const pages = made.pages.map(page => ({ ...page, regions: page.regions.map(r => r.role !== "example" ? r : { ...r, ink: r.ink.map(mark => {
        if (mark.kind !== "text" || !mark.text.includes(from)) return mark;
        swapped++;
        return { ...mark, text: mark.text.replaceAll(from, to) };
      }) }) }));
      expect(swapped).toBeGreaterThan(0);
      expect(levelFindings(made, pages)).toContain("the example panel does not print the working of the worked question of its side");
    }
  });

  it("keeps a level that does not opt in exactly as before: source spelling everywhere and no token needed", () => {
    const plain = snapshotWith(packs => { for (const pack of packs.values()) delete pack.units.centimetre; }, false);
    const ca = planned("CA", plain), us = planned("US", plain);
    expect(printed(us)).toBe(printed(ca));
    expect(new Set(units(printed(us)))).toEqual(new Set(["centimetres"]));
    expect(us.source.region).toBeUndefined();
    expect(levelFindings(us)).toEqual([]);
  });
});
