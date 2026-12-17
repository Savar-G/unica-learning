import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ENGINE_VERSION, tokenText, type Answer, type Face, type PageModel, type Region } from "../contract";
import rawBook from "../fixtures/book.json";
import rawSnapshot from "../fixtures/snapshot.json";
import inventedBookFixture from "../fixtures/book-invented-topic.json";
import inventedSnapshotFixture from "../fixtures/snapshot-invented-topic.json";
import placesSnapshot from "../fixtures/snapshot-place-value.json";
import placesBook from "../fixtures/book-place-value.json";
import { repeatFindings } from "../checks/repeat-rule";
import { rowMembership } from "../checks/membership";
import { canonicalJson, sha256 } from "../hash";
import { identityFreeFactsSnapshot } from "../testing/identity-free-facts";
import factsBookFixture from "../fixtures/book-facts.json";
import { checkImages } from "../checks/images";
import { validateSnapshot } from "../bank/snapshot";
import { historyFromBooks, planNextBook } from "../assemble/plan-book";
import { levelOrder, position, type SheetResultRecord } from "../assemble/position";
import { sheetResult, type ItemMark } from "../results/sheet-results";
import { openRenderer } from "../render/typst";
import { RenderError, type Renderer, type Rendering } from "../renderer";
import { SHAPES, shapeLibrary, type Shape } from "../shapes";
import { questionKey, wholeNumber } from "../shapes/shape";
import { bookExposure, historyKey, type BookHistory } from "./book-history";
import { chooseQuestions, type AskedRow } from "./row-questions";
import { pagesPdf } from "../testing/fake-pdf";
import { fakeRenderer } from "../testing/fake-renderer";
import { drawPage, paint, pagePng, toPng } from "../testing/raster";
import { goldenInput, SYNTHETIC_LEVELS } from "../testing/golden-books";
import { inventedStoryOpener, shortFactsInput, stackOf } from "../testing/sample";
import type { StoryQuestion } from "../shapes/story";
import { skipTypstTests, testAssets } from "../testing/typst";
import { drawnRowProblems, fitDrawnRows, ROW_FIT, rowTargets } from "../layout/row-fit";
import { placeTexts } from "../checks/texts";
import { STACK_DIGIT_PITCH } from "../type-roles";
import { buildBook, PART_OF_BOOK, planBook, wholeBook, type BuiltBook } from "./build-book";

/** The facts fixture with in-order tables past × 1 (rule: no identity exercises in a new book). */
const factsSnapshotFixture = identityFreeFactsSnapshot();

// A hook between the layout and the checks: the layout of the engine makes no wrong page, and one must still stop a book.
const layout = vi.hoisted(() => ({ change: (pages: PageModel[]) => pages }));
vi.mock("../layout/build-pages", async (original) => {
  const real = await original<typeof import("../layout/build-pages")>();
  return { ...real, buildPages: (sheets: Parameters<typeof real.buildPages>[0]) => { const r = real.buildPages(sheets); return r.ok ? { ...r, pages: layout.change(r.pages) } : r; } };
});
beforeEach(() => { layout.change = (pages) => pages; });

type Input = { snapshot: typeof rawSnapshot; book: typeof rawBook };
const input = (change: (i: Input) => unknown = () => {}): Input => {
  const i = structuredClone({ snapshot: rawSnapshot, book: rawBook });
  change(i);
  return i;
};
const put = (target: object, key: string, value: unknown) => { Reflect.set(target, key, value); };

const IDENTITY = fakeRenderer().identity;
/** A renderer that draws exactly the model. `drawn` are the books that it drew. */
function fake(change: Partial<Renderer> = {}): Renderer & { drawn: PageModel[][] } {
  const fake = fakeRenderer();
  return { ...fake, ...change, drawn: fake.drawn.render };
}

async function built(i: Input, renderer: Renderer = fake()): Promise<BuiltBook> {
  const result = await buildBook(i, renderer, PART_OF_BOOK);
  if (result.status !== "built") throw new Error(result.problems.join("\n"));
  return result;
}

// The selection tests below choose questions by the child's history, with times tables through × 1 and rows that run out
// of questions across sheets. A new book skips × 1 and prints each exercise once across the book (.design/decisions.md,
// "Rules for every workbook, every level (2026-12-13)"), so the rows these controls need exist only in historical books,
// which the same selection still rebuilds. The new-book rules have their own tests in checks/content-rules.test.ts.
const HISTORICAL = { legacyContent: true } as const;
const planHistorical = (input: Parameters<typeof planBook>[0]) => planBook(input, undefined, undefined, HISTORICAL);
async function builtHistorical(i: Input, renderer: Renderer = fake()): Promise<BuiltBook> {
  const result = await buildBook(i, renderer, PART_OF_BOOK, undefined, HISTORICAL);
  if (result.status !== "built") throw new Error(result.problems.join("\n"));
  return result;
}

/** The book of the plain input, built one time for all the tests that compare with it. */
let plainBook: Promise<BuiltBook> | undefined;
const plain = () => (plainBook ??= built(input()));
/** A book whose bytes are hashes, because a list of bytes takes long to compare. */
const hashed = (book: BuiltBook) => ({ ...book, pdf: sha256(book.pdf), pages: book.pages.map((p) => ({ ...p, image: sha256(p.image) })) });

it("uses the last eligible numbers across sheets, then the least recent number after exhaustion", async () => {
  const limits = { ...placesSnapshot.sheets[1].front.rows[0].limits, zeroInOnes: "allowed", number: { min: 100, max: 999 } };
  const front = { ...placesSnapshot.sheets[1].front, rows: [{ id: "numbers", shape: "place.value", items: 1, limits }] };
  const back = { ...front, rows: [{ ...front.rows[0], id: "one-number", limits: { ...limits, number: { min: 101, max: 101 } } }] };
  const snapshot = { ...placesSnapshot, sheets: placesSnapshot.sheets.map((sheet) => ({ ...sheet, front, back })) };
  const build = async (history: ReturnType<typeof historyFromBooks>) => {
    const result = await buildBook({ snapshot, book: { ...placesBook, history } }, fake(), PART_OF_BOOK, undefined, HISTORICAL);
    if (result.status !== "built") throw new Error(result.problems.join("\n"));
    return result;
  };
  const point = (number: number) => ({ shape: "place.value", key: canonicalJson({ number }) });
  const target = 961;
  const other = 583;
  const pool = Array.from({ length: 900 }, (_, i) => i + 100).filter((n) => n !== target && n !== other).map(point);
  const history = { childId: placesBook.childId, books: [{ bookId: "old", items: pool }], lastAttempts: [], seenPhrasings: [] };
  const first = await build(history);
  const fronts = (book: BuiltBook) => book.items.filter((i) => i.side === "front").map((i) => i.question);
  expect(fronts(first)).toEqual(expect.arrayContaining([{ number: target }, { number: other }]));
  expect(first.items.filter((i) => i.side === "back").map((i) => i.question)).toEqual([{ number: 101 }, { number: 101 }]);
  expect(hashed(await build(history))).toEqual(hashed(first));

  const exhausted = { ...history, books: [
    { bookId: "oldest", items: [point(target)] },
    { bookId: "newer", items: [point(other)] },
    { bookId: "latest", items: pool },
  ] };
  expect(fronts(await build(exhausted))).toEqual([{ number: target }, { number: other }]);
  const legacy = { books: exhausted.books, lastAttempts: [], seenPhrasings: [] };
  expect(fronts(await build(legacy))).toEqual([{ number: target }, { number: target }]);
  expect(planHistorical({ snapshot, book: { ...placesBook, history: { ...history, childId: "a-sibling" } } }))
    .toEqual({ ok: false, problems: ["The book: the history belongs to another child."] });
});

it.each([1, 4])("repeats an exhausted fact row of %i with a legal swap or a different order", async (count) => {
  const source = input(({ snapshot }) => {
    const { front, back } = snapshot.sheets[0];
    const limits = { tables: [5, 7], second: { min: 5, max: 7 }, result: { min: 35, max: 35 }, order: "mixed" };
    if (count === 4) Object.assign(limits, { tables: [5, 6], second: { min: 5, max: 6 }, result: { min: 25, max: 36 } });
    put(front, "template", "facts-2x10");
    put(front, "rows", [{ id: "multiply", shape: "fact.mul", items: count, limits }]);
    put(back, "template", "facts-2x10");
    put(back, "rows", [{ id: "subtract", shape: "fact.sub", items: 1, limits: { tables: [7], second: { min: 2, max: 2 }, result: { min: 5, max: 5 }, order: "mixed" } }]);
  });
  const first = await builtHistorical(source);
  const history = { childId: source.book.childId, ...historyFromBooks([first]) };
  if (count === 1) {
    const { a, b } = first.items[0].question as { a: number; b: number };
    history.books[0].items.push({ shape: "fact.mul", key: canonicalJson({ a: b, b: a }) });
  }
  const repeat = await buildBook({
    ...source, book: { ...source.book, bookId: "repeat-facts", sheets: source.book.sheets.map((s) => ({ ...s, attempt: 2 })), history },
  }, fake(), PART_OF_BOOK, undefined, HISTORICAL);
  if (repeat.status !== "built") throw new Error(repeat.problems.join("\n"));
  const prior = first.items.filter((i) => i.side === "front").map((i) => i.question);
  const now = repeat.items.filter((i) => i.side === "front").map((i) => i.question);
  expect(now).not.toEqual(prior);
  if (count === 1) {
    const { a, b } = prior[0] as { a: number; b: number };
    expect(now).toEqual([{ a: b, b: a }]);
  } else {
    expect(new Set(now.map(canonicalJson))).toEqual(new Set(prior.map(canonicalJson)));
  }
  expect(repeat.items.at(-1)?.question).toEqual({ a: 7, b: 2 });
  expect(repeat.items.at(-1)?.answer.parts[0].value).toBe("5");
});

it("uses the only unused fact on the next sheet before reusing any", async () => {
  const source = input(({ snapshot, book }) => {
    const [sheet] = snapshot.sheets;
    const limits = { tables: [5], second: { min: 1, max: 6 }, result: { min: 5, max: 30 }, order: "mixed" };
    put(sheet.front, "template", "facts-2x10");
    put(sheet.front, "rows", [{ id: "facts", shape: "fact.mul", items: 5, limits }]);
    const second = { ...sheet, id: "more-facts", firstPage: sheet.firstPage + 2 };
    snapshot.sheets.push(second);
    snapshot.topics[0].sheets.push(second.id);
    book.sheets.push({ sheetId: second.id, attempt: 1, qr: { front: "more-facts-front", back: "more-facts-back" } });
    put(book, "history", { childId: book.childId, books: [], lastAttempts: [], seenPhrasings: [] });
  });
  const book = await builtHistorical(source);
  const [front, next] = source.book.sheets.map(({ sheetId }) => book.items.filter((i) => i.sheetId === sheetId && i.side === "front").map((i) => (i.question as { b: number }).b));
  expect(new Set(front).size).toBe(5);
  expect(new Set(next).size).toBe(5);
  expect([...new Set([...front, ...next])].sort()).toEqual([1, 2, 3, 4, 5, 6]);
});

it("uses the ordered run with an unseen fact even if its other fact is more recent", async () => {
  const source = input(({ snapshot, book }) => {
    const { front } = snapshot.sheets[0];
    put(front, "template", "facts-2x10");
    put(front, "rows", [{
      id: "ordered", shape: "fact.mul", items: 2,
      limits: { tables: [3, 6], second: { min: 1, max: 2 }, result: { min: 0, max: 100 }, order: "up" },
    }]);
    const fact = (a: number, b: number) => ({ shape: "fact.mul", key: canonicalJson({ a, b }) });
    put(book, "history", {
      childId: book.childId, lastAttempts: [], seenPhrasings: [],
      books: [
        { bookId: "old", items: [fact(3, 1), fact(3, 2)] },
        { bookId: "middle", items: [fact(9, 1)] },
        { bookId: "latest", items: [fact(6, 1)] },
      ],
    });
  });
  const book = await builtHistorical(source);
  expect(book.items.filter((i) => i.side === "front").map((i) => i.question)).toEqual([{ a: 6, b: 1 }, { a: 6, b: 2 }]);
});

