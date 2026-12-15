import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PINS } from "./render/pins";
import TOKENS from "./design/tokens.json";
import { FONT_FILES, LINE_BOX_EMS, PRINTED_ROLES, readTokens, roleStyle, TYPE_ROLES, type FontFile } from "./type-roles";

const ROOT = join(__dirname, "..", "..", "..");
const MATH_FONT_FILE = "STIXTwoMath-Regular.otf";
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** The rows of each table that is written from the token file into the workbook design file, as cells. */
function designTables(): string[][][] {
  const text = read(".design/workbooks/DESIGN.md");
  const block = text.slice(text.indexOf("<!-- type-table:start"), text.indexOf("<!-- type-table:end -->"));
  return block.split("\n\n").map((table) => table.split("\n").filter((l) => l.startsWith("|")).slice(2).map((l) => l.slice(1, -1).split("|").map((c) => c.trim())));
}

const firstNumber = (cell: string) => Number(/-?\d+(?:\.\d+)?/.exec(cell)?.[0]);
const WEIGHT_NAMES: Readonly<Record<number, string>> = { 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold" };

describe("the type table", () => {
  it("in the workbook design file is the table of the token file, row for row, with the print grey of each ink", () => {
    const [roleRows, inkRows] = designTables();
    const rows = roleRows.map(([name, family, weight, size, lineHeight, tracking, ink]) => ({ name, family, weight, size: firstNumber(size), lineHeight: firstNumber(lineHeight), tracking: firstNumber(tracking), ink: ink.replaceAll("`", "") }));
    const roles = Object.values(TYPE_ROLES).map(({ name, font, size, lineHeight, tracking, digitTracking, ink }) => {
      const { family, weight } = FONT_FILES[font];
      return { name, family, weight: `${WEIGHT_NAMES[weight]} ${weight}`, size, lineHeight, tracking: Number(((digitTracking ?? tracking) / 0.75).toFixed(2)), ink };
    });
    expect(rows).toHaveLength(27);
    expect(rows).toEqual(roles);
    expect(Object.fromEntries(inkRows.map(([ink, grey]) => [ink.replaceAll("`", ""), Number(grey)]))).toEqual({ "#0C0C0E": 12, "#27272A": 39, "#52525B": 83 });
  });

  it("refuses a token file whose role names a font or ink that it does not hold, or whose text names a role that it does not hold", () => {
    const tokens = () => structuredClone(TOKENS);
    expect(readTokens(tokens()).roles["page-title"]).toEqual({ name: "Page title", font: "Geist-SemiBold", size: 14.5, lineHeight: 21.75, tracking: 0, ink: "#0C0C0E" });
    const font = tokens();
    font.roles.instruction.font = "GeistMono-Medium";
    expect(() => readTokens(font)).toThrow('The role "instruction" has the font "GeistMono-Medium", which the token file does not hold.');
    const ink = tokens();
    ink.roles["footer-page"].ink = "#FF6A00";
    expect(() => readTokens(ink)).toThrow('The role "footer-page" has the ink "#FF6A00", which the token file does not hold.');
    const role = tokens();
    role.elements.story = "caption-14";
    expect(() => readTokens(role)).toThrow('The text "story" has the role "caption-14", which the token file does not hold.');
  });

  it("has known values: a stack digit is Geist Mono Regular 21 points, and the footer is muted Geist Mono 11", () => {
    expect(roleStyle(PRINTED_ROLES.stack)).toEqual({ family: "Geist Mono", weight: 400, size: 21, grey: 12, leading: expect.closeTo(31.5 - 27.3, 10), tracking: 0 });
    expect(roleStyle(PRINTED_ROLES.tokens).tracking).toBe(-0.165);
    expect(roleStyle(PRINTED_ROLES.footer)).toMatchObject({ family: "Geist Mono", weight: 400, size: 11, grey: 83 });
    expect(roleStyle(PRINTED_ROLES.story)).toMatchObject({ family: "Geist", size: 13 });
    expect(roleStyle(PRINTED_ROLES.story).leading).toBeCloseTo(18.75 - 16.9, 10);
  });

  it("has a pinned font file for each role that the renderer draws, and pins no other file", () => {
    // The math font draws notation only, in the size and grey of a role, and is no font of the table.
    const pinned = Object.keys(PINS.fonts).filter((file) => file !== MATH_FONT_FILE);
    expect(Object.keys(PINS.fonts)).toContain(MATH_FONT_FILE);
    for (const name of Object.values(PRINTED_ROLES)) expect(pinned, name).toContain(`${TYPE_ROLES[name].font}.ttf`);
    // Every file of the table but Geist Light, which only the cover uses, and the v2 renderer does not draw the cover.
    const files = (Object.keys(FONT_FILES) as FontFile[]).filter((f) => f !== "Geist-Light").map((f) => `${f}.ttf`);
    expect(pinned.sort()).toEqual(files.sort());
  });

  it("knows the line box of each pinned font file from the file itself", () => {
    for (const file of Object.keys(PINS.fonts).filter((f) => f !== MATH_FONT_FILE)) {
      const font = readFileSync(join(__dirname, "render", "fonts", file));
      const tables = font.readUInt16BE(4);
      const at = (tag: string) => {
        for (let i = 0; i < tables; i++) if (font.toString("latin1", 12 + 16 * i, 16 + 16 * i) === tag) return font.readUInt32BE(20 + 16 * i);
        throw new Error(`${file} has no ${tag} table`);
      };
      const unitsPerEm = font.readUInt16BE(at("head") + 18);
      const [ascender, descender] = [font.readInt16BE(at("hhea") + 4), font.readInt16BE(at("hhea") + 6)];
      expect((ascender - descender) / unitsPerEm, file).toBe(LINE_BOX_EMS);
    }
  });
});
