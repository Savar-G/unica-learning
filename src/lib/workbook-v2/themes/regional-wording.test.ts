import { describe, expect, it } from "vitest";
import inventedBook from "../fixtures/book-invented-topic.json";
import inventedSnapshot from "../fixtures/snapshot-invented-topic.json";
import { planBook } from "../build/build-book";
import { tokenText, type PageModel } from "../contract";
import { wordFactoredMeasure } from "../shapes/word-factored-measure";
import { wordMonomialMeasure } from "../shapes/word-monomial-measure";
import { wordPerimeter } from "../shapes/word-perimeter";
import { wordPolynomialMeasure } from "../shapes/word-polynomial-measure";
import { wordPolynomialQuotient } from "../shapes/word-polynomial-quotient";
import type { Shape } from "../shapes/shape";
import { wordFactoredMeasureFacts } from "../testing/registrations/word-factored-measure";
import { wordMonomialMeasureFacts } from "../testing/registrations/word-monomial-measure";
import { wordPerimeterFacts } from "../testing/registrations/word-perimeter";
import { wordPolynomialMeasureFacts } from "../testing/registrations/word-polynomial-measure";
import { wordPolynomialQuotientFacts } from "../testing/registrations/word-polynomial-quotient";
import {
  METRIC_WORDS, missingUnitTokens, packConvention, REGIONAL_PAIRS, regionalizeFace, regionalizePage, regionalizeText, regionalWording,
  regionalWordingHits, sourceReader, sourceSpelling,
} from "./regional-wording";
import type { RegionPack, StoryBank, WordForms } from "./types";

