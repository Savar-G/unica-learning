import { beforeAll, describe, expect, it } from "vitest";
import { ENGINE_VERSION } from "@/lib/workbook-v2/contract";

import { historyFromBooks } from "@/lib/workbook-v2/assemble/plan-book";
import { buildBook, PART_OF_BOOK, planBook, wholeBook } from "@/lib/workbook-v2/build/build-book";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { RenderError } from "@/lib/workbook-v2/renderer";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { lateStartQueue } from "@/lib/workbook-v2/testing/late-start";
import { LEGACY_FULL_BOOK_SNAPSHOT } from "./full-book";
import { publishV2Book } from "./job";
import { CHILD, memory, deps, lateRequest, request } from "./publish.fixtures";
import { bookInput } from "./input";
import { planStoredBook, replayBook, STORED_BOOK, type ReplayCause, type ReplayExpected } from "./replay";
import { fontHashes, rendererVersion } from "./contract-writer";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { nativeSavedInput, withFirstFront } from "@/lib/workbook-v2/testing/native-saved-input";

// Replay (R1): the same bytes again from the saved input, or the part that differs, named, with no build.

let saved: unknown;
let expected: ReplayExpected;
beforeAll(async () => {
  const { store, files } = memory();
  const result = await publishV2Book(deps(store, files), request());
  if (result.status !== "published") throw new Error(result.status);
  const book = (await store.storedBook(result.record.workbookId))!;
  saved = JSON.parse(new TextDecoder().decode((await files.get(book.inputPath))!));
  expected = { ...book, pdfSha256: book.pdfSha256!, pageSha256s: book.pages.map((p) => p.imageSha256!) };
});

