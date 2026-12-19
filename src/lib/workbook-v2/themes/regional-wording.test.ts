import { describe, expect, it } from "vitest";
import { tokenText, type PageModel } from "../contract";
import { wordPerimeter } from "../shapes/word-perimeter";
import { packConvention, REGIONAL_PAIRS, regionalizeFace, regionalizePage, regionalizeText, regionalWording, regionalWordingHits, sourceSpelling } from "./regional-wording";
import type { RegionPack, StoryBank } from "./types";

const pack = (id: string, spelling: Record<string, string>): RegionPack => ({
  id, units: { length: { one: "centimetre", many: "centimetres" } }, coins: { rounding: "none", list: [] }, spelling,
});
const bank = (packs: RegionPack[]): StoryBank => ({ defaultRegion: packs[0].id, questions: new Map(), scenarios: [], packs: new Map(packs.map(p => [p.id, p])) });
const BOTH = bank([pack("CA", { colour: "colour", litre: "litre" }), pack("US", { colour: "color", litre: "liter" })]);
const US = regionalWording(BOTH, "US");
const CA = regionalWording(BOTH, "CA");

describe("regional wording", () => {
  it("reads each pack's convention from its own spelling", () => {
    expect([packConvention(BOTH, "CA"), packConvention(BOTH, "US"), packConvention(BOTH, "MX")]).toEqual(["CA", "US", null]);
    expect(packConvention(bank([pack("XX", {})]), "XX")).toBeNull();
  });

  it("spells fixed wording the region's way, keeping case, and leaves other words alone", () => {
    expect(regionalizeText("Simplify its perimeter in centimetres. Write each value in its labelled box at the Centre.", US))
      .toBe("Simplify its perimeter in centimeters. Write each value in its labeled box at the Center.");
    expect(regionalizeText("Pour 3 liters into the labeled jug.", CA)).toBe("Pour 3 litres into the labelled jug.");
    expect(regionalizeText("Check the story and the perimeter.", US)).toBe("Check the story and the perimeter.");
    expect(regionalizeText("centimetres", new Map())).toBe("centimetres");
  });

  it("flags the other region's spelling as a negative control in both directions", () => {
    expect(regionalWordingHits("Fill 2 litres.", US)).toEqual([{ word: "litres", expected: "liters" }]);
    expect(regionalWordingHits("Fill 2 liters.", CA)).toEqual([{ word: "liters", expected: "litres" }]);
    expect(regionalWordingHits("Fill 2 liters in centimeters.", US)).toEqual([]);
  });

  it("never prints a longer US word than the Canadian one it replaces", () => {
    for (const [ca, us] of REGIONAL_PAIRS) expect(us.length, `${ca} -> ${us}`).toBeLessThanOrEqual(ca.length);
  });

  it("rewrites printed text and word tokens on every region of a page, not maths", () => {
    const page = {
      topicTitle: "Centre", instruction: "Write each value in its labelled box.",
      regions: [
        { id: "example", role: "example", rect: { x: 0, y: 0, w: 1, h: 1 }, item: null, part: null,
          ink: [{ kind: "text", rect: { x: 0, y: 0, w: 1, h: 1 }, role: "body", text: "Area in square centimetres", align: "left" }] },
        { id: "q", role: "question", rect: { x: 0, y: 0, w: 1, h: 1 }, item: "i", part: null,
          ink: [{ kind: "flow", rect: { x: 0, y: 0, w: 1, h: 1 }, role: "body", tokens: [{ kind: "word", pieces: ["litres"] }, { kind: "math", pieces: ["litres"] }] }] },
      ],
    } as unknown as PageModel;
    const local = regionalizePage(page, US);
    expect([local.topicTitle, local.instruction]).toEqual(["Center", "Write each value in its labeled box."]);
    expect(JSON.stringify(local.regions)).toContain("square centimeters");
    expect(local.regions[1].ink[0]).toMatchObject({ tokens: [{ pieces: ["liters"] }, { pieces: ["litres"] }] });
    expect(regionalizePage(page, CA)).toBe(page);
  });

  it("rereads a US perimeter question as the same question and answer", () => {
    const question = { object: "garden bed", length: "2x+3", width: "x+4" };
    const face = regionalizeFace(wordPerimeter.face(question), US);
    expect(face.kind === "story" && face.tokens.map(tokenText).join(" ")).toContain("perimeter in centimeters.");
    const printed = face.kind === "story" ? `${face.tokens.map(tokenText).join(" ")}□` : "";
    expect(wordPerimeter.solveAgain([printed])).toBeNull();
    expect(wordPerimeter.solveAgain([sourceSpelling(printed)])).toEqual({ question, answer: wordPerimeter.answer(question) });
  });
});
