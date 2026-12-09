import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256 } from "../hash";
import { quickAssets, skipTypstTests, testFiles } from "../testing/typst";
import { TYPE_ROLES } from "../type-roles";
import { COVER_PAGE_COUNT, COVER_ROLES, LIGHT_DIGITS, PLAN_BOX, coverFitProblems, coverTexts, digitInk, linesOf, missingLetterProblems, openCoverRenderer, planLayout, type CoverModel } from "./cover";
import { fontLetters } from "./font-letters";
import { COVER_FONTS, PINS } from "./pins";

/** The advance and ink edges of a letter of a TrueType font, read from its cmap (format 4), hmtx, loca and glyf tables. */
function glyphOf(file: string, letter: string): [advance: number, left: number, right: number] {
  const bytes = readFileSync(file);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables: Record<string, number> = {};
  for (let i = 0; i < view.getUint16(4); i++) tables[bytes.toString("latin1", 12 + 16 * i, 16 + 16 * i)] = view.getUint32(12 + 16 * i + 8);
  const metrics = view.getUint16(tables.hhea + 34);
  const longLoca = view.getInt16(tables.head + 50) === 1;
  let glyph = 0;
  for (let i = 0; i < view.getUint16(tables.cmap + 2); i++) {
    const sub = tables.cmap + view.getUint32(tables.cmap + 4 + 8 * i + 4);
    if (view.getUint16(sub) !== 4) continue;
    const segments = view.getUint16(sub + 6) / 2;
    const code = letter.charCodeAt(0);
    for (let s = 0; s < segments; s++) {
      const end = view.getUint16(sub + 14 + 2 * s);
      const start = view.getUint16(sub + 16 + 2 * segments + 2 * s);
      if (code < start || code > end) continue;
      const delta = view.getInt16(sub + 16 + 4 * segments + 2 * s);
      const rangeAt = sub + 16 + 6 * segments + 2 * s;
      const range = view.getUint16(rangeAt);
      glyph = range === 0 ? (code + delta) & 0xffff : view.getUint16(rangeAt + range + 2 * (code - start));
      break;
    }
    if (glyph) break;
  }
  const advance = view.getUint16(tables.hmtx + 4 * Math.min(glyph, metrics - 1));
  const offset = longLoca ? view.getUint32(tables.loca + 4 * glyph) : 2 * view.getUint16(tables.loca + 2 * glyph);
  const at = tables.glyf + offset;
  return [advance, view.getInt16(at + 2), view.getInt16(at + 6)];
}

const model = (o: { topic?: string; bullets?: string[]; rows?: number } = {}): CoverModel => ({
  child: "Ava",
  front: {
    brand: "Unica Learning", headline: { lead: "Level ", mark: "3" }, book: "Book 1", topic: o.topic ?? "Multiplication and division",
    label: "Made from Ava's placement test", paragraph: "Ava's placement test showed where to start in Level 3. This workbook includes the following:",
    bullets: o.bullets ?? ["Times tables up to 3", "Times tables up to 5"],
  },
  plan: {
    title: "10-day workbook plan", continued: "10-day workbook plan, continued", head: { day: "Day", topic: "Topic", pages: "Pages" },
    rows: Array.from({ length: o.rows ?? 10 }, (_, i) => ({ day: `Day ${i + 1}`, topic: `3-${i + 2} · Times tables up to ${i + 3}`, short: `3-${i + 2} · Times tables up to ${i + 3}`, pages: `${9 * i + 1}–${9 * i + 9}` })),
    howTitle: "How each day works",
    steps: [{ title: "1. Time log", body: "Write start & finish time." }, { title: "2. Work in order", body: "Read the example first." }, { title: "3. Scan pages", body: "Scan finished pages." }],
    note: { lead: "Note:", body: "Stuck on a question? Ask Maya." },
  },
});