describe("replay", () => {
  it("builds the same PDF and every page image again", async () => {
    const result = await replayBook(saved, expected, fakeRenderer());
    expect(result).toMatchObject({ ok: true, pdfSha256: expected.pdfSha256, pages: 8 });
  });

  it("pins the child-scoped repeat input and its under-box layout, images and PDF", async () => {
    const first = request({ snapshot: LEGACY_FULL_BOOK_SNAPSHOT });
    const tokens = first.sheets.flatMap((_, i) => [`legacy-front-${i}`, `legacy-back-${i}`]);
    const prior = planBook({ snapshot: first.snapshot, book: bookInput(first, "legacy-first", tokens) }, SHAPES, undefined, STORED_BOOK);
    if (!prior.ok) throw new Error(prior.problems.join("\n"));
    const second = request({ snapshot: first.snapshot, sheets: first.sheets.map((s) => ({ ...s, attempt: 2, reason: "repeat" })) });
    const history = { childId: CHILD, ...historyFromBooks([{ record: { bookId: "legacy-first" }, items: prior.items }]) };
    const saved = { format: 1, snapshot: first.snapshot, book: bookInput(second, "legacy-second", tokens, history) };
    const result = await buildBook(saved, fakeRenderer(), wholeBook(4), SHAPES, STORED_BOOK);
    if (result.status !== "built") throw new Error(result.problems.join("\n"));
    // The repeat input is unchanged. The output hashes pin the s30 pages of FigJam section 09 (UNI-181). The fake PDF
    // also names the circled digits of a two-line grid, so its bytes differ from the page models and images alone.
    expect(result.record.inputHash).toBe("7469b862adfbe5fc81ba5e7475380d96adf00fecb840e1270d08cde7b05597dd");
    expect(sha256(canonicalJson(result.pages.map((p) => sha256(canonicalJson(p.model)))))).toBe("a459cf8fecff479bdac9666a645585ccaa19807a8150376863a58c625b31cea4");
    expect(sha256(canonicalJson(result.pages.map((p) => sha256(p.image))))).toBe("0bb7a32fc47d750ba570824bb5c77fcdfd4223b931a1633f9f849b1aa9f7f6a2");
    expect(sha256(result.pdf)).toBe("942b970cb1a23537f31ca2c710612d347ad690c54db9cfcb401cb2224399d3bc");
  });

  it("replays a published book that ends its level on a short last day, checked as the whole book it was saved as", async () => {
    const { store, files } = memory();
    // 6 pages a day from topic 19: 6 days of 3 sheets and a last day of 2, the last sheet of the level.
    const result = await publishV2Book(deps(store, files), lateRequest(lateStartQueue(19), [3, 3, 3, 3, 3, 3, 2], 6));
    if (result.status !== "published") throw new Error(JSON.stringify(result));
    const book = (await store.storedBook(result.record.workbookId))!;
    const short = JSON.parse(new TextDecoder().decode((await files.get(book.inputPath))!)) as { checks: unknown };
    expect(short.checks).toEqual(wholeBook(6));
    const same: ReplayExpected = { ...book, pdfSha256: book.pdfSha256!, pageSha256s: book.pages.map((p) => p.imageSha256!) };
    expect(await replayBook(short, same, fakeRenderer())).toMatchObject({ ok: true, pdfSha256: same.pdfSha256, pages: 40 });
  });

  it("publishes and replays a Calc 1 book byte for byte", async () => {
    const { store, files } = memory();
    const calc = request({ requestKey: "test-calc-book-0001" });
    const snapshot = calc.snapshot as { level: { name: string }; topics: { code: string }[] };
    snapshot.level.name = "Calc 1";
    for (const topic of snapshot.topics) topic.code = `Calc 1-${topic.code.split("-")[1]}`;
    const result = await publishV2Book(deps(store, files), calc);
    if (result.status !== "published") throw new Error(JSON.stringify(result));
    const book = (await store.storedBook(result.record.workbookId))!;
    const input = JSON.parse(new TextDecoder().decode((await files.get(book.inputPath))!)) as { snapshot: { level: { name: string } } };
    expect(input.snapshot.level.name).toBe("Calc 1");
    const same: ReplayExpected = { ...book, pdfSha256: book.pdfSha256!, pageSha256s: book.pages.map((p) => p.imageSha256!) };
    expect(await replayBook(input, same, fakeRenderer())).toMatchObject({ ok: true, pdfSha256: same.pdfSha256, pages: 8 });
  });

  it.each(["2.0.0-s11", "2.0.0-s12", "2.0.0-s13", "2.0.0-s14", "2.0.0-s15", "2.0.0-s16", "2.0.0-s17", "2.0.0-s19", "2.0.0-s20", "2.0.0-s21", "2.0.0-s22", "2.0.0-s23", "2.0.0-s24", "2.0.0-s25", "2.0.0-s26", "2.0.0-s27", "2.0.0-s28", "2.0.0-s29", "2.0.0-s30", "2.0.0-s31"])("names the archived engine before drawing a book saved with %s", async (version) => {
    const renderer = fakeRenderer();
    const older = { ...(saved as Record<string, unknown>) };
    delete older.checks;
    const result = await replayBook(older, { ...expected, engineVersion: version }, renderer);
    expect(result).toMatchObject({
      ok: false, firstDifference: { kind: "engine", details: { expected: version, actual: ENGINE_VERSION } },
    });
    expect(renderer.drawn.render).toHaveLength(0);
  });

  it.each([
    ["a font", (e: ReplayExpected) => ({ ...e, fontHashes: { ...e.fontHashes, "A.ttf": "z" } }), /the hash of A.ttf differs/],
    ["the drawing file", (e: ReplayExpected) => ({ ...e, fontHashes: { ...e.fontHashes, "page.typ": "z" } }), /the hash of page.typ differs/],
    ["a font this computer does not have", (e: ReplayExpected) => ({ ...e, fontHashes: { ...e.fontHashes, "C.ttf": "c" } }), /the hash of C.ttf differs: the book has c, this computer has none/],
    ["the engine", (e: ReplayExpected) => ({ ...e, engineVersion: "2.0.0-old" }), /the engine version differs: the book has 2.0.0-old/],
    ["the renderer", (e: ReplayExpected) => ({ ...e, rendererVersion: "typst@0.14.0" }), /the renderer version differs/],
    ["the input hash", (e: ReplayExpected) => ({ ...e, inputHash: "f".repeat(64) }), /the input hash differs/],
  ])("names a different %s and builds nothing", async (_case, change, difference) => {
    const renderer = fakeRenderer();
    const result = await replayBook(saved, change(expected), renderer);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.differences.join("\n")).toMatch(difference);
    expect(renderer.drawn.render).toHaveLength(0);
  });

  it("names each page whose bytes differ, and the PDF", async () => {
    const pages = [...expected.pageSha256s];
    pages[4] = "0".repeat(64);
    const result = await replayBook(saved, { ...expected, pdfSha256: "1".repeat(64), pageSha256s: pages }, fakeRenderer());
    expect(result).toEqual({
      ok: false, differences: [expect.stringMatching(/^the PDF differs/), expect.stringMatching(/^page 5 differs/)],
      firstDifference: { kind: "page-pixels", message: expect.stringMatching(/^page 5 differs/), details: { page: 5, expected: "0".repeat(64), actual: expected.pageSha256s[4] } },
    });
  });

  it("refuses a saved input that is not one, and one whose snapshot was changed", async () => {
    const notOne = "the saved input is not a v2 book input of format 1";
    expect(await replayBook({ format: 2 }, expected, fakeRenderer())).toEqual({ ok: false, differences: [notOne], firstDifference: { kind: "input-format", message: notOne } });
    const changed = structuredClone(saved) as { snapshot: { id: string } };
    changed.snapshot.id = "another-snapshot";
    const result = await replayBook(changed, expected, fakeRenderer());
    expect(!result.ok && result.differences[0]).toMatch(/the input hash differs/);
  });

  it("checks a published input as the whole book that it was built as, and an input saved with no checks as a part of a book", async () => {
    expect((saved as { checks: unknown }).checks).toEqual(wholeBook(4));
    // The same sheets with the first two new sheets out of the level order: a part of a book builds, a whole book does not.
    const swapped = structuredClone(saved) as { format: 1; snapshot: unknown; book: { sheets: { sheetId: string; attempt: number }[] }; checks?: unknown };
    const [a, b] = swapped.book.sheets;
    [swapped.book.sheets[0], swapped.book.sheets[1]] = [{ ...a, sheetId: b.sheetId, attempt: b.attempt }, { ...b, sheetId: a.sheetId, attempt: a.attempt }];
    const renderer = fakeRenderer();
    const part = await buildBook({ snapshot: swapped.snapshot, book: swapped.book }, renderer, PART_OF_BOOK);
    if (part.status !== "built") throw new Error(part.problems.join("\n"));
    const same: ReplayExpected = { ...expected, inputHash: part.record.inputHash, pdfSha256: sha256(part.pdf), pageSha256s: part.pages.map((p) => sha256(p.image)) };
    const whole = await replayBook(swapped, same, fakeRenderer());
    expect(whole).toMatchObject({ ok: false, firstDifference: { kind: "build" } });
    expect(!whole.ok && whole.differences.join("\n")).toMatch(/^Level check, sheet ".+", page \d+, slot "page": this new sheet comes after a new sheet that is later in the level\.$/m);
    const older = { ...swapped };
    Reflect.deleteProperty(older, "checks");
    expect(await replayBook(older, same, fakeRenderer())).toMatchObject({ ok: true });
    const bad = { ...swapped, checks: { book: "whole" } };
    expect(await replayBook(bad, same, fakeRenderer())).toMatchObject({ ok: false, firstDifference: { kind: "input-format", message: expect.stringMatching(/^the checks of the saved input are not/) } });
  });
});