type Units = Record<string, WordForms>;
const forms = (one: string, many = `${one}s`): WordForms => ({ one, many });
const CA_UNITS: Units = { length: forms("centimetre"), centimetre: forms("centimetre"), metre: forms("metre"), litre: forms("litre") };
const US_UNITS: Units = { length: forms("inch", "inches"), centimetre: forms("centimeter"), metre: forms("meter"), litre: forms("liter") };
const pack = (id: string, spelling: Record<string, string>, units: Units = id === "US" ? US_UNITS : CA_UNITS): RegionPack => ({
  id, units, coins: { rounding: "none", list: [] }, spelling,
});
const bank = (packs: RegionPack[]): StoryBank => ({ defaultRegion: packs[0].id, questions: new Map(), scenarios: [], packs: new Map(packs.map(p => [p.id, p])) });
const BOTH = bank([pack("CA", { colour: "colour", litre: "litre" }), pack("US", { colour: "color", litre: "liter" })]);
const SENTINEL = forms("zzsentinelunit", "zzsentinelunits");
const withUnits = (units: Units) => bank([pack("CA", { colour: "colour", litre: "litre" }), pack("US", { colour: "color", litre: "liter" }, units)]);
const textPage = (text: string, page = 7) => ({ page, topicTitle: "Area", instruction: "Show your work.", regions: [
  { id: "q", role: "question", rect: { x: 0, y: 0, w: 1, h: 1 }, item: null, part: null,
    ink: [{ kind: "text", rect: { x: 0, y: 0, w: 1, h: 1 }, role: "body", text, align: "left" }] }] }) as unknown as PageModel;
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

  it("prints metric units from the region's units token, never from units.length or a spelling list", () => {
    const sentinel = regionalWording(withUnits({ ...US_UNITS, centimetre: SENTINEL }), "US");
    expect(regionalizeText("Expand its area in square centimetres. A square 1 cm shorter, one centimetre wide.", sentinel))
      .toBe("Expand its area in square zzsentinelunits. A square 1 cm shorter, one zzsentinelunit wide.");
    expect(regionalizeText("Expand its area in square centimeters.", sentinel)).toBe("Expand its area in square zzsentinelunits.");
    expect(regionalizeText("Expand its area in square centimetres.", US)).not.toMatch(/inch/);
    expect(regionalizeText("Expand its area in square centimeters.", CA)).toBe("Expand its area in square centimetres.");
    for (const word of ["centimetre", "centimetres", "centimeter", "centimeters"]) expect(METRIC_WORDS.get(word)?.token).toBe("centimetre");
    expect([...METRIC_WORDS.values()].map(word => word.token)).not.toContain("length");
  });

  it("leaves a metric unit unlocalized without its token, and the page check stops it (negative control)", () => {
    const noToken = Object.fromEntries(Object.entries(US_UNITS).filter(([key]) => key !== "centimetre"));
    const missing = withUnits(noToken);
    expect(regionalizeText("Expand its area in square centimetres.", regionalWording(missing, "US"))).toBe("Expand its area in square centimetres.");
    expect(missingUnitTokens(missing, "US", textPage("Expand its area in square centimetres.")))
      .toEqual(['Page 7 prints "centimetres", and region pack "US" has no units.centimetre token for it.']);
    expect(missingUnitTokens(BOTH, "US", textPage("Expand its area in square centimetres.")))
      .toEqual(['Page 7 prints "centimetres", and region pack "US" spells units.centimetre as "centimeters".']);
    expect(missingUnitTokens(BOTH, "US", textPage("Expand its area in square centimeters. A parking meter."))).toEqual([]);
    expect(missingUnitTokens(BOTH, "CA", textPage("Expand its area in square centimeters.")))
      .toEqual(['Page 7 prints "centimeters", and region pack "CA" spells units.centimetre as "centimetres".']);
    expect(missingUnitTokens(bank([pack("CA", { colour: "colour" }, { length: forms("centimetre") })]), "CA", textPage("Area in centimetres.")))
      .toEqual(['Page 7 prints "centimetres", and region pack "CA" has no units.centimetre token for it.']);
    expect(missingUnitTokens(withUnits({ length: forms("centimeter") }), "US", textPage("Area in centimeters.")))
      .toEqual(['Page 7 prints "centimeters", and region pack "US" has no units.centimetre token for it.']);
  });

  const traced: ReadonlyArray<readonly [Shape, { examples: readonly { rows: readonly string[]; answer: unknown }[] }]> = [
    [wordPerimeter as Shape, wordPerimeterFacts as never], [wordMonomialMeasure as Shape, wordMonomialMeasureFacts as never],
    [wordPolynomialMeasure as Shape, wordPolynomialMeasureFacts as never], [wordFactoredMeasure as Shape, wordFactoredMeasureFacts as never],
    [wordPolynomialQuotient as Shape, wordPolynomialQuotientFacts as never],
  ];
  it.each(traced)("traces every unit word of %s through the region token and reads the same question and key back", (shape, facts) => {
    const sentinel = regionalWording(withUnits({ ...US_UNITS, centimetre: SENTINEL }), "US");
    expect(facts.examples.filter(({ rows }) => /centimetres?/.test(rows.join("\n"))).length).toBeGreaterThan(0);
    for (const { rows, answer } of facts.examples) {
      const source = rows.join("\n");
      const units = source.match(/centimetres?/g) ?? [];
      for (const [wording, plural] of [[sentinel, "zzsentinelunits"], [US, "centimeters"]] as const) {
        const printed = rows.map(row => regionalizeText(row, wording));
        expect(printed.join("\n")).not.toMatch(/centimetre|inch/);
        expect(printed.join("\n").match(new RegExp(`${plural.slice(0, -1)}s?`, "g")) ?? []).toHaveLength(units.length);
        expect(printed.join("\n").replace(/zzsentinelunits?|centimeters?/g, "")).toBe(source.replace(/centimetres?/g, ""));
        const read = shape.solveAgain(printed.map(sourceReader(wording)));
        expect(read?.answer).toEqual(answer);
        expect(read).toEqual(shape.solveAgain(rows));
      }
    }
  });

  it("changes nothing unless the level opts in, and opting in keeps questions and keys", () => {
    const snapshot = (regional: boolean) => {
      const copy = JSON.parse(JSON.stringify(inventedSnapshot));
      copy.sheets[0].front.instruction = "Multiply. Write each answer in its labelled box.";
      if (regional) copy.level.regionalSpelling = true;
      if (regional) for (const p of copy.regionPacks) Object.assign(p.units, p.id === "US" ? { centimetre: forms("centimeter"), litre: forms("liter") } : { centimetre: forms("centimetre"), litre: forms("litre") });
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

  it("stops an opted-in book that prints a metric unit its pack has no token for, and prints the token when it has one", () => {
    const snapshot = (us?: WordForms, ca: WordForms | undefined = forms("centimetre")) => {
      const copy = JSON.parse(JSON.stringify(inventedSnapshot));
      copy.sheets[0].front.instruction = "Multiply. Each answer is in centimetres.";
      copy.level.regionalSpelling = true;
      for (const p of copy.regionPacks) {
        const centimetre = p.id === "US" ? us : ca;
        Object.assign(p.units, { litre: p.id === "US" ? forms("liter") : forms("litre") }, centimetre ? { centimetre } : {});
      }
      return copy;
    };
    const run = (region: string, us?: WordForms, ca?: WordForms) => planBook({ snapshot: snapshot(us, ca), book: { ...inventedBook, region } });
    const page = inventedSnapshot.sheets[0].firstPage;
    expect(run("US")).toEqual({ ok: false, problems: [`Page ${page} prints "centimetres", and region pack "US" has no units.centimetre token for it.`] });
    const sentinel = run("US", SENTINEL);
    expect(sentinel.ok && sentinel.pages[0].instruction).toBe("Multiply. Each answer is in zzsentinelunits.");
    const real = run("US", forms("centimeter"));
    expect(real.ok && real.pages[0].instruction).toBe("Multiply. Each answer is in centimeters.");
    const ca = run("CA", forms("centimeter"));
    expect(ca.ok && ca.pages[0].instruction).toBe("Multiply. Each answer is in centimetres.");
    const missingCa = JSON.parse(JSON.stringify(snapshot(forms("centimeter"))));
    delete missingCa.regionPacks.find((p: { id: string }) => p.id === "CA").units.centimetre;
    expect(missingCa.regionPacks.find((p: { id: string }) => p.id === "CA").units.length).toEqual(forms("centimetre"));
    expect(planBook({ snapshot: missingCa, book: { ...inventedBook, region: "CA" } }))
      .toEqual({ ok: false, problems: [page, page + 4].map(at => `Page ${at} prints "centimetres", and region pack "CA" has no units.centimetre token for it.`) });
  });
});