describe("the cover fonts", () => {
  it("add Geist Light, of the same release, to the book's Geist files, and the book's pins stay as they were", () => {
    expect(PINS.fonts).not.toHaveProperty("Geist-Light.ttf");
    expect(Object.keys(COVER_FONTS).sort()).toEqual([...Object.keys(PINS.fonts).filter((f) => f.endsWith(".ttf")), "Geist-Light.ttf"].sort());
    for (const [file, hash] of Object.entries(COVER_FONTS)) expect([file, sha256(readFileSync(join(testFiles().fontsDir, file)))]).toEqual([file, hash]);
  });

  it("give each cover role a pinned font", () => {
    for (const role of Object.values(COVER_ROLES)) expect(COVER_FONTS).toHaveProperty(`${TYPE_ROLES[role].font}.ttf`);
  });
});

describe("the yellow line under the digits", () => {
  it("knows each digit of Geist Light as the font file has it", () => {
    const light = join(testFiles().fontsDir, "Geist-Light.ttf");
    for (const [digit, metrics] of Object.entries(LIGHT_DIGITS)) expect([digit, glyphOf(light, digit)]).toEqual([digit, [...metrics]]);
  });

  it("is as wide as the ink of the digits, from the ink of the first", () => {
    const { size, tracking } = TYPE_ROLES[COVER_ROLES.headline];
    // FigJam "C5-final": the line under the "3" at 120 px is 60.6 px wide.
    expect(digitInk("3").width / 0.75).toBeCloseTo(60.6, 1);
    expect(digitInk("3").left).toBeCloseTo((53 / 1000) * size, 6);
    expect(digitInk("12").width).toBeCloseTo(((373 + 555 - 43) / 1000) * size + tracking, 6);
    expect(() => digitInk("Calc")).toThrow(/not digits/);
  });
});

describe("the fit of a cover", () => {
  it("names each text that takes more room than it has, and nothing else", () => {
    expect(coverFitProblems([{ name: "box", used: 700, room: 750 }, { name: "topic-lines", used: 2, room: 2 }])).toEqual([]);
    expect(coverFitProblems([{ name: "topic-lines", used: 3, room: 2 }, { name: "plan", used: 800.04, room: 756 }, { name: "new", used: Number.NaN, room: 1 }])).toEqual([
      "The cover does not fit: the cover topic (lines) needs 3 and has room for 2.",
      "The cover does not fit: the plan page (its bottom) needs 800 and has room for 756.",
      "The cover does not fit: new needs NaN and has room for 1.",
    ]);
  });
});

describe("the layout of the plan", () => {
  it("counts the lines of a text a little wide, never fewer than fit", () => {
    expect(linesOf("Number facts", COVER_ROLES.cell, 0.75 * PLAN_BOX.topicWidth)).toBe(1);
    expect(linesOf("3-1 · Number facts, 3-2 · Dividing in brackets, 3-3 · Multiplying 2 digits by 1 digit", COVER_ROLES.cell, 0.75 * PLAN_BOX.topicWidth)).toBe(2);
    expect(linesOf("41–48, 13–14", COVER_ROLES.pages, 0.75 * PLAN_BOX.pagesWidth)).toBe(2);
    expect(linesOf("115–116", COVER_ROLES.pages, 0.75 * PLAN_BOX.pagesWidth)).toBe(1);
    // A run of 4-digit pages is wider than the column and breaks after its dash, as Typst breaks it.
    expect(linesOf("1001–1012", COVER_ROLES.pages, 0.75 * PLAN_BOX.pagesWidth)).toBe(2);
  });

  it("is as approved for 10 rows of a line", () => {
    expect(planLayout(model().plan)).toEqual({ pad: PLAN_BOX.approvedPad, short: false, tables: [10], steps: 2 });
  });
});

