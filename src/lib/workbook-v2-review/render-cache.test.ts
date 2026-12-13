import { createClient } from "@supabase/supabase-js";
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database";
import { buildBook, PART_OF_BOOK, planBook } from "@/lib/workbook-v2/build/build-book";
import { exampleSheetInput } from "@/lib/workbook-v2/testing/sample";
import { RenderError } from "@/lib/workbook-v2/renderer";
import { openRenderer } from "@/lib/workbook-v2/render/typst";
import { skipTypstTests, testAssets } from "@/lib/workbook-v2/testing/typst";
import { allPagesShown, drawReview, IMAGE_URL_SECONDS, memoryRenderCache, supabaseRenderCache, type RenderCache } from "./render-cache";
import { planReview, renderKey, reviewBook, type SeedPlan } from "./render-plan";
import { reviewWorld, SYNTH_LEVEL, SYNTH_SHEETS, type ReviewWorld } from "./review.fixtures";

// The drawn pages of a review, cached by render key: a hit draws nothing, a miss draws every page in one call.

let world: ReviewWorld;
beforeEach(async () => { world = await reviewWorld(); });
const planOf = async (sheetId: string) => planReview(await world.bank.readLevel(SYNTH_LEVEL), sheetId)!;

describe("drawReview", () => {
  it("draws the six pages in one call on a miss, and reads them from the cache after", async () => {
    const plan = await planOf(SYNTH_SHEETS.columns);
    const first = await drawReview(plan, world.cache, world.renderer, world.now);
    expect(first.cache).toBe("miss");
    expect(first.problem).toBeNull();
    expect(world.drawn.drawn.images).toHaveLength(1);
    expect(world.drawn.drawn.images[0].map((p) => [p.side, p.page])).toEqual([["front", 1], ["back", 2], ["front", 1], ["back", 2], ["front", 1], ["back", 2]]);
    expect(first.pages.map((p) => `${p.seed}-${p.side}`)).toEqual(["1-front", "1-back", "2-front", "2-back", "3-front", "3-back"]);
    expect([...world.cache.files.keys()].every((path) => path.startsWith(`${plan.renderKey}/seed-`))).toBe(true);
    expect(first.pages.every((p) => p.bytes > 0 && p.url.startsWith("data:image/png;base64,"))).toBe(true);

    const second = await drawReview(plan, world.cache, world.renderer, world.now);
    expect(second.cache).toBe("hit");
    expect(world.opened).toBe(1);
    expect(second.pages).toEqual(first.pages);
    expect(second.ms.render).toBe(0);
  });

  it("shows staff the printed exponent in a worked example", async () => {
    const planned = planBook(exampleSheetInput());
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const [page] = planned.pages;
    const panel = page.regions.find(region => region.role === "example");
    if (!panel) throw new Error("Expected a worked example");
    panel.ink.push({ kind: "text", rect: panel.rect, role: "example-maths", align: "left", text: "x^2" });
    const seeds: SeedPlan[] = [{ seed: 1, ok: true, inputHash: planned.inputHash, pages: planned.pages, notices: [] }];

    const review = await drawReview({ sheetId: page.sheetId, seeds, renderKey: renderKey(seeds) }, world.cache, world.renderer, world.now);
    expect(review.problem).toBeNull();
    const drawn = world.drawn.drawn.images[0][0].regions.find(region => region.id === panel.id);
    expect(drawn?.ink.at(-1)).toMatchObject({
      kind: "math",
      notation: { kind: "power", base: { kind: "var", name: "x" }, exponent: { kind: "num", text: "2" } },
    });
  });

  it("draws again only the sheet whose revision changed", async () => {
    await drawReview(await planOf(SYNTH_SHEETS.columns), world.cache, world.renderer, world.now);
    await drawReview(await planOf(SYNTH_SHEETS.bars), world.cache, world.renderer, world.now);
    expect((await drawReview(await planOf(SYNTH_SHEETS.columns), world.cache, world.renderer, world.now)).cache).toBe("hit");
    expect(world.opened).toBe(2);
  });

  it("draws only the seeds that planned", async () => {
    const plan = await planOf(SYNTH_SHEETS.columns);
    const [one, , three] = plan.seeds;
    const partial = { ...plan, seeds: [one, { seed: 2 as const, ok: false as const, problems: ["no room"] }, three] };
    const drawn = await drawReview({ ...partial, renderKey: plan.renderKey + "x" }, world.cache, world.renderer, world.now);
    expect(drawn.pages.map((p) => p.seed)).toEqual([1, 1, 3, 3]);
  });

  it("says why when the renderer cannot open, stores nothing, and draws when it can", async () => {
    const plan = await planOf(SYNTH_SHEETS.bars);
    const failed = await drawReview(plan, world.cache, async () => { throw new RenderError("Typst 0.13.1 is not installed."); }, world.now);
    expect(failed).toMatchObject({ cache: "miss", pages: [], problem: "The pages could not be drawn here: Typst 0.13.1 is not installed." });
    expect(world.cache.files.size).toBe(0);
    expect((await drawReview(plan, world.cache, world.renderer, world.now)).pages).toHaveLength(6);
  });

  it.each([
    ["list", (cache: RenderCache): RenderCache => ({ ...cache, list: async () => { throw new Error("render cache list: storage is down"); } }), "none"],
    ["put", (cache: RenderCache): RenderCache => ({ ...cache, put: async () => { throw new Error("render cache put: storage is down"); } }), "miss"],
    ["links", (cache: RenderCache): RenderCache => ({ ...cache, links: async () => { throw new Error("render cache links: storage is down"); } }), "miss"],
  ] as const)("hides the pages with a problem, and never throws, when the cache %s fails", async (step, broken, state) => {
    const drawn = await drawReview(await planOf(SYNTH_SHEETS.columns), broken(world.cache), world.renderer, world.now);
    expect(drawn).toMatchObject({ cache: state, pages: [], problem: `The pages could not be drawn here: render cache ${step}: storage is down` });
  });

  it("offers Approve only when all six pages were drawn and have a link", async () => {
    const plan = await planOf(SYNTH_SHEETS.columns);
    const drawn = await drawReview(plan, world.cache, world.renderer, world.now);
    expect(allPagesShown(drawn)).toBe(true);
    expect(allPagesShown({ ...drawn, pages: drawn.pages.slice(0, 5) })).toBe(false);
    expect(allPagesShown({ ...drawn, pages: [], problem: "The pages could not be drawn here: render cache list: storage is down" })).toBe(false);
    const [one, , three] = plan.seeds;
    const partial = await drawReview({ ...plan, seeds: [one, { seed: 2, ok: false, problems: ["no room"] }, three], renderKey: plan.renderKey + "x" }, world.cache, world.renderer, world.now);
    expect(allPagesShown(partial)).toBe(false);
  });

  it("times each step with the clock it is given", async () => {
    const drawn = await drawReview(await planOf(SYNTH_SHEETS.columns), world.cache, world.renderer, world.now);
    expect(drawn.ms).toEqual({ cache: 1, render: 1, store: 1, sign: 1 });
  });
});