// The first difference (G6): the first cause in causal order, so a later difference that follows from it is never named first.
describe("the first difference of a replay", () => {
  type Saved = { format: 1; snapshot: { id: string }; book: { sheets: { sheetId: string }[] } };
  const savedCopy = () => structuredClone(saved) as Saved;
  const snapshotHash = () => {
    const { snapshot, book } = saved as Saved;
    const plan = planBook({ snapshot, book });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    return plan.snapshot.hash;
  };
  const otherSnapshot = () => {
    const changed = savedCopy();
    changed.snapshot.id = "another-snapshot";
    return changed;
  };
  const modelHashes = async () => {
    const built = await buildBook({ snapshot: (saved as Saved).snapshot, book: (saved as Saved).book }, fakeRenderer(), PART_OF_BOOK);
    if (built.status !== "built") throw new Error(built.problems.join("\n"));
    return built.pages.map((p) => sha256(canonicalJson(p.model)));
  };
  const zero = "0".repeat(64);
  const withPage = (list: string[], i: number) => list.map((h, j) => (j === i ? zero : h));
  type Case = [string, (e: ReplayExpected) => ReplayExpected | Promise<ReplayExpected>, ReplayCause, (() => unknown)?, string?];
  const cases: Case[] = [
    ["a saved input that is not one", (e) => e, "input-format", () => ({ format: 2 })],
    ["a saved input that does not plan", (e) => e, "plan", () => { const c = savedCopy(); c.book.sheets[0].sheetId = "no-such-sheet"; return c; }],
    ["a changed snapshot", (e) => ({ ...e, expectedSnapshotHash: snapshotHash() }), "snapshot", otherSnapshot],
    ["the input hash", (e) => ({ ...e, inputHash: zero }), "input-hash"],
    ["the engine", (e) => ({ ...e, engineVersion: "2.0.0-old" }), "engine"],
    ["the renderer", (e) => ({ ...e, rendererVersion: "typst@0.14.0" }), "renderer"],
    ["a font", (e) => ({ ...e, fontHashes: { ...e.fontHashes, "A.ttf": "z" } }), "font"],
    ["a build that fails", (e) => e, "build", undefined, "the typesetter stopped"],
    ["the page count", (e) => ({ ...e, pageSha256s: [...e.pageSha256s, zero] }), "page-count"],
    ["a page model", async (e) => ({ ...e, pageModelSha256s: withPage(await modelHashes(), 2) }), "page-model"],
    ["a page's pixels", (e) => ({ ...e, pageSha256s: withPage(e.pageSha256s, 6) }), "page-pixels"],
    ["the PDF alone", (e) => ({ ...e, pdfSha256: zero }), "pdf"],
    // More than one cause: the first in causal order is named.
    ["a changed snapshot and so its input hash", (e) => ({ ...e, expectedSnapshotHash: snapshotHash() }), "snapshot", otherSnapshot],
    ["the input hash and the engine", (e) => ({ ...e, inputHash: zero, engineVersion: "2.0.0-old" }), "input-hash"],
    ["the engine and a font", (e) => ({ ...e, engineVersion: "2.0.0-old", fontHashes: { ...e.fontHashes, "B.ttf": "z" } }), "engine"],
    ["the renderer and a font", (e) => ({ ...e, rendererVersion: "typst@0.14.0", fontHashes: { ...e.fontHashes, "page.typ": "z" } }), "renderer"],
    ["the page count, a page and the PDF", (e) => ({ ...e, pdfSha256: zero, pageSha256s: [...withPage(e.pageSha256s, 1), zero] }), "page-count"],
    ["a later page model, an earlier page's pixels and the PDF", async (e) => ({ ...e, pdfSha256: zero, pageModelSha256s: withPage(await modelHashes(), 6), pageSha256s: withPage(e.pageSha256s, 1) }), "page-model"],
    ["a page's pixels and the PDF", (e) => ({ ...e, pdfSha256: zero, pageSha256s: withPage(e.pageSha256s, 3) }), "page-pixels"],
  ];

  it.each(cases)("names %s", async (_case, change, kind, input = () => saved, stop) => {
    const renderer = fakeRenderer(stop ? { render: () => { throw new RenderError(stop); } } : {});
    const result = await replayBook(input(), await change(expected), renderer);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.firstDifference.kind).toBe(kind);
    expect(result.differences.join("\n")).toContain(result.firstDifference.message);
    const built = ["build", "page-count", "page-model", "page-pixels", "pdf"].includes(kind);
    expect(renderer.drawn.render).toHaveLength(built ? 1 : 0);
  });

  it("names the page of a changed model or pixels, and passes with the right snapshot hash and page models", async () => {
    const pixels = await replayBook(saved, { ...expected, pageSha256s: withPage(expected.pageSha256s, 6) }, fakeRenderer());
    expect(!pixels.ok && pixels.firstDifference.details?.page).toBe(7);
    const model = await replayBook(saved, { ...expected, pageModelSha256s: withPage(await modelHashes(), 2) }, fakeRenderer());
    expect(!model.ok && model.firstDifference).toMatchObject({ kind: "page-model", details: { page: 3, expected: zero } });
    const same = await replayBook(saved, { ...expected, expectedSnapshotHash: snapshotHash(), pageModelSha256s: await modelHashes() }, fakeRenderer());
    expect(same).toMatchObject({ ok: true, pages: 8 });
  });

  it("names the snapshot before the input hash and still lists both", async () => {
    const result = await replayBook(otherSnapshot(), { ...expected, expectedSnapshotHash: snapshotHash() }, fakeRenderer());
    expect(!result.ok && result.differences).toEqual([expect.stringMatching(/^the snapshot differs: the book has [0-9a-f]{64}, the saved input gives [0-9a-f]{64} \(another-snapshot\)$/), expect.stringMatching(/^the input hash differs/)]);
  });

  it("refuses malformed expected replay data (missing pageSha256s or mismatched pageModelSha256s length) without throwing", async () => {
    const emptyModels = await replayBook(saved, { ...expected, pageModelSha256s: [] }, fakeRenderer());
    expect(emptyModels).toMatchObject({ ok: false, firstDifference: { kind: "input-format", message: expect.stringMatching(/pageModelSha256s has 0 entries/) } });
    const extraModel = await replayBook(saved, { ...expected, pageModelSha256s: [...(await modelHashes()), zero] }, fakeRenderer());
    expect(extraModel).toMatchObject({ ok: false, firstDifference: { kind: "input-format", message: expect.stringMatching(/pageModelSha256s has 9 entries/) } });
    const missingPages = await replayBook(saved, { ...expected, pageSha256s: undefined as unknown as string[] }, fakeRenderer());
    expect(missingPages).toMatchObject({ ok: false, firstDifference: { kind: "input-format", message: expect.stringMatching(/pageSha256s/) } });
  });
});