describe("a good input", () => {
  it("gives the pages, the answers and the record of what made them", async () => {
    const book = await built(input());
    expect(book.pages.map((p) => [p.model.page, p.model.side])).toEqual([[381, "front"], [382, "back"]]);
    expect(book.items).toHaveLength(16);
    for (const { face, answer, steps, shape, shapeVersion } of book.items) {
      const { top, bottom } = stackOf({ face });
      const value = String(Number(top) * Number(bottom));
      expect(answer).toEqual({ parts: [{ name: "answer", kind: "whole-number", value }] });
      expect(steps.at(-1)).toEqual({ text: value, marks: [] });
      expect(shapeVersion).toBe(SHAPES.get(shape)?.version);
    }
    expect(book.record).toMatchObject({ bookId: "example-book", engine: ENGINE_VERSION, ...IDENTITY, snapshot: { id: "invented-level-3-v1" } });
    expect(book.record.snapshot.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(book.record.inputHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("has no notice, and a book with a repeat is built and names its rows", async () => {
    expect((await plain()).notices).toEqual([]);
    const limits = { tables: [3], second: { min: 1, max: 2 }, result: { min: 0, max: 100 }, order: "mixed" };
    const repeats = input((i) => { for (const side of [i.snapshot.sheets[0].front, i.snapshot.sheets[0].back]) { put(side, "template", "facts-2x10"); put(side, "rows", [{ id: side === i.snapshot.sheets[0].front ? "one" : "two", shape: "fact.mul", items: 2, limits }]); } });
    expect((await built(repeats)).notices).toEqual(['Sheet "column-multiplication-1", back side, row "two": 2 questions are on the front side too.']);
  });

  it("passes shapeVersion to items without changing layout or solving", async () => {
    const mul = SHAPES.get("mul.column");
    if (!mul) throw new Error("no shape");
    const one = await plain();
    const result = await buildBook(input(), fake(), PART_OF_BOOK, shapeLibrary([{ ...mul, version: mul.version + 1 }]));
    if (result.status !== "built") throw new Error(result.problems.join("\n"));
    expect(result.items.every((i) => i.shapeVersion === mul.version + 1)).toBe(true);
    const [before, after] = [hashed(one), hashed(result)];
    expect([after.pages, after.positions, after.pdf]).toEqual([before.pages, before.positions, before.pdf]);
  });

  it("does not change its input, and the same input gives the same book", async () => {
    const i = input();
    const before = structuredClone(i);
    const [one, two] = [await built(i), await plain()];
    expect(i).toEqual(before);
    expect(hashed(two)).toEqual(hashed(one));
  });

  it("records the input that it read, also when the caller changes it during the drawing", async () => {
    const i = input();
    const good = fake();
    const during = await built(i, fake({ render: async (pages) => { put(i.book, "childId", "other-child"); put(i.snapshot, "id", "other"); return good.render(pages); } }));
    expect(hashed(during)).toEqual(hashed(await plain()));
  });

  it("is the same book when a sheet says that it does not start a day, and has a time log on its front page when it does", async () => {
    // The drawing is made from the page models alone, so the same models are the same book.
    const one = await plain();
    const [two, three] = [false, true].map((startsDay) => planBook(input((i) => put(i.book.sheets[0], "startsDay", startsDay))));
    if (!two.ok || !three.ok) throw new Error("no plan");
    expect(two.pages).toEqual(one.pages.map((p) => p.model));
    expect(one.pages.map((p) => p.model.captures)).toEqual([[], []]);
    expect(three.pages.map((p) => p.captures.map((c) => c.kind))).toEqual([["time-log"], []]);
    expect(three.pages[1]).toEqual(one.pages[1].model);
    expect(three.items).toEqual(one.items);
  });

  // Rules for every workbook, every level (2026-12-13): work the first appearance in the same form, with unused operands.
  // Level 3 keeps the existing publisher's behaviour ("Level 3 publisher scope", 2026-12-14), so this runs on Level 4.
  it("works the first bar model of a Level 4 bank with four practice questions on that side", () => {
    const book = { ...inventedBookFixture, sheets: [inventedBookFixture.sheets[1]] };
    const snapshot = inventedStoryOpener();
    Object.assign(snapshot, { level: { id: "level-4", name: "4", contentRules: "source-content-v1" } });
    for (const topic of snapshot.topics) topic.code = topic.code.replace(/^3-/, "4-");
    const planned = planBook({ snapshot, book });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const [front] = planned.pages;
    expect(front.workedSolutionForms).toContain("figure.bar");
    expect(front.regions.filter(region => region.role === "slot")).toHaveLength(4);
    const solution = front.regions.find(region => region.role === "example")!;
    expect(solution.ink.filter(ink => ink.kind === "outline").length).toBeGreaterThan(2);
    const figureItems = planned.items.filter(item => item.side === "front");
    const texts = solution.ink.flatMap(ink => ink.kind === "text" ? [ink.text] : []);
    for (const item of figureItems) expect(texts).not.toContain(item.answer.parts[0].value);
  });

  it("puts a time log on the front of a figure sheet when it starts a day, and ignores inherited startsDay", () => {
    const book = structuredClone(inventedBookFixture);
    book.sheets[1].startsDay = true;
    const planned = planBook({ snapshot: inventedStoryOpener(), book });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    expect(planned.pages.map((p) => p.captures.map((c) => c.kind))).toEqual([["time-log"], [], ["time-log"], [], ["time-log"], []]);

    Object.defineProperty(Object.prototype, "startsDay", { value: true, configurable: true, writable: true });
    try {
      const without = planBook(input());
      if (!without.ok) throw new Error(without.problems.join("\n"));
      expect(without.pages.map((p) => p.captures)).toEqual([[], []]);
    } finally {
      Reflect.deleteProperty(Object.prototype, "startsDay");
    }
  });

  it.each<[string, (i: Input) => unknown]>([
    ["child", (i) => put(i.book, "childId", "other-child")],
    ["attempt", (i) => put(i.book.sheets[0], "attempt", 2)],
    ["QR text", (i) => put(i.book.sheets[0].qr, "front", "https://unicalearning.com/tutor/p/other")],
    ["instruction", (i) => put(i.snapshot.sheets[0].front, "instruction", "Multiply.")],
  ])("gives another book and another input hash for another %s", async (_name, change) => {
    const [one, two] = [await plain(), await built(input(change))];
    expect(two.pdf).not.toEqual(one.pdf);
    expect(two.record.inputHash).not.toBe(one.record.inputHash);
  });
});

describe("a build stops, draws nothing and says why", () => {
  it.each<[string, (i: Input) => unknown, string]>([
    ["a bad snapshot", (i) => put(i.snapshot.sheets[0].front, "rows", []), 'Sheet "column-multiplication-1", front side: rows must have at least 1 entry.'],
    // A new book never takes a side the native publisher sealed; only the admin cover of a stored book reads one.
    ["a proof-only side in a new book", (i) => put(i.snapshot.sheets[0].back, "proofOnly", true), 'Sheet "column-multiplication-1", back side: unknown field "proofOnly".'],
    ["no child", (i) => put(i.book, "childId", ""), "The book: childId must use only letters, digits and dashes."],
    ["a child of the wrong type", (i) => put(i.book, "childId", 7), "The book: childId must use only letters, digits and dashes."],
    ["no book id", (i) => put(i.book, "bookId", " "), "The book: bookId must use only letters, digits and dashes."],
    ["no sheet", (i) => put(i.book, "sheets", []), "The book: sheets must have at least 1 entry."],
    ["a sheet that the snapshot does not hold", (i) => put(i.book.sheets[0], "sheetId", "gone"), 'The book, sheet 1: the snapshot has no sheet "gone".'],
    ["attempt 0", (i) => put(i.book.sheets[0], "attempt", 0), "The book, sheet 1: attempt must be a whole number, 1 or more."],
    ["the same sheet and attempt twice", (i) => i.book.sheets.push({ ...structuredClone(i.book.sheets[0]), qr: { front: "a", back: "b" } }), 'The book: the sheet and attempt "column-multiplication-1, attempt 1" is used more than once.'],
    ["one QR text on both sides", (i) => put(i.book.sheets[0].qr, "back", i.book.sheets[0].qr.front), 'The book: the QR text "https://unicalearning.com/tutor/p/example-front-381" is used more than once.'],
    ["no QR text", (i) => put(i.book.sheets[0].qr, "back", ""), "The book, sheet 1: the QR text of the back must be printable text with no space."],
    ["an unknown field", (i) => put(i.book, "made", "today"), 'The book: unknown field "made".'],
    ["a sheet that starts a day with a word", (i) => put(i.book.sheets[0], "startsDay", "yes"), "The book, sheet 1: startsDay must be true or false."],
    ["a sheet that starts a day with a number", (i) => put(i.book.sheets[0], "startsDay", 1), "The book, sheet 1: startsDay must be true or false."],
    ["a sheet that starts a day with nothing", (i) => put(i.book.sheets[0], "startsDay", null), "The book, sheet 1: startsDay must be true or false."],
    ["an inherited child", (i) => { Reflect.deleteProperty(i.book, "childId"); Object.setPrototypeOf(i.book, { childId: "other-child" }); }, "The book: this must be a plain object."],
    ["an inherited QR text", (i) => { Reflect.deleteProperty(i.book.sheets[0].qr, "front"); Object.setPrototypeOf(i.book.sheets[0].qr, { front: "x" }); }, "The book, sheets[0].qr: this must be a plain object."],
    ["a computed child", (i) => { Object.defineProperty(i.book, "childId", { get: () => "child", enumerable: true }); }, "The book, childId: this must be a plain value."],
  ])("%s", async (_name, change, problem) => {
    const renderer = fake();
    const result = await buildBook(input(change), renderer, PART_OF_BOOK);
    expect(result).toEqual({ status: "failed", problems: expect.arrayContaining([problem]) });
    expect(renderer.drawn).toEqual([]);
  });

  it("a QR text that is too long to scan, with the sheet, page and QR slot of the layout check", async () => {
    const renderer = fake();
    const result = await buildBook(input((i) => put(i.book.sheets[0].qr, "back", "x".repeat(100))), renderer, PART_OF_BOOK);
    const message = "the QR code for a text of 100 characters needs squares that are too small to scan.";
    expect(result).toEqual({
      status: "failed",
      problems: [`Layout check, sheet "column-multiplication-1", page 382, slot "qr": ${message}`],
      findings: [{ check: "layout", rule: "fit", sheet: "column-multiplication-1", page: 382, slot: "qr", message }],
    });
    expect(renderer.drawn).toEqual([]);
  });

  it("a question outside the limits of its frozen row, whose two computations agree (44 × 2 in a row up to 43)", async () => {
    const mul = SHAPES.get("mul.column");
    if (!mul) throw new Error("no shape");
    let calls = 0;
    const shape: Shape = { ...mul, generate: (l, seed) => (calls++ === 0 ? { question: { a: 44, b: 2 }, answer: wholeNumber(88) } : mul.generate(l, seed)) };
    const renderer = fake();
    const result = await buildBook(input(), renderer, PART_OF_BOOK, shapeLibrary([shape]));
    if (result.status !== "failed") throw new Error("the book was built");
    const finding = result.findings?.find((f) => f.rule === "snapshot-item");
    expect(finding).toMatchObject({ check: "source", sheet: "column-multiplication-1", page: 381, slot: expect.stringMatching(/^slot-\d+$/) });
    expect(finding?.message).toMatch(/^question \d+ \(\{"a":44,"b":2\}\) is not a question of the snapshot row "column-multiplication-1\/front\/no-carry" \(shape "mul.column" version 2\)$/);
    expect(result.problems).toContain(`Source check, sheet "column-multiplication-1", page 381, slot "${finding?.slot}": ${finding?.message}.`);
    expect(renderer.drawn).toHaveLength(1);
  });

  it("two computations of an answer that disagree", async () => {
    const mul = SHAPES.get("mul.column");
    if (!mul) throw new Error("no shape");
    const renderer = fake();
    const result = await buildBook(input(), renderer, PART_OF_BOOK, shapeLibrary([{ ...mul, solveAgain: (rows) => { const r = mul.solveAgain(rows); return r && { ...r, answer: wholeNumber(7) }; } }]));
    if (result.status !== "failed") throw new Error("the book was built");
    // Stopped before the drawing, with the place of the question: the source check, its sheet, page and slot.
    expect(result.findings?.[0]).toMatchObject({ check: "source", rule: "answer-twice", sheet: "column-multiplication-1", page: 381, slot: "slot-1" });
    expect(result.problems[0]).toMatch(/^Source check, sheet "column-multiplication-1", page 381, slot "slot-1": question 1 .* by one computation and "7" by another\.$/);
    expect(renderer.drawn).toEqual([]);
  });

  it.each<[string, unknown, RegExp]>([
    ["an empty value", { name: "answer", kind: "whole-number", value: "" }, /the part "answer" has the value "", which is no whole-number\.$/],
    ["a part that is nothing", null, /has a part that is not a name, a kind and a value\.$/],
    ["a name that marking does not know", { name: "total", kind: "whole-number", value: "72" }, /the name "total", which is not known\.$/],
  ])("an answer with %s in both computations, before the layout reads it", async (_name, part, problem) => {
    const mul = SHAPES.get("mul.column");
    if (!mul) throw new Error("no shape");
    const bad = <T extends { answer: Answer }>(item: T): T => ({ ...item, answer: { parts: [part as Answer["parts"][number]] } });
    const renderer = fake();
    const shape: Shape = { ...mul, generate: (l, seed) => bad(mul.generate(l, seed)), solveAgain: (rows) => { const r = mul.solveAgain(rows); return r && bad(r); } };
    const result = await buildBook(input(), renderer, PART_OF_BOOK, shapeLibrary([shape]));
    if (result.status !== "failed") throw new Error("the book was built");
    // Each one names the source check, the sheet, the page and the slot of its question, before a page is made.
    expect(result.findings).toHaveLength(16);
    expect(result.findings?.[0]).toMatchObject({ check: "source", rule: "answer-form", sheet: "column-multiplication-1", page: 381, slot: "slot-1" });
    expect(result.findings?.at(-1)).toMatchObject({ page: 382, slot: "slot-8" });
    expect(result.problems).toHaveLength(16);
    expect(result.problems[0]).toMatch(/^Source check, sheet "column-multiplication-1", page 381, slot "slot-1": question 1: the answer /);
    for (const text of result.problems) expect(text).toMatch(problem);
    expect(renderer.drawn).toEqual([]);
  });

  it("a display function that prints another operand", async () => {
    const mul = SHAPES.get("mul.column");
    if (!mul) throw new Error("no shape");
    const renderer = fake();
    const result = await buildBook(input(), renderer, PART_OF_BOOK, shapeLibrary([{ ...mul, face: (q) => { const f = stackOf({ face: mul.face(q) }); return { ...f, bottom: f.bottom === "9" ? "8" : String(Number(f.bottom) + 1) }; } }]));
    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.problems[0]).toMatch(/question 1 .* by one computation and "\d+" by another\.$/);
    expect(renderer.drawn).toEqual([]);
  });

  it("a layout that puts two digits in each other's place, in a question and in its rows of ink alike", async () => {
    layout.change = (pages) => pages.map((page) => ({ ...page, regions: page.regions.map((r) => (r.role === "question" ? { ...r, ink: r.ink.map((ink, i) => (i < 2 ? { ...ink, rect: r.ink[1 - i].rect } : ink)) } : r)) }));
    const renderer = fake();
    const result = await buildBook(input(), renderer, PART_OF_BOOK);
    expect(result.status).toBe("failed");
    expect(renderer.drawn).toEqual([]);
  });

  it("a page that breaks a layout rule", async () => {
    layout.change = (pages) => pages.map((p) => ({ ...p, regions: p.regions.filter((r) => r.role !== "qr") }));
    const renderer = fake();
    expect(await buildBook(input(), renderer, PART_OF_BOOK)).toEqual({
      status: "failed",
      problems: ['Layout check, sheet "column-multiplication-1", page 381, slot "page": there must be one qr, not 0.', 'Layout check, sheet "column-multiplication-1", page 382, slot "page": there must be one qr, not 0.'],
      findings: [381, 382].map((page) => ({ check: "layout", rule: "page-rule", sheet: "column-multiplication-1", page, slot: "page", message: "there must be one qr, not 0." })),
    });
    expect(renderer.drawn).toEqual([]);
  });

  it("a front page that starts a day whose time log disappears, or one that does not start a day that gains one", async () => {
    const goodWithLog = planBook(input((i) => put(i.book.sheets[0], "startsDay", true)));
    if (!goodWithLog.ok) throw new Error("no plan");
    const [frontWithLog] = goodWithLog.pages;
    const captureRegion = frontWithLog.regions.find((r) => r.role === "capture")!;
    // The heading line of the first page of a day ends before its time field; on other pages it runs across the page.
    const plain = planBook(input());
    if (!plain.ok) throw new Error("no plan");
    const headingOf = (page: PageModel) => structuredClone(page.regions.find((r) => r.role === "heading")!);
    const withHeading = (page: PageModel, heading: Region) => page.regions.map((r) => (r.role === "heading" ? heading : r));

    layout.change = (pages) => pages.map((p, i) => ({ ...p, captures: [], regions: (i === 0 ? withHeading(p, headingOf(plain.pages[0])) : p.regions).filter((r) => r.role !== "capture") }));
    const renderer = fake();
    expect(await buildBook(input((i) => put(i.book.sheets[0], "startsDay", true)), renderer, PART_OF_BOOK)).toEqual({
      status: "failed",
      problems: ['Level check, sheet "column-multiplication-1", page 381, slot "page": the first page of a day has no time log.'],
      findings: [{ check: "level", rule: "day-start", sheet: "column-multiplication-1", page: 381, slot: "page", message: "the first page of a day has no time log" }],
    });
    expect(renderer.drawn).toEqual([]);

    layout.change = (pages) => pages.map((p, i) => (i === 0 ? { ...p, captures: structuredClone(frontWithLog.captures), regions: [...withHeading(p, headingOf(frontWithLog)), structuredClone(captureRegion)] } : p));
    expect(await buildBook(input(), renderer, PART_OF_BOOK)).toEqual({
      status: "failed",
      problems: ['Level check, sheet "column-multiplication-1", page 381, slot "time-log": a page that does not start a day has a time log.'],
      findings: [{ check: "level", rule: "day-start", sheet: "column-multiplication-1", page: 381, slot: "time-log", message: "a page that does not start a day has a time log" }],
    });
    expect(renderer.drawn).toEqual([]);
  });

  it("a typesetter that puts a rectangle in another place", async () => {
    const good = fake();
    const renderer = fake({ render: async (pages) => { const out = await good.render(pages); out.positions[0] = { ...out.positions[0], rect: { ...out.positions[0].rect, x: 0 } }; return out; } });
    const result = await buildBook(input(), renderer, PART_OF_BOOK);
    expect(result).toMatchObject({ status: "failed", problems: [expect.stringMatching(/^Layout check, sheet "column-multiplication-1", page 381, slot "heading": ".*heading" is at \(0, .* and the model puts it at/)] });
  });

  it("a typesetter that prints another number", async () => {
    const good = fake();
    const renderer = fake({ render: async (pages) => { const out = await good.render(pages); out.texts[3] = { ...out.texts[3], text: "77" }; return out; } });
    const result = await buildBook(input(), renderer, PART_OF_BOOK);
    expect(result).toMatchObject({ status: "failed", problems: expect.arrayContaining([expect.stringMatching(/^Layout check, sheet "column-multiplication-1", page 381, slot "[a-z]+-\d+": .*the typesetter drew "77"/)]) });
  });

  type Change = (out: Rendering, pages: readonly PageModel[]) => unknown;
  const BOOK = 'Layout check, sheet "none", page none, slot "none": ';
  const at = (page: number, slot: string) => `Layout check, sheet "column-multiplication-1", page ${page}, slot "${slot}": `;
  const stops = async (change: Change) => {
    const good = fake();
    const result = await buildBook(input(), fake({ render: async (pages) => { const out = await good.render(pages); change(out, pages); return out; } }), PART_OF_BOOK);
    if (result.status !== "failed") throw new Error("the book was built");
    return result.problems;
  };
  const ONE_EACH = `${BOOK}The typesetter must give one image for each of the 2 pages`;
  it.each<[string, Change, string]>([
    ["no PDF", (o) => put(o, "pdf", undefined), `${BOOK}The typesetter gave no PDF.`],
    ["an empty PDF", (o) => put(o, "pdf", new Uint8Array()), `${BOOK}The typesetter gave no PDF.`],
    ["another file as the PDF", (o) => put(o, "pdf", o.images[0]), `${BOOK}The typesetter gave no PDF.`],
    ["no images", (o) => put(o, "images", undefined), `${ONE_EACH}, and it gave 0.`],
    ["an empty list of images", (o) => put(o, "images", []), `${ONE_EACH}, and it gave 0.`],
    ["an image too few", (o) => o.images.pop(), `${ONE_EACH}, and it gave 1.`],
    ["an image too many", (o) => o.images.push(o.images[0]), `${ONE_EACH}, and it gave 3.`],
    ["an empty image", (o) => put(o.images, "1", new Uint8Array()), `${at(382, "page")}The typesetter gave no image of page 382.`],
    ["a missing image", (o) => put(o.images, "0", undefined), `${at(381, "page")}The typesetter gave no image of page 381.`],
    ["an image that is text", (o) => put(o.images, "0", "page"), `${at(381, "page")}The typesetter gave no image of page 381.`],
    ["no positions", (o) => put(o, "positions", undefined), `${at(381, "page")}The typesetter gave no positions of page 381.`],
    ["no positions of one page", (o) => put(o, "positions", o.positions.filter((p) => p.sheet === 1)), `${at(382, "page")}The typesetter gave no positions of page 382.`],
    ["texts with no size", (o) => put(o.texts[0], "natural", undefined), `${BOOK}The typesetter gave a text with no size or place.`],
    ["texts with no line", (o) => put(o.texts[0], "start", { x: 1 }), `${BOOK}The typesetter gave a text with no size or place.`],
    ["a text that is nothing", (o) => put(o.texts, "0", null), `${BOOK}The typesetter gave a text with no size or place.`],
    ["no texts", (o) => put(o, "texts", undefined), `${at(381, "page")}The typesetter gave no texts of page 381.`],
  ])("a typesetter that gives %s", async (_name, change, problem) => {
    expect(await stops(change)).toContain(problem);
  });

  it.each<[string, Change, RegExp]>([
    ["a blank page", (o, pages) => put(o.images, "0", pagePng({ ...pages[0], regions: [] })), /^Layout check, sheet "column-multiplication-1", page 381, slot "qr": the image has no QR code that can be read in its box\.$/m],
    ["a page with no QR ink", (o, pages) => put(o.images, "1", pagePng({ ...pages[1], regions: pages[1].regions.filter((r) => r.role !== "qr") })), /^Layout check, sheet "column-multiplication-1", page 382, slot "qr": the image has no QR code that can be read in its box\.$/m],
    ["the images of two pages in each other's place", (o) => o.images.reverse(), /^Layout check, sheet "column-multiplication-1", page 381, slot "qr": .*QR code[^]*^Layout check, sheet "column-multiplication-1", page 382, slot "qr": .*QR code/m],
    ["a page with no printed text", (o, pages) => put(o.images, "0", pagePng({ ...pages[0], regions: pages[0].regions.map((r) => ({ ...r, ink: r.ink.filter((i) => i.kind !== "text") })) })), /^Layout check, sheet "column-multiplication-1", page 381, slot "heading": "heading" must print "3-20" and the image has no ink there\.$/m],
    ["a page with a black square in an answer area", (o, pages) => { const canvas = drawPage(pages[0]); paint(canvas, { x: 150, y: 190, w: 3, h: 3 }); put(o.images, "0", toPng(canvas)); }, /^Layout check, sheet "column-multiplication-1", page 381, slot "answer-1": the image has ink that the model does not have, at \(150, 190\) in "answer-1"\.$/m],
    ["bytes that are not an image", (o) => put(o.images, "0", new TextEncoder().encode("page")), /^Layout check, sheet "column-multiplication-1", page 381, slot "page": the page image cannot be read\.$/m],
  ])("a typesetter whose image is %s, with a good report", async (_name, change, problem) => {
    expect((await stops(change)).join("\n")).toMatch(problem);
  });

  it.each<[string, Change, RegExp]>([
    ["a text that does not fit its place", (o) => { Object.assign(o.texts[0].natural, { w: 500 }); }, /^Layout check, sheet "column-multiplication-1", page 381, slot "heading": the text "3-20" of "heading" is 500 points wide and its place is 37\.$/m],
    ["a digit in another place", (o) => { for (const at of [o.texts[7].start, o.texts[7].end]) at.x -= STACK_DIGIT_PITCH; }, /^Layout check, sheet "column-multiplication-1", page 381, slot "slot-1": question 1 must have "\d" of its line 2 in the ones, and it stands in the tens\.$/m],
    ["a PDF of other pages", (o, pages) => put(o, "pdf", pagesPdf([...pages].reverse())), /^Layout check, sheet "column-multiplication-1", page 381, slot "page": the PDF draws/m],
    ["a PDF that cannot be read", (o) => put(o, "pdf", new TextEncoder().encode("%PDF-1.7")), /^Layout check, sheet "none", page none, slot "none": The PDF cannot be read\.$/m],
  ])("a typesetter that gives %s", async (_name, change, problem) => {
    expect((await stops(change)).join("\n")).toMatch(problem);
  });

  it("a typesetter that fails", async () => {
    const renderer = fake({ render: async () => { throw new RenderError("Typst reported: a warning"); } });
    expect(await buildBook(input(), renderer, PART_OF_BOOK)).toEqual({ status: "failed", problems: ["Typst reported: a warning"] });
  });

  it("but a fault in the code itself is not hidden as a problem of the book", async () => {
    const renderer = fake({ render: async () => { throw new TypeError("a fault"); } });
    await expect(buildBook(input(), renderer, PART_OF_BOOK)).rejects.toThrow("a fault");
  });
});

describe("the three checks of each book", () => {
  const golden = () => goldenInput(SYNTHETIC_LEVELS[0], "weak");

  it("build a whole planned book with its pages a day to the same bytes as with no options", async () => {
    // A golden book is a saved historical book, replayed under its own content rules (golden-books replayOptions).
    const [whole, part] = [await buildBook(golden(), fake(), wholeBook(4), SHAPES, HISTORICAL), await buildBook(golden(), fake(), PART_OF_BOOK, SHAPES, HISTORICAL)];
    if (whole.status !== "built" || part.status !== "built") throw new Error("not built");
    expect(hashed(whole)).toEqual(hashed(part));
  });

  it("stop a whole book whose days do not have the pages a day set for it, and never give it as built", async () => {
    const render = vi.fn(async () => { throw new RenderError("the typesetter stopped"); });
    const result = await buildBook(golden(), fake({ render }), wholeBook(8), SHAPES, HISTORICAL);
    if (result.status !== "failed") throw new Error("the book was built");
    expect(render).not.toHaveBeenCalled();
    expect(result.findings).toEqual([expect.objectContaining({ check: "level", rule: "pages-a-day", page: expect.any(Number), slot: "time-log" })]);
    expect(result.problems).toEqual([expect.stringMatching(/^Level check, sheet "add-and-take-away", page \d+, slot "time-log": day 1 has 4 pages, and this book has 8 pages a day\.$/)]);
  });

  it("name the question slot when a label rectangle is missing", async () => {
    layout.change = (pages) => pages.map((page, i) => i === 0
      ? { ...page, regions: page.regions.filter((region) => !region.id.endsWith("/label-2")) }
      : page);
    const result = await buildBook(input(), fake(), PART_OF_BOOK);
    expect(result).toMatchObject({
      status: "failed",
      findings: expect.arrayContaining([expect.objectContaining({ rule: "page-rule", page: 381, slot: "slot-2", message: 'question 2 has no "label" rectangle.' })]),
    });
  });

  it("stop a book with ink in an answer area, with a finding that names the check, sheet, page and slot", async () => {
    const good = fake();
    const renderer = fake({ render: async (pages) => { const out = await good.render(pages); const canvas = drawPage(pages[0]); paint(canvas, { x: 150, y: 190, w: 3, h: 3 }); put(out.images, "0", toPng(canvas)); return out; } });
    const result = await buildBook(input(), renderer, PART_OF_BOOK);
    if (result.status !== "failed") throw new Error("the book was built");
    expect(result.findings).toContainEqual({ check: "layout", rule: "blank-zone-ink", sheet: "column-multiplication-1", page: 381, slot: "answer-1", message: "the image has ink that the model does not have, at (150, 190) in \"answer-1\"" });
  });
});

describe("a book with the history of the child", () => {
  const empty = { books: [], lastAttempts: [], seenPhrasings: [] };

  it("prints the same questions and pages with an empty history, and the input hash covers the history", () => {
    const [none, nothing] = [planBook(input()), planBook(input((i) => put(i.book, "history", empty)))];
    if (!none.ok || !nothing.ok) throw new Error("no plan");
    expect(nothing.items).toEqual(none.items);
    expect(nothing.pages).toEqual(none.pages);
    expect(nothing.inputHash).not.toBe(none.inputHash);
  });

  it("prints a repeat of a sheet with no question of the attempt before it, when the limits have enough", async () => {
    const one = await plain();
    const history = historyFromBooks([one]);
    const two = planBook(input((i) => { put(i.book.sheets[0], "attempt", 2); put(i.book, "history", history); }));
    if (!two.ok) throw new Error(two.problems.join("\n"));
    const seen = new Set(history.books[0].items.map((item) => item.key));
    expect(two.items.filter((item) => seen.has(canonicalJson(item.question)))).toEqual([]);
    expect(two.pages.map((p) => p.attempt)).toEqual([2, 2]);
  });

  it.each<[string, unknown, RegExp]>([
    ["a history that is no object", "all of it", /The history: this must be an object/],
    ["a history that is null", null, /The history: this must be an object/],
    ["an unknown field", { ...empty, extra: 1 }, /The history: unknown field "extra"/],
    ["a missing list", { books: [], lastAttempts: [] }, /seenPhrasings is missing/],
    ["books that are no list", { ...empty, books: {} }, /books must be a list/],
    ["an item with no key", { ...empty, books: [{ bookId: "b", items: [{ shape: "fact.mul" }] }] }, /book 1, item 1: key is missing/],
    ["an empty key", { ...empty, books: [{ bookId: "b", items: [{ shape: "fact.mul", key: "" }] }] }, /key must be canonical JSON of 1 to 4096 characters/],
    ["a non-JSON key", { ...empty, books: [{ bookId: "b", items: [{ shape: "fact.mul", key: "???" }] }] }, /key must be canonical JSON of 1 to 4096 characters/],
    ["a non-canonical JSON key", { ...empty, books: [{ bookId: "b", items: [{ shape: "fact.mul", key: "{\"b\":7,\"a\":5}" }] }] }, /key must be canonical JSON of 1 to 4096 characters/],
    ["a shape that is no id", { ...empty, books: [{ bookId: "b", items: [{ shape: "Fact Mul", key: "{}" }] }] }, /shape must be the id of a shape/],
    ["a book twice", { ...empty, books: [{ bookId: "b", items: [] }, { bookId: "b", items: [] }] }, /the book "b" is used more than once/],
    ["a last attempt on no side", { ...empty, lastAttempts: [{ sheetId: "s", attempt: 1, items: [{ shape: "fact.mul", key: "{}", side: "middle", rowId: "r", form: "{}" }] }] }, /side must be front or back/],
    ["a last attempt with a non-canonical form", { ...empty, lastAttempts: [{ sheetId: "s", attempt: 1, items: [{ shape: "fact.mul", key: "{}", side: "front", rowId: "r", form: "???" }] }] }, /form must be canonical JSON of 1 to 4096 characters/],
    ["a last attempt of 0", { ...empty, lastAttempts: [{ sheetId: "s", attempt: 0, items: [] }] }, /attempt must be a whole number, 1 or more/],
    ["two last attempts of one sheet", { ...empty, lastAttempts: [{ sheetId: "s", attempt: 1, items: [] }, { sheetId: "s", attempt: 2, items: [] }] }, /the sheet of a last attempt "s" is used more than once/],
    ["a phrasing that is no id", { ...empty, seenPhrasings: [{ question: "q", phrasing: "Long One" }] }, /phrasing must use only small letters/],
    ["too many books", { ...empty, books: Array.from({ length: 201 }, (_, i) => ({ bookId: `b${i}`, items: [] })) }, /books has 201 entries and the limit is 200/],
  ])("stops a book with %s", (_name, history, problem) => {
    const plan = planBook(input((i) => put(i.book, "history", history)));
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.problems.join("\n")).toMatch(problem);
  });
});

describe("rows in order that choose among the runs of their tables", () => {
  const mul = (id: string, tables: number[], items: number, order: string, second = { min: 1, max: 9 }) =>
    ({ id, shape: "fact.mul", items, limits: { tables, second, result: { min: 0, max: 100 }, order } });
  const ADD_SIDE = { instruction: "Add or take away.", template: "facts-2x10", rows: structuredClone(factsSnapshotFixture.sheets[1].front.rows) };
  /** Fills a side of 20 places with sums to 10, after the rows of the test. */
  const side = (rows: ReturnType<typeof mul>[]) => {
    const left = 20 - rows.reduce((sum, row) => sum + row.items, 0);
    const fill = { id: `fill-${rows[0].id}`, shape: "fact.add", items: left, limits: { tables: [1, 2, 3, 4, 5, 6, 7, 8, 9], second: { min: 1, max: 9 }, result: { min: 2, max: 10 }, order: "mixed" } };
    return { instruction: "Multiply.", template: "facts-2x10", rows: [...rows, ...(left > 0 ? [fill] : [])] };
  };
  const snapshotOf = (sheets: { id: string; front: ReturnType<typeof side>; back?: ReturnType<typeof side> }[]) => ({
    ...structuredClone(factsSnapshotFixture),
    topics: [{ ...factsSnapshotFixture.topics[0], sheets: sheets.map((s) => s.id) }],
    sheets: sheets.map((s, i) => ({ id: s.id, firstPage: 381 + 2 * i, front: s.front, back: s.back ?? ADD_SIDE })),
  });
  const bookOf = (bookId: string, childId: string, sheetId: string, attempt: number, history?: unknown) => ({
    bookId, childId, sheets: [{ sheetId, attempt, qr: { front: `https://unicalearning.com/tutor/p/${bookId}-front`, back: `https://unicalearning.com/tutor/p/${bookId}-back` } }],
    ...(history ? { history } : {}),
  });
  const run = (book: BuiltBook, rowId: string) => book.items.filter((i) => i.rowId === rowId).map((i) => i.question as { a: number; b: number });
  const CHILDREN = Array.from({ length: 12 }, (_, i) => `review-${i + 1}`);

  const seenHistory = (shape: string, seen: { a: number; b: number }[], lastAttempts: unknown[] = []) => ({
    childId: "child-a", selection: 2, books: [], lastAttempts, seenPhrasings: [],
    exposures: seen.map((q, i) => ({ shape, key: canonicalJson(q), rank: i })),
  });
  const itemKeys = (book: BuiltBook, row: string) => book.items.filter((item) => item.rowId === row).map((item) => canonicalJson(item.question));

  it("scores whole assignments across ordered rows and across ordered and mixed rows", async () => {
    const controls = [
      {
        shape: "fact.mul",
        rows: [mul("first", [3, 5], 2, "up", { min: 1, max: 2 }), mul("second", [3, 6], 2, "up", { min: 1, max: 2 })],
        seen: [{ a: 5, b: 1 }, { a: 6, b: 1 }, { a: 6, b: 2 }],
        expected: [[{ a: 5, b: 1 }, { a: 5, b: 2 }], [{ a: 3, b: 1 }, { a: 3, b: 2 }]],
        worse: [[{ a: 3, b: 1 }, { a: 3, b: 2 }], [{ a: 6, b: 1 }, { a: 6, b: 2 }]],
      },
      {
        shape: "fact.add",
        rows: [mul("first", [0], 2, "up", { min: 1, max: 3 }), mul("second", [0, 1], 1, "mixed", { min: 1, max: 1 })]
          .map((row) => ({ ...row, shape: "fact.add", limits: { ...row.limits, result: { min: 0, max: 20 } } })),
        seen: [{ a: 0, b: 2 }, { a: 1, b: 1 }],
        expected: [[{ a: 0, b: 2 }, { a: 0, b: 3 }], [{ a: 0, b: 1 }]],
        worse: [[{ a: 0, b: 1 }, { a: 0, b: 2 }], [{ a: 1, b: 1 }]],
      },
    ];
    for (const { shape, rows, seen, expected, worse } of controls) {
      const unrelated = { ...ADD_SIDE, rows: ADD_SIDE.rows.map((row) => ({ ...row, shape: "fact.sub", limits: { tables: [5, 6, 7, 8, 9], second: { min: 1, max: 5 }, result: { min: 0, max: 9 }, order: "mixed" } })) };
      const tested = side(shape === "fact.add" ? [...rows].reverse() : rows);
      const front = { ...tested, rows: tested.rows.map((row) => row.id.startsWith("fill-") ? { ...unrelated.rows[0], id: row.id, items: row.items } : row) };
      const snapshot = snapshotOf([{ id: "current", front, back: unrelated }]);
      const input = { snapshot, book: bookOf("new-policy", "child-a", "current", 2, seenHistory(shape, seen)) } as unknown as Input;
      const result = await builtHistorical(input);
      expect(["first", "second"].map((id) => itemKeys(result, id))).toEqual(expected.map((items) => items.map(canonicalJson)));
      const plan = planHistorical(input);
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      const worseItems = new Map([["first", [...worse[0]]], ["second", [...worse[1]]]]);
      const items = plan.items.map((item) => ({ ...item, question: worseItems.get(item.rowId)?.shift() ?? item.question }));
      expect(repeatFindings({ ...plan.source, items }, (item) => ({ sheet: item.sheetId, page: 1, slot: "page" }), rowMembership()))
        .toContainEqual(expect.objectContaining({ rule: "unseen-first" }));
    }
  });

  it.each([0, 1, 2])("finds the all-unseen ten-row assignment through whole-book build and checks (case %i)", async (variant) => {
    const childId = "22222222-2222-4222-8222-000000000002";
    const firstTables = Array.from({ length: 10 }, (_, i) => i);
    const lastTables = Array.from({ length: 10 }, (_, i) => i + 9);
    const rows = Array.from({ length: 10 }, (_, i) => ({
      ...mul(`row-${i}`, i === 9 ? lastTables : firstTables, 2, variant === 2 ? "down" : "up", { min: 0, max: 2 }),
      shape: "fact.add",
    })).map((row) => ({ ...row, limits: { ...row.limits, result: { min: 0, max: 20 } } }));
    if (variant === 1) rows.splice(0, 9, ...rows.slice(0, 9).reverse());
    const subtraction = { ...ADD_SIDE, rows: [
      { id: "from-12", shape: "fact.sub", items: 9, limits: { tables: [12], second: { min: 1, max: 9 }, result: { min: 0, max: 20 }, order: "up" } },
      { id: "from-11-to-18", shape: "fact.sub", items: 11, limits: { tables: [11, 12, 13, 14, 15, 16, 17, 18], second: { min: 2, max: 9 }, result: { min: 2, max: 9 }, order: "mixed" } },
    ] };
    const snapshot = snapshotOf([{ id: "current", front: side(rows), back: subtraction },
      { id: "control", front: subtraction, back: { ...subtraction, rows: subtraction.rows.map((row) => ({ ...row, id: `control-${row.id}` })) } }]);
    const exposed = lastTables.slice(1).map((a) => ({ a, b: 1 }));
    const history = { ...seenHistory("fact.add", exposed), childId };
    const book = bookOf("ordered-capacity", childId, "current", 2, history);
    const control = bookOf("ordered-control", childId, "control", 1).sheets[0];
    const input = { snapshot, book: { ...book, sheets: [{ ...book.sheets[0], startsDay: true }, control] } } as unknown as Input;
    const result = await buildBook(input, fake(), wholeBook(4), undefined, HISTORICAL);
    if (result.status !== "built") throw new Error(result.problems.join("\n"));
    const questions = result.items.filter((item) => item.sheetId === "current" && item.shape === "fact.add");
    const keys = questions.map((item) => canonicalJson(item.question));
    expect(new Set(keys).size).toBe(20);
    expect(keys.filter((key) => exposed.map(canonicalJson).includes(key))).toEqual([]);

    const plan = planHistorical(input);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    // Both assignments are legal and distinct. Only the second uses a seen fact.
    const assignment = (last: number) => plan.items.map((item) => {
      if (item.sheetId !== "current" || item.shape !== "fact.add") return item;
      const row = Number(item.rowId.slice("row-".length));
      const slot = questions.filter((q) => q.rowId === item.rowId).findIndex((q) => q.number === item.number);
      return { ...item, question: { a: row === 9 ? last : row, b: variant === 2 ? 1 - slot : slot } };
    });
    const check = (items: typeof plan.items) => repeatFindings({ ...plan.source, items },
      (item) => ({ sheet: item.sheetId, page: 1, slot: "page" }), rowMembership());
    expect(check(assignment(9))).toEqual([]);
    expect(check(assignment(10))).toContainEqual(expect.objectContaining({ rule: "unseen-first" }));
  });

  it.each([
    ["reported", 0, 584, 200_000],
    ["shuffled", 0, 584, 200_000],
    ["Hall shortfall", 0, 596, 1_600_000],
    ["disjoint domains", 0, 614, 500_000],
    ["row history cost", 1, 584, 400_000],
  ])("proves the 40-item ordered and mixed assignment with %s", async (variant, unchanged, age, maxStates) => {
    const shape = SHAPES.get("fact.add")!;
    const tables = (n: number) => Array.from({ length: n }, (_, i) => i);
    const row = (id: string, allowed: number[], count = 2, second = { min: 0, max: 2 }, order = "up") => ({
      ...mul(id, allowed, count, order, second), shape: shape.id,
      limits: { tables: allowed, second, result: { min: 0, max: 20 }, order },
    });
    const front = tables(10).map((i) => {
      let allowed = tables(11).filter((a) => a !== 10 - i);
      if (variant === "Hall shortfall" && i >= 8) allowed = [9, 10];
      if (variant === "disjoint domains") allowed = i < 5 ? tables(6) : [6, 7, 8, 9, 10];
      if (variant === "row history cost" && i === 0) allowed = [0];
      return row(`irregular-${i}`, allowed);
    });
    front.sort((x, y) => {
      const a = shape.difficultyRange(x.limits), b = shape.difficultyRange(y.limits);
      return a.easiest - b.easiest || a.hardest - b.hardest || (variant === "shuffled" ? y.id.localeCompare(x.id) : 0);
    });
    const back = [
      row("fixed-ordered", [0], 2, { min: 0, max: variant === "row history cost" ? 1 : 2 }),
      row("middle-facts-a", tables(11), 9, { min: 1, max: 1 }, "mixed"),
      row("middle-facts-b", tables(12), 9, { min: 1, max: 1 }, "mixed"),
    ];
    const previous = variant === "row history cost" ? [1, 2].map((b) => ({ a: 0, b })) : [];
    const past = previous.length ? [{ sheetId: "current", attempt: 1, items: previous.map((q) => ({
      shape: shape.id, rowId: "irregular-0", side: "front", key: canonicalJson(q), form: canonicalJson(q),
    })) }] : [];
    const seen = tables(12).flatMap((a) => [0, 1, 2].map((b) => ({ a, b })));
    const history = seenHistory(shape.id, seen, past);
    const key = (q: unknown) => questionKey(shape, q);
    const recency = new Map(seen.map((q, i) => [key(q), i]));
    const lastOfRow = new Map(previous.length ? [["irregular-0", previous.map(key)]] : []);
    const score = (questions: (row: string) => unknown[]) => {
      const bySide = [front, back].map((side) => side.flatMap(({ id }) => questions(id).map(key)));
      const keys = bySide.flat();
      const repeats = (values: string[]) => values.length - new Set(values).size;
      const same = previous.length > 0 && questions("irregular-0").map(key).join() === previous.map(key).join();
      return [bySide.reduce((sum, side) => sum + repeats(side), 0), repeats(keys),
        keys.filter((k) => recency.has(k)).length, Number(same), keys.reduce((sum, k) => sum + (recency.get(k) ?? -1) + 1, 0)];
    };
    // The back can cover 12 middle facts and one outer fact. The front adds ten outer facts.
    // Mixed age is 279. The cheapest ordered age is 305, plus 12 if both 9 and 10 are
    // required, or plus 30 if the second domain needs all five tables from 6 to 10.
    const optimum = [7, 17, 40, unchanged, age];
    const work = { states: 0 };
    const asked = [front, back].map((side) => side.map((r): AskedRow => ({
      ...r, shape, seedOf: (place, attempt) => `${r.id}-${place}-${attempt}`,
    })));
    const chosen = chooseQuestions(asked, { selection: 2, recency, lastOfRow, bookWide: true }, work);
    const answers = new Map([...chosen].map(([row, items]) => [row.id, items]));
    expect(score((id) => answers.get(id)!)).toEqual(optimum);
    expect(work.states).toBeLessThan(maxStates);

    const subtraction = { ...ADD_SIDE, rows: [{
      ...row("control-subtraction", [10, 11, 12, 13], 20, { min: 0, max: 5 }, "mixed"),
      shape: "fact.sub",
    }] };
    const snapshot = snapshotOf([{ id: "current", front: side(front), back: side(back) },
      { id: "control", front: subtraction, back: { ...subtraction, rows: [{ ...subtraction.rows[0], id: "control-back" }] } }]);
    const book = bookOf("ordered-certificate", history.childId, "current", 2, history);
    const control = bookOf("certificate-control", history.childId, "control", 1).sheets[0];
    const input = { snapshot, book: { ...book, sheets: [{ ...book.sheets[0], startsDay: true }, control] } };
    const result = await buildBook(input, fake(), wholeBook(4), undefined, HISTORICAL);
    if (result.status !== "built") throw new Error(result.problems.join("\n"));
    expect(score((id) => run(result, id))).toEqual(optimum);

    if (variant === "reported") {
      const plan = planHistorical(input);
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      const older = front.find(({ id }) => run(result, id)[0].a !== 0)!.id;
      const items = plan.items.map((item) => {
        if (item.rowId !== older) return item;
        const { a, b } = item.question as { a: number; b: number };
        return { ...item, question: { a, b: b + 1 } };
      });
      expect(repeatFindings({ ...plan.source, items }, (item) => ({ sheet: item.sheetId, page: 1, slot: "page" }), rowMembership()))
        .toContainEqual(expect.objectContaining({ rule: "oldest-first" }));
    }
  });

  it("changes the prior legal run before using age and keeps it when there is no other run", async () => {
    const lastItems = [{ a: 3, b: 1 }, { a: 3, b: 2 }];
    const lastAttempts = [{ sheetId: "current", attempt: 1, items: lastItems.map((q) => ({
      shape: "fact.mul", rowId: "ordered", side: "front", key: canonicalJson(q), form: canonicalJson(q),
    })) }];
    const history = seenHistory("fact.mul", [...lastItems, { a: 5, b: 1 }, { a: 5, b: 2 }], lastAttempts);
    for (const { tables, priorSide, want } of [
      { tables: [3, 5], priorSide: "front", want: 5 },
      { tables: [3], priorSide: "front", want: 3 },
      { tables: [3, 5], priorSide: "back", want: 3 },
    ]) {
      const snapshot = snapshotOf([{ id: "current", front: side([mul("ordered", tables, 2, "up", { min: 1, max: 2 })]) }]);
      const prior = { ...history, lastAttempts: [{ ...lastAttempts[0], items: lastAttempts[0].items.map((item) => ({ ...item, side: priorSide })) }] };
      const result = await builtHistorical({ snapshot, book: bookOf("new-order", "child-a", "current", 2, prior) } as unknown as Input);
      expect(run(result, "ordered")).toEqual([1, 2].map((b) => ({ a: want, b })));
    }
  });

  it.each([[undefined, 3], [10, 4]] as const)("uses the latest issued book %s to score current-sheet facts", async (latestIssuedBook, table) => {
    const history = { ...seenHistory("fact.mul", []), exposures: [
      { shape: "fact.mul", key: '{"a":3,"b":2}', rank: 1 },
      { shape: "fact.mul", key: '{"a":4,"b":1}', rank: 3 },
      { shape: "fact.mul", key: '{"a":4,"b":2}', rank: 3 },
    ], ...(latestIssuedBook === undefined ? {} : { latestIssuedBook }) };
    const snapshot = snapshotOf([
      { id: "earlier", front: side([mul("forced", [3], 1, "mixed", { min: 1, max: 1 })]) },
      { id: "current", front: side([mul("choice", [3, 4], 2, "up", { min: 1, max: 2 })]) },
    ]);
    const book = bookOf("issued-gap", "child-a", "earlier", 1, history);
    const current = bookOf("issued-gap-current", "child-a", "current", 1).sheets[0];
    const result = await buildBook({ snapshot, book: { ...book, sheets: [...book.sheets, current] } }, fake(), PART_OF_BOOK, undefined, HISTORICAL);
    if (result.status !== "built") throw new Error(result.problems.join("\n"));
    expect(run(result, "forced")).toEqual([{ a: 3, b: 1 }]);
    // Without the field the costs are 4+1 and 3+3. With book 10 issued, they are 11+1 and 3+3.
    expect(run(result, "choice")).toEqual([{ a: table, b: 1 }, { a: table, b: 2 }]);
  });

  it("keeps advancing current-sheet exposure after the largest saved rank", async () => {
    const max = Number.MAX_SAFE_INTEGER;
    const rank = (a: number, b: number) => ({ shape: "fact.add", key: canonicalJson({ a, b }), rank: max });
    const history: BookHistory = { ...seenHistory("fact.add", []), selection: 2, lastAttempts: [], exposures: [rank(7, 7), rank(8, 8)] };
    const seen = bookExposure(history);
    seen.afterSheet([rank(0, 1)]);
    seen.afterSheet([rank(1, 1)]);
    const ranks = seen.forSheet("choose", 1).recency;
    const of = (a: number, b: number) => ranks.get(historyKey("fact.add", rank(a, b).key));
    expect(of(7, 7)).toBe(max);
    expect(of(8, 8)).toBe(max);
    expect(of(0, 1)).toBe(BigInt(max) + BigInt(1));
    expect(of(1, 1)).toBe(BigInt(max) + BigInt(2));

    const layouts: [string, number[]][] = [["older", [0]], ["newer", [1]], ["choose", [0, 1]]];
    const snapshot = snapshotOf(layouts.map(([id, tables]) => {
      const first = { ...mul(id, tables, 1, "mixed", { min: 1, max: 1 }), shape: "fact.add" };
      first.limits.result.max = 20;
      const fill = mul(`${id}-fill`, [2, 3, 4, 5, 6], 19, "mixed");
      const back = mul(`${id}-back`, [2, 3, 4, 5, 6], 20, "mixed");
      return { id, front: side([first, fill]), back: side([back]) };
    }));
    const book = bookOf("large-rank", "child-a", "older", 1, history);
    const sheets = ["older", "newer", "choose"].map((name) => bookOf(name, "child-a", name, 1).sheets[0]);
    const result = await buildBook({ snapshot, book: { ...book, sheets } }, fake(), PART_OF_BOOK, undefined, HISTORICAL);
    if (result.status !== "built") throw new Error(result.problems.join("\n"));
    expect(run(result, "choose")).toEqual([{ a: 0, b: 1 }]);
  });

  it.each([
    [[0, Number.MAX_SAFE_INTEGER, 3, 4, 1, Number.MAX_SAFE_INTEGER, 2, Number.MAX_SAFE_INTEGER], [3, 4, 5, 6]],
    [[Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1], [3, 4]],
  ])("compares exact age distances and sums in both the planner and checker", async (ranks, tables) => {
    const questions = tables.flatMap((a) => [1, 2].map((b) => ({ a, b })));
    const exposures = questions.map((q, i) => ({ shape: "fact.mul", key: canonicalJson(q), rank: ranks[i] }));
    const history = { ...seenHistory("fact.mul", []), exposures };
    const snapshot = snapshotOf([{ id: "current", front: side([mul("age", tables, 2, "up", { min: 1, max: 2 })]) }]);
    const input = { snapshot, book: bookOf("exact-age", "child-a", "current", 2, history) };
    const result = await buildBook(input, fake(), PART_OF_BOOK, undefined, HISTORICAL);
    if (result.status !== "built") throw new Error(result.problems.join("\n"));
    expect(run(result, "age")).toEqual(questions.slice(2, 4));

    const plan = planHistorical(input);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    let slot = 0;
    const items = plan.items.map((item) => item.rowId === "age" ? { ...item, question: questions[slot++] } : item);
    expect(repeatFindings({ ...plan.source, items }, (item) => ({ sheet: item.sheetId, page: 1, slot: "page" }), rowMembership()))
      .toContainEqual(expect.objectContaining({ rule: "oldest-first" }));
  });

  it("proves ordered run capacity and bounds the search for both 14 and 15 tables", () => {
    const shape = SHAPES.get("fact.add")!;
    for (const count of [14, 15]) {
      const limits = { tables: Array.from({ length: count }, (_, i) => i), second: { min: 1, max: 3 }, result: { min: 0, max: 20 }, order: "up" };
      const rows: AskedRow[] = Array.from({ length: 15 }, (_, i) => ({
        id: `capacity-${i}`, shape, limits, items: 2, seedOf: (place, attempt) => `capacity-${i}-${place}-${attempt}`,
      }));
      const legal = new Set(shape.orderedRuns!(limits, 2)!.map(canonicalJson));
      const ranks = new Map(limits.tables.flatMap((a) => [1, 2, 3].map((b) => [questionKey(shape, { a, b }), 3 * a + b - 1] as const)));
      const last = new Map(rows.map((row, i) => [row.id, [1, 2].map((b) => questionKey(shape, { a: i % count, b }))]));
      const histories = [
        { recency: new Map<string, number>(), lastOfRow: new Map<string, string[]>() },
        { recency: ranks, lastOfRow: new Map<string, string[]>() },
        { recency: ranks, lastOfRow: last },
      ];
      for (const { recency, lastOfRow } of histories) {
        const work = { states: 0 };
        const chosen = chooseQuestions([rows.slice(0, 8), rows.slice(8)], { selection: 2, recency, lastOfRow }, work);
        expect([...chosen.values()].every((run) => legal.has(canonicalJson(run)))).toBe(true);
        expect(chosen.size).toBe(15);
        const keys = [...chosen.values()].flat().map((q) => questionKey(shape, q));
        expect(new Set(keys).size).toBe(count + 15);
        if (recency.size > 0) {
          // The cheapest run on each table uses 1 and 2. A second run on one table must use 2 and 3.
          const cheapest = limits.tables.reduce((age, a) => age + 6 * a + 3, 0);
          expect(keys.reduce((age, key) => age + recency.get(key)! + 1, 0)).toBe(cheapest + (count === 14 ? 5 : 0));
        }
        if (lastOfRow.size > 0) {
          for (const [row, own] of chosen) expect(own.map((q) => questionKey(shape, q))).not.toEqual(lastOfRow.get(row.id));
        }
        expect(work.states).toBeLessThan(5_000);
      }
    }
  });

  it("bounds work when ordered and mixed rows must share the same facts", () => {
    const shape = SHAPES.get("fact.add")!;
    for (const spare of [0, 1, 2]) {
      const tables = Array.from({ length: 10 }, (_, i) => i);
      const rows: AskedRow[] = tables.map((i) => ({
        id: `middle-${i}`, shape, items: 2, seedOf: (place, attempt) => `middle-${i}-${place}-${attempt}`,
        limits: { tables, second: { min: 0, max: 2 }, result: { min: 0, max: 20 }, order: "up" },
      }));
      const mixed = {
        id: "middle-facts", shape, items: 10, seedOf: (place: number, attempt: number) => `mixed-${place}-${attempt}`,
        limits: { tables: [...tables, ...[10, 11].slice(0, spare)], second: { min: 1, max: 1 }, result: { min: 0, max: 20 }, order: "mixed" },
      };
      const ranks = new Map(mixed.limits.tables.flatMap((a) => [0, 1, 2].map((b) => [questionKey(shape, { a, b }), 3 * a + b] as const)));
      for (const recency of [new Map<string, number>(), ranks]) {
        const work = { states: 0 };
        const chosen = chooseQuestions([rows, [mixed]], { selection: 2, recency, lastOfRow: new Map() }, work);
        expect(chosen.size).toBe(11);
        // Every ordered run consumes a middle fact. Only the spare tables can avoid sharing one with the front.
        const keys = [...chosen.values()].flat().map((q) => questionKey(shape, q));
        expect(new Set(keys).size).toBe(20 + spare);
        if (recency.size > 0) {
          const frontAge = tables.reduce((age, a) => age + 6 * a + 3, 0);
          const backAge = [...tables.slice(0, 10 - spare), ...mixed.limits.tables.slice(10)].reduce((age, a) => age + 3 * a + 2, 0);
          expect(keys.reduce((age, key) => age + recency.get(key)! + 1, 0)).toBe(frontAge + backAge);
        }
        expect(work.states).toBeLessThan(recency.size > 0 ? 5_000 : 100);
      }
    }
  });

  it("proves the cheapest assignment when two mixed rows compete for the same ordered pools", () => {
    const shape = SHAPES.get("fact.add")!;
    const row = (id: string, count: number, order: string): AskedRow => ({
      id, shape, items: order === "mixed" ? 10 : 2, seedOf: (place, attempt) => `${id}-${place}-${attempt}`,
      limits: { tables: Array.from({ length: count }, (_, i) => i), second: order === "mixed" ? { min: 1, max: 1 } : { min: 0, max: 2 },
        result: { min: 0, max: 20 }, order },
    });
    const front = Array.from({ length: 10 }, (_, i) => row(`middle-${i}`, 10, "up"));
    const back = [row("middle-facts-a", 11, "mixed"), row("middle-facts-b", 12, "mixed")];
    const recency = new Map(Array.from({ length: 12 }, (_, a) => [0, 1, 2].map((b) => [questionKey(shape, { a, b }), 3 * a + b] as const)).flat());
    const work = { states: 0 };
    const chosen = chooseQuestions([front, back], { selection: 2, recency, lastOfRow: new Map() }, work);
    const keys = (rows: AskedRow[]) => rows.flatMap((own) => chosen.get(own)!.map((q) => questionKey(shape, q)));
    const first = keys(front), second = keys(back);
    expect(new Set(first).size).toBe(20);
    expect(new Set(second).size).toBe(12);
    expect(new Set([...first, ...second]).size).toBe(22);
    // Cover both spare tables and keep the two largest shared ranks in at least one back row.
    const frontAge = 300;
    const backAge = 2 * 155 + (30 + 33 - 24 - 27);
    expect([...first, ...second].reduce((age, key) => age + recency.get(key)! + 1, 0)).toBe(frontAge + backAge);
    expect(work.states).toBeLessThan(100_000);
  });

  it("agrees with a mixed and ordered exhaustive oracle with and without exhaustion", () => {
    const shape = SHAPES.get("fact.add")!;
    const make = (id: string, tables: number[], max: number, items: number, order: string): AskedRow => ({
      id, shape, limits: { tables, second: { min: 1, max }, result: { min: 0, max: 20 }, order }, items,
      seedOf: (at, attempt) => `${id}-${at}-${attempt}`,
    });
    const first = make("first", [0, 1], 3, 2, "up");
    const second = make("second", [0, 1], 3, 2, "down");
    const mixed = make("mixed", [0, 1], 2, 2, "mixed");
    const fixed = make("fixed", [0], 2, 2, "up");
    const fixedHigh = make("fixed-high", [1], 2, 2, "up");
    const short = make("short", [0, 1], 1, 1, "up");
    const key = (question: unknown) => questionKey(shape, question);
    const runs = [0, 1].flatMap((a) => [1, 2].map((b) => [key({ a, b }), key({ a, b: b + 1 })]));
    const single = [0, 1].flatMap((a) => [1, 2].map((b) => key({ a, b })));
    const pairs = single.flatMap((a, i) => single.slice(i + 1).map((b) => [a, b]));
    const legal = new Map([
      [first, runs], [second, runs.map(([a, b]) => [b, a])], [mixed, pairs], [fixed, [runs[0]]], [fixedHigh, [runs[2]]],
      [short, [0, 1].map((a) => [key({ a, b: 1 })])],
    ]);
    const all = [...new Set(runs.flat())];
    const layouts = [
      [[first, mixed], [second]], [[mixed, second, first], []], [[fixed, mixed, first], [second]],
      [[fixed, fixedHigh, mixed], [short]], [[short, mixed, first], [second]],
    ];
    const lastOfRow = new Map([["first", runs[0]], ["second", [...runs[2]].reverse()]]);
    const copies = (keys: string[]) => keys.length - new Set(keys).size;
    const compare = (a: number[], b: number[]) => a.reduce((order, n, i) => order || n - b[i], 0);

    function assertOptimum(sides: AskedRow[][], options: Map<AskedRow, string[][]>, recency: Map<string, number>, last: Map<string, string[]>) {
      const rows = sides.flat();
      const possible = rows.reduce<string[][][]>((prefixes, row) =>
        prefixes.flatMap((prefix) => options.get(row)!.map((option) => [...prefix, option])), [[]]);
      function score(runs: string[][]) {
        const keys = runs.flat();
        const prior = runs.filter((run, i) => run.join() === last.get(rows[i].id)?.join()).length;
        return [copies(runs.slice(0, sides[0].length).flat()) + copies(runs.slice(sides[0].length).flat()), copies(keys),
          keys.filter((k) => recency.has(k)).length, prior, keys.reduce((sum, k) => sum + (recency.get(k) ?? -1) + 1, 0)];
      }
      const wanted = possible.map(score).sort(compare)[0];
      const actual = chooseQuestions(sides, { selection: 2, bookWide: true, recency, lastOfRow: last });
      const selected = rows.map((row) => actual.get(row)!.map(key));
      rows.forEach((row, i) => {
        const order = (keys: string[]) => row.shape.orderedRuns?.(row.limits, row.items) === null ? [...keys].sort().join() : keys.join();
        expect(options.get(row)!.map(order)).toContain(order(selected[i]));
      });
      expect(score(selected)).toEqual(wanted);
    }

    for (const sides of layouts) for (let mask = 0; mask < 2 ** all.length; mask++) {
      const recency = new Map(all.flatMap((k, i) => (mask & (1 << i)) ? [[k, i] as const] : []));
      assertOptimum(sides, legal, recency, lastOfRow);
    }

    const rowSpec = fc.record({
      tables: fc.uniqueArray(fc.integer({ min: 0, max: 1 }), { minLength: 1, maxLength: 2 }),
      order: fc.constantFrom("up", "down", "mixed"),
      items: fc.integer({ min: 1, max: 2 }), second: fc.integer({ min: 2, max: 3 }),
      back: fc.boolean(), prior: fc.boolean(),
    });
    fc.assert(fc.property(fc.array(rowSpec, { minLength: 1, maxLength: 4 }), fc.array(fc.integer({ min: -1, max: 8 }), { minLength: 6, maxLength: 6 }), (specs, ranks) => {
      const sides: AskedRow[][] = [[], []];
      const options = new Map<AskedRow, string[][]>();
      const last = new Map<string, string[]>();
      specs.forEach(({ tables, order, items, second, back, prior }, i) => {
        const row = make(`generated-${i}`, tables, second, items, order);
        sides[Number(back)].push(row);
        const facts = tables.flatMap((a) => Array.from({ length: second }, (_, b) => key({ a, b: b + 1 })));
        const choices = order === "mixed" ? facts.flatMap((first, j) =>
          items === 1 ? [[first]] : facts.slice(j + 1).map((next) => [first, next]))
          : tables.flatMap((a) => Array.from({ length: second - items + 1 }, (_, j) =>
            Array.from({ length: items }, (_, k) => key({ a, b: j + (order === "up" ? k + 1 : items - k) }))));
        options.set(row, choices);
        if (prior && order !== "mixed") last.set(row.id, choices[0]);
      });
      const recency = new Map(all.flatMap((fact, i) => ranks[i] < 0 ? [] : [[fact, ranks[i]] as const]));
      assertOptimum(sides, options, recency, last);
    }), { seed: 258, numRuns: 48 });

  });

  it("give the row that can take another table that table when two rows can take only one table", async () => {
    // Front: a row of the 3s or the 5s, then two rows of the 3s only. The 3s have 9 questions, so the two rows of the 3s
    // share some; the first row must print the 5s and share none.
    const snapshot = snapshotOf([{ id: "column-multiplication-1", front: side([mul("flexible", [3, 5], 6, "up"), mul("threes-a", [3], 6, "up"), mul("threes-b", [3], 6, "up")]) }]);
    for (const child of CHILDREN) {
      const result = await buildBook({ snapshot, book: bookOf("ordered-book", child, "column-multiplication-1", 1) } as unknown as Input, fake(), PART_OF_BOOK, undefined, HISTORICAL);
      if (result.status !== "built") throw new Error(`${child}: ${result.problems.join("\n")}`);
      expect(run(result, "flexible").map((q) => q.a)).toEqual(Array(6).fill(5));
    }
  });

  it("give a repeat of a row in order the run with the fewest seen questions, also when they were seen in a newer book", async () => {
    // Book 1 prints 5 × 1 and 5 × 2, Book 2 prints 6 × 1. The repeat of a row of the 5s or the 6s must print the 6s: one
    // seen question, not two that were seen longer ago.
    const snapshot = snapshotOf([
      { id: "seen-fives", front: side([mul("two-fives", [5], 2, "mixed", { min: 1, max: 2 })]) },
      { id: "seen-six", front: side([mul("one-six", [6], 1, "mixed", { min: 1, max: 1 })]) },
      { id: "repeat-sheet", front: side([mul("fives-or-sixes", [5, 6], 9, "up")]) },
    ]);
    for (const child of CHILDREN) {
      const one = await builtHistorical({ snapshot, book: bookOf("book-1", child, "seen-fives", 1) } as unknown as Input);
      const two = await builtHistorical({ snapshot, book: bookOf("book-2", child, "seen-six", 1) } as unknown as Input);
      const history = historyFromBooks([one, two]);
      const result = await buildBook({ snapshot, book: bookOf("book-3", child, "repeat-sheet", 2, history) } as unknown as Input, fake(), PART_OF_BOOK, undefined, HISTORICAL);
      if (result.status !== "built") throw new Error(`${child}: ${result.problems.join("\n")}`);
      expect(run(result, "fives-or-sixes").map((q) => q.a)).toEqual(Array(9).fill(6));
    }
  });

  it("keep a sheet or a side all different before they avoid a seen question or the front's questions", async () => {
    // A row of the 3s or the 5s on the front and of the 5s on the back: the repeat keeps the front on its seen 3s, as the
    // 5s would repeat the back. A back row of the 8s or the 9s beside three 9s of a mixed row takes the front's 8s.
    const fivesBack = snapshotOf([{ id: "repeat-sheet", front: side([mul("threes-or-fives", [3, 5], 9, "up")]), back: side([mul("fives", [5], 7, "down")]) }]);
    const ninesBack = snapshotOf([{
      id: "repeat-sheet", front: side([mul("sevens", [7], 8, "up"), mul("sevens-to-nines", [7, 8, 9], 8, "up")]),
      back: side([mul("eights-or-nines", [8, 9], 9, "up"), mul("three-nines", [9], 3, "mixed")]),
    }]);
    for (const child of CHILDREN.slice(0, 4)) {
      for (const snapshot of [fivesBack, ninesBack]) {
        const one = await builtHistorical({ snapshot, book: bookOf("book-1", child, "repeat-sheet", 1) } as unknown as Input);
        const two = await builtHistorical({ snapshot, book: bookOf("book-2", child, "repeat-sheet", 2, historyFromBooks([one])) } as unknown as Input);
        for (const book of [one, two]) expect(new Set(book.items.filter((i) => i.side === "back").map((i) => `${i.shape} ${canonicalJson(i.question)}`)).size).toBe(20);
      }
    }
  });

  describe("do not take a run with fewer seen questions when the side or the sheet then repeats more", () => {
    /** How many products a side (or the sheet, with no side) prints more than once. */
    const copies = (book: BuiltBook, side?: "front" | "back") => {
      const keys = book.items.filter((i) => i.shape === "fact.mul" && (!side || i.side === side)).map((i) => canonicalJson(i.question));
      return keys.length - new Set(keys).size;
    };

    it.each([false, true])("allow the back run to take a front fact that still prints swapped (selection 2: %s)", async (exact) => {
      const pair = (id: string, tables: number[], result: number) => {
        const row = mul(id, tables, 1, "mixed");
        row.limits.result = { min: result, max: result };
        return row;
      };
      const fixed = (id: string) => mul(id, [9], 1, "mixed", { min: 9, max: 9 });
      const snapshot = snapshotOf([{
        id: "current",
        front: side([pair("front-two-three", [2, 3], 6), pair("front-five-six", [5, 6], 30), fixed("fixed-a"), fixed("fixed-b")]),
        back: side([mul("required", [2], 1, "mixed", { min: 3, max: 3 }), mul("fives-or-eights", [5, 8], 2, "up", { min: 6, max: 7 })]),
      }]);
      const fact = (a: number, b: number) => ({ shape: "fact.mul", key: canonicalJson({ a, b }) });
      const first = [fact(3, 2), fact(5, 6)];
      const history = {
        books: [{ bookId: "first", items: first }, { bookId: "later", items: [fact(2, 3), fact(6, 5), fact(8, 6), fact(8, 7)] }],
        lastAttempts: [{ sheetId: "current", attempt: 1, items: first.map((item, i) => ({ ...item, side: "front", rowId: i === 0 ? "front-two-three" : "front-five-six", form: item.key })) }],
        seenPhrasings: [],
      };
      const childId = CHILDREN[0];
      const own = exact ? { ...history, childId, selection: 2 } : history;
      const book = await builtHistorical({ snapshot, book: bookOf("repeat", childId, "current", 2, own) } as unknown as Input);
      expect(run(book, "front-two-three")).toEqual([{ a: 3, b: 2 }]);
      expect(run(book, "front-five-six")).toEqual([{ a: 6, b: 5 }]);
      expect(run(book, "fives-or-eights")).toEqual([{ a: 5, b: 6 }, { a: 5, b: 7 }]);
      expect([copies(book, "back"), copies(book)]).toEqual([0, 1]);
    });
    // The front prints 5 × 1 to 5 × 3 and 7 × 6. An earlier book showed 5 × 1, 3 × 1 and 3 × 2.
    const FRONT = side([mul("front-fives", [5], 3, "mixed", { min: 1, max: 3 }), mul("front-seven", [7], 1, "mixed", { min: 6, max: 6 })]);
    const PAST = side([mul("seen-five", [5], 1, "mixed", { min: 1, max: 1 }), mul("seen-three", [3], 2, "mixed", { min: 1, max: 2 })]);
    const repeatOf = async (snapshot: ReturnType<typeof snapshotOf>, child: string, books: BuiltBook[]) =>
      builtHistorical({ snapshot, book: bookOf("replay", child, "current", 2, historyFromBooks(books)) } as unknown as Input);

    it("keep the 3s on a back that can be all different, as the 5s would repeat the front three times more", async () => {
      // The back's 7s must repeat 7 × 6, so only each side is all different. The 5s have one seen question and the 3s two.
      const snapshot = snapshotOf([{ id: "past", front: PAST }, { id: "current", front: FRONT, back: side([mul("three-or-five", [3, 5], 9, "up"), mul("back-sevens", [7], 9, "up")]) }]);
      for (const child of CHILDREN.slice(0, 4)) {
        const book = await repeatOf(snapshot, child, [await builtHistorical({ snapshot, book: bookOf("earlier", child, "past", 1) } as unknown as Input)]);
        expect(run(book, "three-or-five").map((q) => q.a)).toEqual(Array(9).fill(3));
        expect([copies(book, "back"), copies(book)]).toEqual([0, 1]);
      }
    });

    /** One sum between the 7s and the 5s, so the easier 5s do not follow the 7s. */
    const separator = { id: "separator", shape: "fact.add", items: 1, limits: { tables: [2], second: { min: 1, max: 1 }, result: { min: 0, max: 20 }, order: "mixed" } };
    const repeatingBack = (tables: number[]) => side([
      mul("three-or-five", tables, 8, "up", { min: 1, max: 8 }), mul("sevens-a", [7], 3, "up", { min: 6, max: 8 }),
      mul("sevens-b", [7], 3, "up", { min: 6, max: 8 }), separator, mul("back-fives", [5], 2, "mixed", { min: 4, max: 5 }),
    ]);

    it("keep the 3s on a back that must repeat, as the 5s would repeat the back and the sheet more", async () => {
      // The two rows of 7 × 6 to 7 × 8 repeat three questions; the 5s would also repeat 5 × 4, 5 × 5 and the front's fives.
      const snapshot = snapshotOf([{ id: "past", front: PAST }, { id: "current", front: FRONT, back: repeatingBack([3, 5]) }]);
      for (const child of CHILDREN.slice(0, 4)) {
        const book = await repeatOf(snapshot, child, [await builtHistorical({ snapshot, book: bookOf("earlier", child, "past", 1) } as unknown as Input)]);
        expect(run(book, "three-or-five").map((q) => q.a)).toEqual(Array(8).fill(3));
        expect([copies(book, "back"), copies(book)]).toEqual([3, 4]);
      }
    });

    it("keep the 3s after a last attempt of the 2s, with the history of real books", async () => {
      const snapshot = snapshotOf([
        { id: "past", front: side([mul("seen-three", [3], 6, "mixed", { min: 1, max: 6 })]) },
        { id: "current", front: FRONT, back: repeatingBack([2, 3, 5]) },
      ]);
      const children = Array.from({ length: 18 }, (_, i) => `review-${i + 1}`);
      let replayed = 0;
      for (const child of children) {
        const first = await builtHistorical({ snapshot, book: bookOf("last-book", child, "current", 1) } as unknown as Input);
        if (run(first, "three-or-five")[0].a !== 2) continue;
        const book = await repeatOf(snapshot, child, [await builtHistorical({ snapshot, book: bookOf("older", child, "past", 1) } as unknown as Input), first]);
        expect(run(book, "three-or-five").map((q) => q.a)).toEqual(Array(8).fill(3));
        expect([copies(book, "back"), copies(book)]).toEqual([3, 4]);
        replayed++;
      }
      expect(replayed).toBeGreaterThan(0);
    });

    it("give the back the 5s when the front's 5 × 4 of the last attempt prints as 4 × 5, with the history of real books", async () => {
      // The front's one product is 4 × 5 or 5 × 4. Both sides print 7 × 6, so only each side is all different. The last
      // attempt printed 5 × 4 and the 6s; a later book printed 5 × 4, 4 × 5, 3 × 4 and 3 × 5. The front's 5 × 4 prints as
      // 4 × 5 on the repeat, so the 5s (one seen question) repeat nothing and the 3s (two seen) must not print.
      const pair = { ...mul("four-or-five", [4, 5], 1, "mixed"), limits: { tables: [4, 5], second: { min: 4, max: 5 }, result: { min: 20, max: 20 }, order: "mixed" } };
      const seven = (id: string) => mul(id, [7], 1, "mixed", { min: 6, max: 6 });
      const snapshot = snapshotOf([
        { id: "current", front: side([pair, seven("front-seven")]), back: side([mul("three-five-or-six", [3, 5, 6], 2, "up", { min: 4, max: 5 }), seven("back-seven")]) },
        { id: "later", front: side([[3, 5], [5, 4], [4, 5], [3, 4]].map(([a, b]) => mul(`${a}-times-${b}`, [a], 1, "mixed", { min: b, max: b }))) },
      ]);
      const children = Array.from({ length: 24 }, (_, i) => `review-${i + 1}`);
      let replayed = 0;
      for (const child of children) {
        const first = await builtHistorical({ snapshot, book: bookOf("first", child, "current", 1) } as unknown as Input);
        if (canonicalJson(run(first, "four-or-five")) !== canonicalJson([{ a: 5, b: 4 }]) || run(first, "three-five-or-six")[0].a !== 6) continue;
        const later = await builtHistorical({ snapshot, book: bookOf("later", child, "later", 1) } as unknown as Input);
        const book = await repeatOf(snapshot, child, [first, later]);
        expect(run(book, "four-or-five")).toEqual([{ a: 4, b: 5 }]);
        expect(run(book, "three-five-or-six")).toEqual([{ a: 5, b: 4 }, { a: 5, b: 5 }]);
        expect([copies(book, "back"), copies(book)]).toEqual([0, 1]);
        replayed++;
      }
      expect(replayed).toBeGreaterThan(0);
    });

    it("avoid duplicating the unswapped front when the back run blocks its swap", async () => {
      const fixed = (id: string) => mul(id, [7], 1, "mixed", { min: 6, max: 6 });
      const turnable = mul("turnable-front", [4, 7], 1, "mixed", { min: 4, max: 7 });
      turnable.limits.result = { min: 28, max: 28 };
      const snapshot = snapshotOf([
        { id: "current", front: side([turnable, fixed("front-fixed")]), back: side([
          mul("back-run", [6, 7], 1, "up", { min: 4, max: 4 }), separator,
          mul("back-mixed", [4], 1, "mixed", { min: 6, max: 7 }), fixed("back-fixed"),
        ]) },
        { id: "later", front: side([mul("seen-four", [4], 1, "mixed", { min: 6, max: 6 }), mul("seen-seven", [7], 1, "mixed", { min: 4, max: 4 })]) },
      ]);
      let replayed = 0;
      for (const child of CHILDREN) {
        const first = await builtHistorical({ snapshot, book: bookOf("first", child, "current", 1) } as unknown as Input);
        if (run(first, "turnable-front")[0].a !== 4 || run(first, "back-run")[0].a !== 6) continue;
        const later = await builtHistorical({ snapshot, book: bookOf("later", child, "later", 1) } as unknown as Input);
        const book = await repeatOf(snapshot, child, [first, later]);
        expect(run(book, "back-run")).toEqual([{ a: 7, b: 4 }]);
        expect(run(book, "turnable-front")).toEqual([{ a: 4, b: 7 }]);
        expect(run(book, "back-mixed")).toEqual([{ a: 4, b: 6 }]);
        expect([copies(book, "back"), copies(book)]).toEqual([0, 1]);
        replayed++;
      }
      expect(replayed).toBeGreaterThan(0);
    });
  });
});

it.each(["unseen", "oldest"])("finds the uniquely %s question in a 505-item skip-count space", async (mode) => {
  const source = structuredClone(factsSnapshotFixture);
  const sheet = source.sheets.find((s) => s.id === "long-counts")!;
  const limits = {
    step: { min: 2, max: 2 }, direction: "up", start: { min: 0, max: 100 }, offStep: "allowed",
    terms: { min: 5, max: 5 }, blanks: { min: 1, max: 1 }, places: { min: 1, max: 5 },
  };
  sheet.front.rows[0].limits = limits;
  const target = canonicalJson({ start: 0, step: 2, terms: 5, blanks: [2] });
  const all = Array.from({ length: 101 }, (_, start) => Array.from({ length: 5 }, (_, i) => canonicalJson({ start, step: 2, terms: 5, blanks: [i + 1] }))).flat();
  const exposures = all.filter((key) => mode === "oldest" || key !== target).map((key) => ({ shape: "count.skip", key, rank: Number(key !== target) }));
  const book = { bookId: "skip-repeat", childId: "child-a", sheets: [{ sheetId: sheet.id, attempt: 2, qr: { front: "skip-front", back: "skip-back" } }],
    history: { selection: 2, childId: "child-a", books: [], lastAttempts: [], seenPhrasings: [], exposures } };
  // History selection over one tiny space, as in the other history tests: historical content rules.
  const problem = await buildBook({ snapshot: source, book }, fake(), PART_OF_BOOK, SHAPES, HISTORICAL);
  if (problem.status !== "built") throw new Error(problem.problems.join("\n"));
  expect(problem.items.filter((item) => item.side === "front").map((item) => canonicalJson(item.question))).toContain(target);
});

describe("a book of word problems", () => {
  type StoryInput = { snapshot: typeof inventedSnapshotFixture; book: typeof inventedBookFixture & Record<string, unknown> };
  /** The sheet of word problems alone, for a child, with a change of the book. */
  const storyBook = (change: (book: StoryInput["book"]) => unknown = () => {}, childId = "story-child"): StoryInput => {
    const book = { ...structuredClone(inventedBookFixture), childId, sheets: [structuredClone(inventedBookFixture.sheets[2])] } as StoryInput["book"];
    change(book);
    return { snapshot: inventedStoryOpener(), book };
  };
  const planned = (i: StoryInput) => {
    const plan = planBook(i);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    return plan;
  };
  const storyOf = (item: { question: unknown }) => item.question as StoryQuestion;
  const textOf = (item: { face: Face }) => (item.face.kind === "story" ? `${item.face.tokens.map(tokenText).join(" ")} [${item.face.unit}]` : "");
  const children = Array.from({ length: 10 }, (_, i) => `child-${i}`);

  it("fills every story with the default scenario and the default region when the book names none", () => {
    const plan = planned(storyBook());
    for (const item of plan.items) expect(storyOf(item).region).toBe("CA");
    const words = children.flatMap((child) => planned(storyBook(() => {}, child)).items.map(textOf)).join("\n");
    for (const word of ["muffins", "stickers", "centimetres", "colourful", "litres", "toonies"]) expect(words).toContain(word);
    for (const word of ["moon rocks", "snack bars", "inches", "color", "quarts", "pennies"]) expect(words).not.toContain(word);
  });

  it("takes another approved scenario and another region pack when the book names them", () => {
    const words = (change: (book: StoryInput["book"]) => unknown) => children.flatMap((child) => planned(storyBook(change, child)).items.map(textOf)).join("\n");
    const space = words((b) => { b.scenario = "space"; });
    for (const word of ["moon rocks", "space station", "snack bars", "centimetres"]) expect(space).toContain(word);
    expect(space).not.toMatch(/\bmuffins\b|\bstickers\b/);
    const us = words((b) => { b.region = "US"; });
    for (const word of ["inches", "colorful", "quarts", "pennies", "nickels", "muffins"]) expect(us).toContain(word);
    for (const word of ["centimetres", "colourful", "litres", "toonie"]) expect(us).not.toContain(word);
  });

  it("fills every kind from a second complete scenario set supplied as data", () => {
    const input = storyBook((book) => { book.scenario = "field"; });
    const snapshot = structuredClone(input.snapshot);
    const full = snapshot.scenarios.filter((s) => s.interest === "default").map((s) => ({
      ...s, id: `field-${s.kind}`, interest: "field", place: "field",
    }));
    snapshot.scenarios.push(...full);
    const plan = planned({ ...input, snapshot });
    expect(plan.items).toHaveLength(6);
    expect(new Set(plan.items.map((item) => storyOf(item).scenario))).toEqual(new Set(full.map((s) => s.id)));
    const printed = plan.items.map((item) => {
      if (item.face.kind !== "story") throw new Error("expected a story");
      return item.face.tokens.map(tokenText).join(" ");
    });
    expect(printed.every((text) => !text.includes("[") && !text.includes("]"))).toBe(true);
    const partial = planned(storyBook((book) => { book.scenario = "space"; }));
    expect(partial.items.map((item) => storyOf(item).scenario)).toEqual(expect.arrayContaining(["station-crates", "rocket-snacks", "craft-ribbon", "picnic-juice", "piggy-bank"]));
  });

  it("prints a question of one region only in that region", () => {
    const ids = (region: string) => new Set(children.flatMap((child) => planned(storyBook((b) => { b.region = region; }, child)).items.map((i) => storyOf(i).question)));
    expect([...ids("CA")].sort()).toEqual(["half-of-them", "juice-left", "muffin-boxes", "muffins-left", "ribbon-cut", "toonie-savings"]);
    expect([...ids("US")].sort()).toEqual(["half-of-them", "juice-left", "muffin-boxes", "muffins-left", "nickels-to-pennies", "ribbon-cut"]);
  });

  it.each<[string, (book: StoryInput["book"]) => unknown, string]>([
    ["an unknown region", (b) => { b.region = "UK"; }, 'The book: the snapshot has no region pack "UK".'],
    ["a region that is no text", (b) => { b.region = 5; }, "The book: the snapshot has no region pack 5."],
    ["an unknown scenario", (b) => { b.scenario = "jungle"; }, 'The book: the snapshot has no scenario of the interest "jungle".'],
  ])("stops a book with %s", (_name, change, problem) => {
    expect(planBook(storyBook(change))).toEqual({ ok: false, problems: [problem] });
  });

  it("reads no region, scenario or word problems that an object inherits", () => {
    const names = ["region", "scenario", "questions", "scenarios", "regionPacks", "defaultRegion", "multipleOf", "regions"];
    const values: Record<string, unknown> = { region: "US", scenario: "space", questions: [], scenarios: [], regionPacks: [], defaultRegion: "US", multipleOf: 7, regions: ["US"] };
    for (const name of names) Object.defineProperty(Object.prototype, name, { value: values[name], configurable: true, writable: true });
    try {
      const plan = planned(storyBook());
      expect(plan.items.every((i) => storyOf(i).region === "CA" && !storyOf(i).scenario.includes("station") && !storyOf(i).scenario.includes("rocket"))).toBe(true);
      const plain = planBook(input());
      expect(plain.ok).toBe(true);
    } finally {
      for (const name of names) Reflect.deleteProperty(Object.prototype, name);
    }
  });

  it("stops a region or a scenario for a snapshot with no word problems, and refuses null region or scenario", () => {
    expect(planBook(input((i) => { put(i.book, "region", "CA"); }))).toEqual({ ok: false, problems: ["The book: the snapshot has no word problems, so the book has no region or scenario."] });
    expect(planBook(storyBook((b) => { put(b, "region", null); put(b, "scenario", null); }))).toEqual({
      ok: false,
      problems: [
        "The book: the snapshot has no region pack null.",
        "The book: the snapshot has no scenario of the interest null.",
      ],
    });
  });

  it("prints the half as one piece of math, and the answer is the half with its unit and worked steps", () => {
    const halves = children.flatMap((child) => planned(storyBook(() => {}, child)).items).filter((i) => storyOf(i).question === "half-of-them");
    expect(halves.length).toBeGreaterThan(5);
    for (const item of halves) {
      if (item.face.kind !== "story") throw new Error("not a story");
      const [{ value: count }] = storyOf(item).slots;
      expect(item.face.tokens.filter((t) => tokenText(t).includes("½"))).toEqual([{ kind: "math", pieces: ["½"] }]);
      expect(item.answer).toEqual({ parts: [{ name: "answer", kind: "quantity", value: String(count / 2), unit: item.face.unit }] });
      expect(item.steps).toEqual([{ text: `½ × ${count} = ${count / 2}`, marks: [] }, { text: `${count / 2} ${item.face.unit}`, marks: [] }]);
    }
  });

  it("takes the phrasings and the questions that the child has not read first, and is built when the child has read all", () => {
    // The back row asks for 2 of its 3 questions of the region, so a repeat can print the one that the child has not seen.
    const twoOfThree = (i: StoryInput) => { i.snapshot = structuredClone(i.snapshot); i.snapshot.sheets[2].back.rows[0].items = 2; return i; };
    for (const child of children) {
      const one = planned(twoOfThree(storyBook(() => {}, child)));
      const history = historyFromBooks([{ record: { bookId: "book-1" }, items: one.items }]);
      const two = planned(twoOfThree(storyBook((b) => { b.sheets[0].attempt = 2; b.history = history; }, child)));
      const read = new Set(history.seenPhrasings.map((p) => `${p.question}/${p.phrasing}`));
      expect(two.items.map((i) => `${storyOf(i).question}/${storyOf(i).phrasing}`).filter((p) => read.has(p))).toEqual([]);
      const back = (items: typeof one.items) => items.filter((i) => i.side === "back").map((i) => storyOf(i).question);
      expect(back(two.items)).toContain(["muffins-left", "juice-left", "toonie-savings"].find((q) => !back(one.items).includes(q)));
      const everything = { ...history, seenPhrasings: [...history.seenPhrasings, ...two.items.map((i) => ({ question: storyOf(i).question, phrasing: storyOf(i).phrasing }))] };
      expect(planBook(twoOfThree(storyBook((b) => { b.sheets[0].attempt = 3; b.history = everything; }, child))).ok).toBe(true);
    }
  });

  it("chooses the phrasing from the seed: the same for one child and attempt, both for many children", () => {
    const phrasings = (child: string, attempt = 1) => planned(storyBook((b) => { b.sheets[0].attempt = attempt; }, child)).items.map((i) => `${storyOf(i).question}/${storyOf(i).phrasing}`);
    expect(phrasings("child-1")).toEqual(phrasings("child-1"));
    const all = new Set(children.flatMap((child) => phrasings(child)));
    for (const question of ["muffin-boxes", "half-of-them", "ribbon-cut"]) expect([...all].filter((p) => p.startsWith(`${question}/`))).toHaveLength(2);
  });
});

/**
 * Puts an earlier sheet of the same topic before the first one, so it takes the topic opener's and the new form's
 * worked Solution (rules for every workbook, 2026-12-13) and the sheet under test keeps the layout being checked.
 */
function introducedFirst<T extends { topics: { sheets: string[] }[]; sheets: { id: string; firstPage: number }[] }>(
  snapshot: T, intro: object, book: typeof factsBookFixture) {
  const sheet = { ...snapshot.sheets[0], ...intro, id: "introduction", firstPage: 101 };
  const [topic, ...topics] = snapshot.topics;
  return {
    snapshot: { ...snapshot, topics: [{ ...topic, sheets: [sheet.id, ...topic.sheets] }, ...topics], sheets: [sheet, ...snapshot.sheets] },
    book: { ...book, sheets: [{ ...book.sheets[0], sheetId: sheet.id, qr: { front: "intro-front", back: "intro-back" } }, book.sheets[0]] },
  };
}

describe("balanced print rows", () => {
  it("moves the entire paired quotient reach below the instruction and still rejects ink inside it", async () => {
    const raw = structuredClone(factsSnapshotFixture);
    const first = raw.sheets[0];
    const snapshot = { ...raw, sheets: [{ ...first, front: {
      template: "division-review-2x3", instruction: "Calculate. Show your work.", rowFit: "balanced",
      rows: [{ id: "brackets", shape: "div.mental-bracket", items: 6, limits: {
        dividend: { min: 120, max: 999 }, divisor: { min: 2, max: 9 }, remainder: "any",
      } }],
    } }, ...raw.sheets.slice(1)] };
    const division = (id: string) => ({ ...snapshot.sheets[0].front,
      rows: [{ id, shape: "div.mental-bracket", items: 2, limits: snapshot.sheets[0].front.rows[0].limits }] });
    const facts = snapshot.sheets[0].back;
    // The sheet under test prints nearly every 5-10 fact, so the introducing row takes small facts.
    const introFacts = { ...facts, rows: [{ ...facts.rows[1], id: "intro-mixed", items: 4,
      limits: { ...facts.rows[1].limits, tables: [2, 3, 4], second: { min: 2, max: 4 } } }] };
    const request = introducedFirst(snapshot, { front: division("intro-front"), back: introFacts },
      { ...factsBookFixture, sheets: [factsBookFixture.sheets[0]] });
    const plan = planBook(request);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const renderer = fakeRenderer();
    const [front] = await fitDrawnRows(renderer, plan.pages.filter(page => page.sheetId === snapshot.sheets[0].id));
    const ink = placeTexts([front], (await renderer.report([front])).texts);
    const instructionBottom = Math.max(...ink.texts.filter(({ region }) => region.role === "instruction")
      .map(({ drawn }) => drawn.start.y + drawn.natural.below));
    const reach = front.regions.find(region => region.id.endsWith("/reach-1-quotient"))!.rect;
    const answer = front.regions.find(region => region.id.endsWith("/answer-1-quotient"))!.rect;
    expect(reach.y - instructionBottom).toBeGreaterThanOrEqual(0.49);
    expect(answer.y - reach.y).toBeCloseTo(9.6);
    const image = drawPage(front);
    expect(checkImages([front], [toPng(image)]).some(problem => problem.includes('"reach-1-quotient"'))).toBe(false);
    paint(image, { x: reach.x + 1, y: reach.y + 1, w: 2, h: 2 });
    expect(checkImages([front], [toPng(image)]).some(problem =>
      problem.includes("ink that the model does not have") && problem.includes('"reach-1-quotient"'))).toBe(true);
  });

  it("holds the empty gaps equal when the middle row is taller", () => {
    const bounds = (height: number) => ({ top: 0, bottom: height, clearAbove: 5, clearBelow: 5 });
    const rows = [bounds(20), bounds(75), bounds(35)];
    expect(rowTargets(rows, 90, 280, 23)).toEqual({ tops: [90, 137.5, 240] });
    expect(rowTargets(rows, 90, 250, 23)).toEqual({ problem: "the rows leave 12.50 points between them and need at least 23.00" });
    expect(rowTargets([bounds(20)], 90, 112, 23)).toEqual({ problem: "the row does not fit above the footer" });
  });
  it.skipIf(skipTypstTests())("rejects a moved single row beneath a worked example", async () => {
    const input = shortFactsInput("example-facts-2x7", 1);
    const snapshot = input.snapshot as { sheets: { front: { rowFit?: "balanced" }; back: object }[] };
    snapshot.sheets[0].front.rowFit = "balanced";
    // A new book's worked example states its method, and differs from the facts on the pages.
    Object.assign(snapshot.sheets[0].front, { authoredExample: { equation: "9 × 9 = 81", explanation: "Multiply the two factors." } });
    Object.assign(snapshot.sheets[0].back, { authoredExample: { equation: "9 × 8 = 72", explanation: "Multiply the two factors." } });
    const planned = planBook(input);
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const engine = await openRenderer(testAssets());
    const [front] = await fitDrawnRows(engine, [planned.pages[0]]);
    expect(front.regions.some((region) => region.role === "example")).toBe(true);
    expect(front.regions.filter((region) => region.role === "slot")).toHaveLength(1);
    const problems = async (page: PageModel) => {
      const report = await engine.report([page]);
      return drawnRowProblems([page], placeTexts([page], report.texts)).map((finding) => finding.problem);
    };
    expect(await problems(front)).toEqual([]);

    const move = <R extends { y: number }>(rect: R) => ({ ...rect, y: rect.y + 2 * ROW_FIT.measuredTolerance });
    const shifted = { ...front, regions: front.regions.map((region) => region.item
      ? { ...region, rect: move(region.rect), ink: region.ink.map((ink) => ({ ...ink, rect: move(ink.rect) })) }
      : region) };
    expect(await problems(shifted)).toEqual(["row 1 misses its measured vertical placement"]);
  });

  it.skipIf(skipTypstTests())("fits a drawn sheet and rejects a moved middle row", async () => {
    const short = shortFactsInput("facts-2x8", 8);
    const source = short.snapshot as typeof factsSnapshotFixture;
    const intro = structuredClone(source.sheets[0]);
    for (const side of [intro.front, intro.back]) side.rows[0].items = 4;
    const input = introducedFirst(source, intro, short.book as typeof factsBookFixture);
    const snapshot = { sheets: [input.snapshot.sheets[1]] } as { sheets: { front: { rowFit?: "balanced" } }[] };
    const engine = await openRenderer(testAssets());
    const baseline = await buildBook(input, engine, PART_OF_BOOK);
    snapshot.sheets[0].front.rowFit = "balanced";
    const result = await buildBook(input, engine, PART_OF_BOOK);
    expect(result.status === "built" ? [] : result.problems).toEqual([]);
    expect(baseline.status, baseline.status === "failed" ? baseline.problems.join("\n") : undefined).toBe("built");
    if (baseline.status !== "built" || result.status !== "built") return;
    const [, , front, back] = result.pages.map((p) => p.model);
    expect(back).toEqual(baseline.pages[3].model);
    expect(result.items).toEqual(baseline.items);
    expect(front.regions.find((r) => r.id.endsWith("/answer-1"))?.rect.y).not.toEqual(baseline.pages[2].model.regions.find((r) => r.id.endsWith("/answer-1"))?.rect.y);
    expect(front.regions.find((r) => r.id.endsWith("/footer"))).toEqual(baseline.pages[2].model.regions.find((r) => r.id.endsWith("/footer")));
    const slots = front.regions.filter((r) => r.role === "slot");
    const secondY = [...new Set(slots.map((slot) => slot.rect.y))][1];
    const shifted = new Set(slots.filter((slot) => slot.rect.y === secondY).map((slot) => slot.item));
    const move = <R extends { y: number }>(r: R) => ({ ...r, y: r.y + 2 * ROW_FIT.measuredTolerance });
    const tampered = { ...front, regions: front.regions.map((r) => shifted.has(r.item)
      ? { ...r, rect: move(r.rect), ink: r.ink.map((ink) => ({ ...ink, rect: move(ink.rect) })) }
      : r) };
    const report = await engine.report([tampered]);
    expect(drawnRowProblems([tampered], placeTexts([tampered], report.texts)).map((p) => p.problem)).toEqual(["row 2 misses its measured vertical placement"]);
  });
});

describe.skipIf(skipTypstTests())("with the real Typst", () => {
  it.each([
    ["Count each value in 3 -> 7 -> 11", ["Count each value", "in 3 -> 7 -> 11"]],
    ["Dividing by any 2-digit number", ["Dividing by any 2-digit number"]],
  ])("uses the drawn day-title width for %s", async (title, lines) => {
    const request = input(({ snapshot, book }) => {
      snapshot.topics[0].title = title;
      put(book.sheets[0], "startsDay", true);
    });
    const planned = planBook(request);
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const result = await buildBook(request, await openRenderer(testAssets()), PART_OF_BOOK);
    if (result.status !== "built") throw new Error(result.problems.join("\n"));
    const [front, back] = result.pages.map(page => page.model);
    const heading = front.regions.find(region => region.role === "heading");
    expect(heading?.ink.slice(1).map(mark => mark.kind === "text" ? mark.text : null)).toEqual(lines);
    expect(front.regions.filter(region => region.role !== "heading")).toEqual(planned.pages[0].regions.filter(region => region.role !== "heading"));
    expect(back).toEqual(planned.pages[1]);
  });

  it("builds Book 1, takes invented marks, builds Book 2 from the position with every check, and replays Book 1 to the same bytes", async () => {
    const renderer = await openRenderer(testAssets());
    // Every kind of question needs a Solution where a book first prints it (book-wide workbook rules), so each side
    // leaves room for one: fewer questions than a full side holds.
    const facts = structuredClone(factsSnapshotFixture);
    const rows = [[[7, 7], [6, 8]], [[7, 7], [7, 7]], [[4, 3], [4, 3]], [[7], [1, 1]]];
    rows.forEach((sides, sheet) => [facts.sheets[sheet].front, facts.sheets[sheet].back]
      .forEach((side, s) => side.rows.forEach((row, r) => { row.items = sides[s][r]; })));
    const bank = validateSnapshot(structuredClone(facts));
    if (!bank.ok) throw new Error(bank.problems.join("\n"));
    const [A, B, C, D, E] = levelOrder(bank.snapshot).map((s) => s.id);
    const qr = (book: number, sheet: number) => ({ front: `https://unicalearning.com/tutor/p/repeat-${book}-${sheet}-front`, back: `https://unicalearning.com/tutor/p/repeat-${book}-${sheet}-back` });
    const firstRequest = { bookId: "repeat-book-1", childId: "repeat-child", sheets: [A, B, C, D].map((sheetId, i) => ({ sheetId, attempt: 1, qr: qr(1, i), ...(i % 2 === 0 ? { startsDay: true } : {}) })) };
    const saved = canonicalJson({ snapshot: facts, book: firstRequest });
    const one = await built(JSON.parse(saved) as Input, renderer);
    expect(one.pages.map((p) => p.model.attempt)).toEqual(Array(8).fill(1));

    // Invented marks: A all right, B five wrong (of 28: two are allowed), C and D unmarked. Three of the eight pages are scanned.
    const itemsOf = (sheetId: string) => one.items.filter((i) => i.sheetId === sheetId);
    const marks: Record<string, ItemMark[]> = {
      [A]: itemsOf(A).map((i) => ({ itemId: i.id, firstTry: "right" })),
      [B]: itemsOf(B).slice(0, 5).map((i) => ({ itemId: i.id, firstTry: "wrong", correction: "right" })),
    };
    const results = [A, B].map((sheetId): SheetResultRecord => {
      const outcome = sheetResult(itemsOf(sheetId), marks[sheetId], { masteryPercent: 90 });
      if (!outcome.ok) throw new Error(outcome.problems.join("\n"));
      return { bookId: "repeat-book-1", sheetId, attempt: 1, result: outcome.result, itemsScored: outcome.itemsScored, mistakes: outcome.mistakes };
    });
    expect(results.map((r) => r.result)).toEqual(["mastered", "repeat"]);
    const pagesOf = (sheetId: string) => one.pages.filter((p) => p.model.sheetId === sheetId).map((p) => p.model.page) as [number, number];
    const issued = [A, B, C, D].map((sheetId) => ({ bookId: "repeat-book-1", bookNumber: 1, sheetId, attempt: 1, pages: pagesOf(sheetId) }));
    const receipts = [...pagesOf(A), pagesOf(B)[0]].map((pageNumber) => ({ bookId: "repeat-book-1", pageNumber }));
    const where = position({ childId: "repeat-child" }, issued, receipts, results, bank.snapshot);
    if (!where.ok) throw new Error(where.problems.join("\n"));
    expect(where.queue.map((q) => `${q.sheetId}#${q.attempt} ${q.reason}`)).toEqual([`${B}#2 repeat`, `${C}#2 unscanned`, `${D}#2 unscanned`, `${E}#1 new`]);
    expect(where.teamNotices).toHaveLength(2);

    const next = planNextBook({
      bookId: "repeat-book-2", childId: "repeat-child", snapshot: bank.snapshot, position: where, pagesPerDay: 4, days: 2,
      qrTokens: [0, 1, 2, 3].flatMap((i) => [qr(2, i).front, qr(2, i).back]), history: historyFromBooks([one]),
    });
    if (!next.ok) throw new Error(next.problems.join("\n"));
    const two = await built({ snapshot: facts, book: next.request } as unknown as Input, renderer);
    expect(two.pages.map((p) => [p.model.sheetId, p.model.attempt])).toEqual([B, B, C, C, D, D, E, E].map((id, i) => [id, i < 6 ? 2 : 1]));
    expect(two.pages.map((p) => p.model.captures.length)).toEqual([1, 0, 0, 0, 1, 0, 0, 0]);
    const footer = (p: PageModel) => p.regions.find((r) => r.role === "footer")?.ink.flatMap((i) => (i.kind === "text" ? [i.text] : []));
    expect(footer(two.pages[0].model)).toEqual([`Page ${pagesOf(B)[0]} · #2`]);
    expect(footer(two.pages[6].model)).toEqual([`Page ${two.pages[6].model.page}`]);
    // The repeat of B prints questions that B did not print, where its rows have them.
    const printed = (book: BuiltBook, sheetId: string) => book.items.filter((i) => i.sheetId === sheetId).map((i) => `${i.shape} ${canonicalJson(i.question)}`);
    expect(printed(two, B).filter((k) => printed(one, B).includes(k)).length).toBeLessThan(printed(two, B).length / 2);

    const again = await built(JSON.parse(saved) as Input, renderer);
    expect(Buffer.compare(again.pdf, one.pdf)).toBe(0);
    expect(again.pages.map((p, i) => Buffer.compare(p.image, one.pages[i].image))).toEqual(Array(8).fill(0));
    expect(again.record).toEqual(one.record);
  });

  it("builds a story whose number is typed notation, and the layout check compares the filled number", async () => {
    const renderer = await openRenderer(testAssets());
    const snapshot = structuredClone(inventedSnapshotFixture);
    const muffins = snapshot.questions.find((q) => q.id === "muffin-boxes");
    for (const phrasing of muffins?.phrasings ?? []) {
      (phrasing.tokens as unknown[]).splice(phrasing.tokens.findIndex((t) => t.word === "[groups]"), 1, { math: { kind: "num", text: "[groups]" } });
    }
    const book = { ...structuredClone(inventedBookFixture), sheets: [structuredClone(inventedBookFixture.sheets[2])] };
    const story = await built({ snapshot, book } as unknown as Input, renderer);
    const item = story.items.find((i) => (i.question as StoryQuestion).question === "muffin-boxes");
    if (item?.face.kind !== "story") throw new Error("no muffin story");
    const [{ value: groups }] = (item.question as StoryQuestion).slots;
    expect(item.face.tokens.filter((t) => t.notation)).toEqual([{ kind: "math", pieces: [String(groups)], notation: { kind: "num", text: String(groups) } }]);
  });

  it("the same input gives the same bytes, and another child's book has other bytes", async () => {
    const renderer = await openRenderer(testAssets());
    const few = (childId: string) => input((i) => { put(i.book, "childId", childId); for (const side of [i.snapshot.sheets[0].front, i.snapshot.sheets[0].back]) put(side, "rows", [{ ...side.rows[0], items: 2 }]); });
    const [one, two, other] = await Promise.all([built(few("child"), renderer), built(few("child"), renderer), built(few("other-child"), renderer)]);
    expect(Buffer.compare(one.pdf, two.pdf)).toBe(0);
    expect(one.pages.map((p, i) => Buffer.compare(p.image, two.pages[i].image))).toEqual([0, 0]);
    expect(Buffer.compare(one.pdf, other.pdf)).not.toBe(0);
    expect(one.pages.map((p, i) => Buffer.compare(p.image, other.pages[i].image) === 0)).toEqual([false, false]);
  });
});

it("keeps the authored sign order in a fraction review with harder questions at the end", () => {
  const { snapshot, book } = input();
  const front = snapshot.sheets[0].front;
  put(front, "template", "expressions-wide-1x10");
  const common = { whole: { min: 1, max: 4 }, common: { min: 2, max: 100 }, left: "fraction", right: "fraction", relation: "unlike" };
  const addition = { ...common, regroup: "any", reduction: "any", pairs: "any" };
  const subtraction = { ...common, borrow: "never", reduces: "allowed", equalWholes: "allowed", zero: "never" };
  const early = { min: 3, max: 5 };
  const late = { min: 7, max: 10 };
  put(front, "rows", [
    { id: "small-sum", shape: "frac.add", items: 1, limits: { ...addition, bottom: early } },
    { id: "small-difference", shape: "frac.sub", items: 1, limits: { ...subtraction, bottom: early } },
    { id: "large-sum", shape: "frac.add", items: 1, limits: { ...addition, bottom: late } },
    { id: "large-difference", shape: "frac.sub", items: 1, limits: { ...subtraction, bottom: late } },
  ]);
  const plan = planBook({ snapshot, book });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  expect(plan.items.filter((item) => item.sheetId === snapshot.sheets[0].id && item.side === "front")
    .map((item) => [item.number, item.rowId, item.shape])).toEqual([
    [1, "small-sum", "frac.add"], [2, "small-difference", "frac.sub"],
    [3, "large-sum", "frac.add"], [4, "large-difference", "frac.sub"],
  ]);
});