/**
 * How long a browser or CDN may reuse a response under this Cache-Control without asking again, in seconds (RFC 9111):
 * none for no-store or no-cache, else the largest max-age or s-maxage, and with neither a heuristic time of no bound.
 */
function reuseSeconds(cacheControl: string | null): number {
  const parts = (cacheControl ?? "").toLowerCase().split(",").map((p) => p.trim());
  if (parts.includes("no-store") || parts.includes("no-cache")) return 0;
  const ages = parts.flatMap((p) => { const m = /^(?:max-age|s-maxage)=(\d+)$/.exec(p); return m ? [Number(m[1])] : []; });
  return ages.length > 0 ? Math.max(...ages) : Number.POSITIVE_INFINITY;
}

describe("supabaseRenderCache", () => {
  it("stores each image so that no cached copy outlives its signed link, whenever in the link's life it is fetched", async () => {
    const uploads: { path: string; cacheControl: string | null }[] = [];
    const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      uploads.push({ path: url.pathname, cacheControl: new Headers(init?.headers).get("cache-control") });
      return Response.json({ Key: url.pathname });
    };
    const db = createClient<Database>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch } });
    await supabaseRenderCache(db).put("key", "seed-1-front.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect(uploads).toHaveLength(1);
    expect(uploads[0].path).toBe("/storage/v1/object/bank-sheet-renders/key/seed-1-front.png");
    const reuse = reuseSeconds(uploads[0].cacheControl);
    fc.assert(fc.property(fc.integer({ min: 0, max: IMAGE_URL_SECONDS }), (fetchedAt) => fetchedAt + reuse <= IMAGE_URL_SECONDS));
  });
});

// The unit shards have no Typst: this block runs in the engine job, which installs it and sets WORKBOOK_V2_REQUIRE_TYPST.
describe.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("drawReview with the pinned Typst", () => {
  it("caches the same day-start image that the book prints after a measured title wrap", async () => {
    const snapshot = exampleSheetInput().snapshot as { topics: { title: string }[]; sheets: { id: string }[] };
    snapshot.topics[0].title = "Count each value in 3 -> 7 -> 11";
    const sheetId = snapshot.sheets[0].id;
    const book = reviewBook(sheetId, 1);
    const input = { snapshot, book };
    const planned = planBook(input);
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const seeds: SeedPlan[] = [{ seed: 1, ok: true, inputHash: planned.inputHash, pages: planned.pages, notices: [] }];
    const key = renderKey(seeds)!;
    const renderer = await openRenderer(testAssets());
    const built = await buildBook(input, renderer, PART_OF_BOOK);
    if (built.status !== "built") throw new Error(built.problems.join("\n"));
    const cache = memoryRenderCache();
    const review = await drawReview({ sheetId, seeds, renderKey: key }, cache, async () => renderer, () => 0);
    expect(review.problem).toBeNull();
    expect(cache.files.get(`${key}/seed-1-front.png`)).toEqual(Uint8Array.from(built.pages[0].image));
    expect(cache.files.get(`${key}/seed-1-back.png`)).toEqual(Uint8Array.from(built.pages[1].image));
  });

  it("draws the pages of each synthetic sheet as PNG images", async () => {
    for (const sheetId of Object.values(SYNTH_SHEETS)) {
      const cache = memoryRenderCache();
      const drawn = await drawReview(await planOf(sheetId), cache, () => openRenderer(testAssets()), () => 0);
      expect(drawn.problem).toBeNull();
      expect(drawn.pages).toHaveLength(6);
      for (const png of cache.files.values()) expect([...png.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
    }
  }, 60_000);
});