// A book the native publisher made has proof-only sides with sealed recipe IDs. Its replay reads them as the book was made,
// with the same hashes; planning or building a new book still refuses them.
describe("a book of the native publisher", () => {
  // The invented book has 10 pages, so with its cover it is not a whole printed book: it is saved and replayed as a part.
  const native = nativeSavedInput();
  const saved = { ...native.saved, checks: PART_OF_BOOK } as unknown as typeof native.saved;
  const replayOf = async (input: unknown) => {
    const renderer = fakeRenderer();
    const built = await buildBook({ snapshot: saved.snapshot, book: saved.book }, renderer, PART_OF_BOOK, SHAPES, STORED_BOOK);
    if (built.status !== "built") throw new Error(built.problems.join("\n"));
    const expected: ReplayExpected = {
      inputHash: native.inputHash, engineVersion: ENGINE_VERSION, rendererVersion: rendererVersion(renderer.identity), fontHashes: fontHashes(renderer.identity),
      pdfSha256: sha256(built.pdf), pageSha256s: built.pages.map((p) => sha256(p.image)), expectedSnapshotHash: native.snapshotHash,
      pageModelSha256s: built.pages.map((p) => sha256(canonicalJson(p.model))),
    };
    return replayBook(input, expected, fakeRenderer());
  };

  it("replays byte for byte, with the snapshot and input hashes of its book row", async () => {
    const plan = planStoredBook(saved);
    expect(plan.ok && [plan.snapshot.hash, plan.inputHash]).toEqual([native.snapshotHash, native.inputHash]);
    expect(await replayOf(saved)).toMatchObject({ ok: true, pages: 10 });
  });

  it("still refuses another unknown field on a sealed side, and a changed recipe ID as another snapshot", async () => {
    const extra = await replayOf(withFirstFront(saved, (front) => ({ ...front, proofNote: "invented" })));
    expect(!extra.ok && extra.firstDifference.kind).toBe("plan");
    expect(!extra.ok && extra.differences.join("\n")).toMatch(/unknown field "proofNote"/);
    const recipe = await replayOf(withFirstFront(saved, (front) => ({ ...front, presentationRecipeId: "0".repeat(64) })));
    expect(!recipe.ok && recipe.firstDifference.kind).toBe("snapshot");
  });

  it("is refused by planning and building a new book", async () => {
    const plan = planBook({ snapshot: saved.snapshot, book: saved.book });
    expect(!plan.ok && plan.problems.join("\n")).toMatch(/unknown field "proofOnly"/);
    const built = await buildBook({ snapshot: saved.snapshot, book: saved.book }, fakeRenderer(), PART_OF_BOOK);
    expect(built.status === "failed" && built.problems.join("\n")).toMatch(/unknown field "proofOnly"/);
  });
});
