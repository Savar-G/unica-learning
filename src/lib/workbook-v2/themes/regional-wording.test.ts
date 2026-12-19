import { describe, expect, it } from "vitest";
import inventedBook from "../fixtures/book-invented-topic.json";
import inventedSnapshot from "../fixtures/snapshot-invented-topic.json";
import { planBook } from "../build/build-book";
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
    expect(regionalizeText("Simplify its perimeter in centimetres. Write each value in its labelled box at the centre.", US))
      .toBe("Simplify its perimeter in centimeters. Write each value in its labeled box at the center.");
    expect(regionalizeText("Pour 3 liters into the labeled jug.", CA)).toBe("Pour 3 litres into the labelled jug.");
    expect(regionalizeText("Check the story and the perimeter.", US)).toBe("Check the story and the perimeter.");
    expect(regionalizeText("centimetres", new Map())).toBe("centimetres");
  });

  it("flags the other region's spelling as a negative control in both directions", () => {
    expect(regionalWordingHits("Fill 2 litres.", US)).toEqual([{ word: "litres", expected: "liters" }]);
    expect(regionalWordingHits("Fill 2 liters.", CA)).toEqual([{ word: "liters", expected: "litres" }]);
    expect(regionalWordingHits("Fill 2 liters in centimeters.", US)).toEqual([]);
  });

  it("lists only real word forms, and only centred and centring grow by a letter in US spelling", () => {
    for (const [ca, us] of REGIONAL_PAIRS) {
      expect(ca).not.toMatch(/re(?:ed|ing|ful|less)$|ee/);
      if (us.length > ca.length) expect([ca, us.length - ca.length]).toEqual([expect.stringMatching(/^centr(?:ed|ing)$/), 1]);
    }
    expect(regionalizeText("Centred and centring, coloured and colourful.", US)).toBe("Centered and centering, colored and colorful.");
    expect(REGIONAL_PAIRS.map(([ca]) => ca)).not.toContain("centreed");
  });

  it("keeps proper names mid-sentence and changes the same word at the start of a sentence", () => {
    expect(regionalizeText("They walk to Harbour Centre with grey stones. Centre the label.", US))
      .toBe("They walk to Harbour Centre with gray stones. Center the label.");
    expect(regionalWordingHits("Meet at Centre Street.", US)).toEqual([]);
  });

  it("tells a metre from a meter: only a measured meter becomes Canadian", () => {
    expect(regionalizeText("The parking meter reads 4. The water meters are new.", CA)).toBe("The parking meter reads 4. The water meters are new.");
    expect(regionalizeText("A rope 3 meters long and a fence 2 meter high, one meter of cloth.", CA))
      .toBe("A rope 3 metres long and a fence 2 metre high, one metre of cloth.");
    expect(regionalizeText("A 5 metre rope and a parking meter.", US)).toBe("A 5 meter rope and a parking meter.");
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

  it("changes nothing unless the level opts in, and opting in keeps questions and keys", () => {
    const snapshot = (regional: boolean) => {
      const copy = JSON.parse(JSON.stringify(inventedSnapshot));
      copy.sheets[0].front.instruction = "Multiply. Write each answer in its labelled box.";
      if (regional) copy.level.regionalSpelling = true;
      return copy;
    };
    const plan = (regional: boolean, region: string) => {
      const made = planBook({ snapshot: snapshot(regional), book: { ...inventedBook, region } });
      if (!made.ok) throw Error(made.problems.join("\n"));
      return made;
    };
    const words = (made: ReturnType<typeof plan>) => JSON.stringify(made.pages.map(page => [page.instruction, page.regions.map(r => r.ink)]));
    const before = plan(false, "US");
    expect(before.pages[0].instruction).toBe("Multiply. Write each answer in its labelled box.");
    const after = plan(true, "US");
    expect(after.pages[0].instruction).toBe("Multiply. Write each answer in its labeled box.");
    expect(after.items.map(item => [item.question, item.answer])).toEqual(before.items.map(item => [item.question, item.answer]));
    expect(words(after).replaceAll("labeled", "labelled")).toBe(words(before));
    expect(words(plan(true, "CA"))).toBe(words(plan(false, "CA")));
    const bad = snapshot(false);
    bad.level.regionalSpelling = false;
    expect(planBook({ snapshot: bad, book: { ...inventedBook, region: "US" } })).toMatchObject({ ok: false });
  });
});