describe("the letters of a cover", () => {
  const letters = new Map(Object.keys(COVER_FONTS).map((file) => [file, fontLetters(readFileSync(join(testFiles().fontsDir, file)))]));
  const problems = (m: CoverModel) => missingLetterProblems(m, (file) => letters.get(file));

  it("are read from the character map of each font", () => {
    for (const file of Object.keys(COVER_FONTS)) {
      const have = letters.get(file)!;
      for (const letter of "Aa09 ·–&'.,:?éñüç") expect([file, letter, have.has(letter.codePointAt(0)!)]).toEqual([file, letter, true]);
      expect(have.has("李".codePointAt(0)!)).toBe(false);
    }
  });

  it("check every text of the cover in the font of its role", () => {
    const m = model();
    expect(problems(m)).toEqual([]);
    expect(coverTexts(m).map((t) => t.text)).toEqual(expect.arrayContaining([m.front.label, m.plan.rows[0].short, m.plan.continued, m.plan.note.body]));
    m.plan.rows[0] = { ...m.plan.rows[0], topic: "3-1 · Facts 李" };
    expect(problems(m)).toEqual(['The cover font cannot print some letters of the cover: "李" (U+674E).']);
  });
});

describe("the cover drawing file", () => {
  it("names no font, weight or size of its own, and takes the roles from the model", () => {
    const source = readFileSync(join(testFiles().fontsDir, "..", "cover.typ"), "utf8").replace(/\/\/.*$/gm, "");
    const styles = [...source.matchAll(/\b(font|weight|size|tracking):\s*([^,)\n]+\)?)/g)].map(([, key, value]) => `${key}: ${value.trim()}`);
    expect(styles.filter((s) => !/^(font|weight): (style|font)\.(family|weight)$|^(size|tracking): points\(style\.(size|tracking)\)$|^(size|tracking): role\.(size|tracking)\)?$/.test(s))).toEqual([]);
    expect(styles).toContain("size: points(style.size)");
    expect(source).toMatch(/#let role\(key\) = style-of\(model\.roles\.at\(key\)\)/);
  });
});

describe.skipIf(skipTypstTests())("a cover drawn by Typst", () => {
  let folder = "";
  beforeAll(() => { folder = mkdtempSync(join(tmpdir(), "cover-test-")); });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  const renderer = () => {
    const { assets, pins } = quickAssets(folder);
    return openCoverRenderer(assets, pins);
  };

  it("is 4 US Letter pages with every text in its box", async () => {
    const drawn = await (await renderer()).render(model());
    expect(drawn.problems).toEqual([]);
    const pdf = Buffer.from(drawn.pdf).toString("latin1");
    expect(pdf).toMatch(new RegExp(`/Type/Pages/Count ${COVER_PAGE_COUNT}\\b`));
    expect(pdf.match(/\/MediaBox\s*\[\s*0 0 612 792\s*\]/g)).toHaveLength(COVER_PAGE_COUNT);
    expect(pdf).toMatch(/\/BaseFont\s*\/[A-Z]{6}\+Geist-Light/);
    expect(drawn.fits.map((f) => f.name)).toEqual(expect.arrayContaining(["headline", "topic-lines", "box", "plan"]));
    expect(drawn.fits.find((f) => f.name === "topic-lines")?.used).toBe(2);
  }, 60_000);

  it("gives the same bytes for the same words", async () => {
    const r = await renderer();
    expect(sha256((await r.render(model())).pdf)).toBe(sha256((await r.render(model())).pdf));
  }, 60_000);

  it("refuses a topic of 3 lines and a box below 1000 px", async () => {
    const long = "Bullet ".repeat(30).trim();
    const drawn = await (await renderer()).render(model({ topic: "Multiplication and division with remainders and more", bullets: [long, long, long, long, long] }));
    expect(drawn.problems).toEqual(expect.arrayContaining([
      expect.stringMatching(/the cover topic \(lines\) needs 3 and has room for 2/),
      expect.stringMatching(/the white box \(its bottom\) needs .* has room for 750/),
    ]));
  }, 60_000);

  it("draws one image a page", async () => {
    const images = await (await renderer()).images(model());
    expect(images).toHaveLength(COVER_PAGE_COUNT);
    // US Letter at 150 pixels an inch.
    for (const png of images) expect([Buffer.from(png).readUInt32BE(16), Buffer.from(png).readUInt32BE(20)]).toEqual([1275, 1650]);
  }, 60_000);
});
