import { beforeAll, describe, expect, it } from "vitest";
import { COVER_PAGES, MAX_SHEETS, MAX_TOTAL_PAGES } from "../assemble/plan-book";
import { bookCheckInput, buildBook, PART_OF_BOOK, planBook, wholeBook, type BookPlan, type BuildInput } from "../build/build-book";
import { exampleInk } from "../layout/example";
import { TEMPLATES } from "../layout/templates";
import { ANSWER_KINDS, isExampleTemplate, tokenText, wordToken, type BookItem, type FlowToken, type PageModel, type Rect, type Region } from "../contract";
import inventedBookFixture from "../fixtures/book-invented-topic.json";
import carrySnapshot from "../fixtures/snapshot.json";
import carryRequest from "../fixtures/book.json";
import inventedSnapshotFixture from "../fixtures/snapshot-invented-topic.json";
import { openRenderer } from "../render/typst";
import type { Renderer, Rendering } from "../renderer";
import { SHAPES } from "../shapes";
import { questionKey, type Shape } from "../shapes/shape";
import type { SnapshotRow, SnapshotSheet, TemplateLibrary } from "../bank/snapshot";
import type { BookHistory } from "../build/book-history";
import { fakeRenderer } from "../testing/fake-renderer";
import { FULL_SIZE_PAGES_A_DAY, fullSizeCheckInput } from "../testing/full-size-book";
import { goldenInput, SYNTHETIC_LEVELS } from "../testing/golden-books";
import { lateStartQueue, lateStartSnapshot } from "../testing/late-start";
import { exampleSheetInput, shortFactsInput } from "../testing/sample";
import { drawPage, paint, pagePng, toPng } from "../testing/raster";
import { skipTypstTests, testAssets } from "../testing/typst";
import { BOOK_CHECK_STEPS, checkBook, checkLayout, checkLevel, formatFinding, type BookCheckInput, type BookFinding } from "./book-checks";
import { pagesPerDayOf } from "./book-input";
import { placeProblems } from "./level-check";
import { attemptOf, NONE } from "./findings";
import { rowMembership } from "./membership";
import { repeatFindings } from "./repeat-rule";
import { itemRowHash, snapshotRowHashes, sourceKey } from "./source-check";

const PAGES_A_DAY = 4;
const TITLES = { source: "Source", layout: "Layout", level: "Level" } as const;

/** A golden Book 2 of the facts level, planned and drawn: the weak child repeats a sheet with the history of Book 1. */
async function goldenBook(child: "weak" | "strong"): Promise<BookCheckInput> {
  const plan = planBook(goldenInput(SYNTHETIC_LEVELS[0], child));
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return bookCheckInput(plan, await fakeRenderer().render(plan.pages), wholeBook(PAGES_A_DAY), SHAPES);
}

let weak: BookCheckInput;
let strong: BookCheckInput;
beforeAll(async () => { [weak, strong] = await Promise.all([goldenBook("weak"), goldenBook("strong")]); });

/**
 * The finding of a check and rule, with the place that the test expects. Each one names its check, sheet, page and slot,
 * on the finding and in its plain words.
 */
function named(findings: readonly BookFinding[], check: BookFinding["check"], rule: string, where: Partial<Pick<BookFinding, "sheet" | "page" | "slot">> = {}): BookFinding {
  const found = findings.find((f) => f.check === check && f.rule === rule && Object.entries(where).every(([k, v]) => f[k as keyof BookFinding] === v));
  if (!found) throw new Error(`No ${check} finding "${rule}" at ${JSON.stringify(where)} in:\n${findings.map(formatFinding).join("\n")}`);
  expect(found.sheet).toMatch(/^\S+$/);
  expect(found.slot).toMatch(/^\S+$/);
  expect(found.page === "none" || Number.isSafeInteger(found.page)).toBe(true);
  const text = formatFinding(found);
  for (const part of [`${TITLES[check]} check`, `sheet "${found.sheet}"`, `page ${found.page}`, `slot "${found.slot}"`]) expect(text).toContain(part);
  expect(text).toContain(found.message);
  return found;
}

const repeatOf = (input: BookCheckInput) => {
  const checked = input.sheets.find((s) => s.attempt >= 2);
  if (!checked) throw new Error("no repeat");
  return { checked, items: input.items.filter((i) => i.sheetId === checked.sheet.id && attemptOf(i) === checked.attempt) };
};
const rowOf = (input: BookCheckInput, item: BookItem) => repeatOf(input).checked.sheet[item.side].rows.find((r) => r.id === item.rowId)!;
const keyOf = (shape: Shape, question: unknown) => `${shape.id} ${questionKey(shape, question)}`;
const isMixed = (input: BookCheckInput, item: BookItem) => { const row = rowOf(input, item); return !row.shape.orderedRuns?.(row.limits, row.items) && Boolean(row.shape.list ?? row.shape.space); };
const withItems = (input: BookCheckInput, change: (items: BookItem[]) => void): BookCheckInput => {
  const items = input.items.map((i) => ({ ...i }));
  change(items);
  return { ...input, items };
};
const pageOf = (input: BookCheckInput, item: BookItem) => input.pages.find((p) => item.id.startsWith(`${p.id}/`))!;

describe("a good book", () => {
  it("passes all three checks: the golden books of both children, as whole planned books", () => {
    expect(checkBook(weak)).toEqual([]);
    expect(checkBook(strong)).toEqual([]);
  });

  it("gives each printed item the hash of its frozen snapshot row: its shape version, number of questions and limits", () => {
    const hashes = snapshotRowHashes(weak.snapshot);
    for (const item of weak.items) {
      const row = weak.snapshot.sheets.get(item.sheetId)![item.side].rows.find((r) => r.id === item.rowId)!;
      expect(hashes.get(sourceKey(item.sheetId, item.side, item.rowId))).toBe(itemRowHash(item, row));
    }
    expect(new Set(hashes.values()).size).toBe(hashes.size);
  });
});

describe("the source check", () => {
  it.each<[string, (items: BookItem[]) => void]>([
    ["a tampered item hash (another shape version)", (items) => { items[0].shapeVersion += 1; }],
    ["an unknown row", (items) => { items[0].rowId = "no-such-row"; }],
    ["a foreign sheet", (items) => { items[0].sheetId = "foreign-sheet"; }],
  ])("stops %s", (_name, change) => {
    const bad = withItems(weak, change);
    const finding = named(BOOK_CHECK_STEPS.source(bad), "source", "snapshot-item", { slot: "slot-1" });
    expect(finding.page).toBe(pageOf(weak, weak.items[0]).page);
  });

  it("stops a question that is not one of its frozen row, whose two answers agree", () => {
    const at = weak.items.findIndex((i) => isMixed(weak, i));
    const item = weak.items[at];
    const row = rowOf(weak, item);
    // A question of the same shape just past the row's limits (the build of 44 × 2 in a row up to 43, UNI-259 review).
    const forms = new Set((row.shape.list?.(row.limits) ?? []).map((q) => JSON.stringify(q)));
    const question = item.question as { a: number; b: number };
    const outside = Array.from({ length: 30 }, (_, k) => ({ ...question, b: question.b + k + 1 })).find((q) => !forms.has(JSON.stringify(q)));
    if (!outside || forms.size === 0 || rowMembership()(row, outside) !== false) throw new Error("no question outside the row");
    const bad = withItems(weak, (items) => { items[at] = { ...items[at], question: outside, answer: row.shape.answer(outside) }; });
    const finding = named(BOOK_CHECK_STEPS.source(bad), "source", "snapshot-item", { sheet: item.sheetId, page: pageOf(weak, item).page, slot: `slot-${item.number}` });
    expect(finding.message).toMatch(/is not a question of the snapshot row/);
  });

  it("stops a row of the book whose limits differ from its frozen row, and an item that names another row of its side", () => {
    const checked = weak.sheets[0];
    const [first] = checked.sheet.front.rows;
    const changed = { ...first, limits: { ...(first.limits as object), result: { min: 0, max: 1 } } };
    const sheets = weak.sheets.map((s) => (s === checked ? { ...s, sheet: { ...s.sheet, front: { ...s.sheet.front, rows: [changed, ...s.sheet.front.rows.slice(1)] } } } : s));
    const item = weak.items.find((i) => i.sheetId === checked.sheet.id && attemptOf(i) === checked.attempt && i.side === "front" && i.rowId === first.id)!;
    const tampered = named(BOOK_CHECK_STEPS.source({ ...weak, sheets }), "source", "snapshot-item", { slot: `slot-${item.number}`, page: pageOf(weak, item).page });
    expect(tampered.message).toMatch(/has the row hash \w+ .* and the snapshot row .* has \w+/);
    const side = checked.sheet.front.rows;
    if (side.length < 2) throw new Error("one row on the side");
    const swapped = withItems(weak, (items) => { const at = items.findIndex((i) => i.id === item.id); items[at] = { ...items[at], rowId: side[1].id }; });
    named(BOOK_CHECK_STEPS.source(swapped), "source", "snapshot-item", { sheet: item.sheetId, page: pageOf(weak, item).page });
  });

  it("stops a row that misses a question", () => {
    const [gone] = weak.items;
    const finding = named(BOOK_CHECK_STEPS.source({ ...weak, items: weak.items.slice(1) }), "source", "snapshot-item", { sheet: gone.sheetId, page: pageOf(weak, gone).page });
    expect(finding.message).toMatch(/prints \d+ questions?, and the snapshot row has \d+/);
  });

  it("stops an answer that the second computation does not agree with", () => {
    const bad = withItems(weak, (items) => { items[2].answer = { parts: [{ ...items[2].answer.parts[0], value: String(Number(items[2].answer.parts[0].value) + 1) }] }; });
    const finding = named(BOOK_CHECK_STEPS.source(bad), "source", "answer-twice", { sheet: weak.items[2].sheetId, slot: "slot-3" });
    expect(finding.message).toMatch(/by one computation and ".+" by another/);
  });

  it("stops a word problem whose page asks another question than the frozen phrasing filled for its question and numbers", async () => {
    // The sheet of word problems alone: the ribbon problem asks how long the ribbon is now, and the key is the length left.
    const book = { ...structuredClone(inventedBookFixture), childId: "story-child", sheets: [structuredClone(inventedBookFixture.sheets[2])] };
    const plan = planBook({ snapshot: inventedSnapshotFixture, book });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const input = bookCheckInput(plan, await fakeRenderer().render(plan.pages), PART_OF_BOOK, SHAPES);
    expect(checkBook(input)).toEqual([]);
    const item = input.items.find((i) => i.face.kind === "story")!;
    const asks = (tokens: FlowToken[]): FlowToken[] => {
      const at = tokens.findLastIndex((t) => tokenText(t) === "How");
      return [...tokens.slice(0, at), ...["How", "much", "was", "cut", "off?"].map(wordToken)];
    };
    // The same numbers and unit, so the second computation of the answer still agrees: only the question changed.
    const pages = input.pages.map((page) => ({
      ...page,
      regions: page.regions.map((r) => (r.item === item.id && r.role === "question" ? { ...r, ink: r.ink.map((i) => (i.kind === "flow" ? { ...i, tokens: asks(i.tokens) } : i)) } : r)),
    }));
    const finding = named(BOOK_CHECK_STEPS.source({ ...input, pages }), "source", "story-text", { sheet: item.sheetId, page: pageOf(input, item).page, slot: `slot-${item.number}` });
    expect(finding.message).toMatch(/the page prints ".*How much was cut off\?", and the frozen phrasing ".+" filled for this question prints ".+"/);
    expect(BOOK_CHECK_STEPS.source({ ...input, pages }).map((f) => f.rule)).toEqual(["story-text"]);
  });

  it("stops a repeat that prints a seen question while its row has unseen ones", () => {
    const { items } = repeatOf(weak);
    const before = new Set(weak.history?.lastAttempts.flatMap((a) => a.items.map((i) => `${i.shape} ${i.key}`)));
    const item = items.find((i) => {
      const row = rowOf(weak, i);
      const turned = row.shape.swapped?.(i.question, row.limits);
      return isMixed(weak, i) && !(turned?.inLimits && before.has(keyOf(row.shape, turned.question)));
    });
    if (!item || !weak.history) throw new Error("no unseen question to mark seen");
    const shape = rowOf(weak, item).shape;
    const history = { ...weak.history, books: [...weak.history.books, { bookId: "seen-before", items: [{ shape: shape.id, key: questionKey(shape, item.question) }] }] };
    named(BOOK_CHECK_STEPS.source({ ...weak, history }), "source", "unseen-first", { sheet: item.sheetId, slot: `slot-${item.number}` });
  });

  it("stops a question of the last attempt that prints unswapped when its swapped form is allowed", () => {
    const { checked, items } = repeatOf(weak);
    const history = weak.history;
    if (!history) throw new Error("no history");
    const onSheet = new Set(items.map((i) => keyOf(rowOf(weak, i).shape, i.question)));
    const last = history.lastAttempts.find((a) => a.sheetId === checked.sheet.id)!;
    const before = new Set(last.items.map((i) => `${i.shape} ${i.key}`));
    const item = items.find((i) => {
      const { shape, limits } = rowOf(weak, i);
      const turned = isMixed(weak, i) ? shape.swapped?.(i.question, limits) : null;
      const key = turned && keyOf(shape, turned.question);
      return turned?.inLimits && key !== keyOf(shape, i.question) && !onSheet.has(key!) && !before.has(key!);
    });
    if (!item) throw new Error("no question with a swapped form");
    const shape = rowOf(weak, item).shape;
    const seen = { shape: shape.id, key: questionKey(shape, item.question), side: item.side, rowId: item.rowId, form: JSON.stringify(item.question) };
    const changed = { ...history, lastAttempts: history.lastAttempts.map((a) => (a === last ? { ...a, items: [...a.items, seen] } : a)) };
    named(BOOK_CHECK_STEPS.source({ ...weak, history: changed }), "source", "swapped-form", { sheet: item.sheetId, slot: `slot-${item.number}` });
  });

  it("stops a repeated side that prints the questions of the last attempt in the same order", () => {
    const { checked, items } = repeatOf(weak);
    const history = weak.history;
    if (!history) throw new Error("no history");
    const front = items.filter((i) => i.side === "front");
    const pair = front.findIndex((i, n) => n > 0 && isMixed(weak, i) && front[n - 1].rowId === i.rowId && JSON.stringify(front[n - 1].question) !== JSON.stringify(i.question));
    // Two questions of one row with one difficulty can change places, so the build would have changed the order.
    const bad = withItems(weak, (all) => { const at = all.findIndex((i) => i.id === front[pair].id); all[at].difficulty = all[at - 1].difficulty; });
    const forms = front.map((i) => ({ shape: i.shape, key: questionKey(rowOf(weak, i).shape, i.question), side: i.side, rowId: i.rowId, form: JSON.stringify(i.question) }));
    const lastAttempts = history.lastAttempts.map((a) => (a.sheetId === checked.sheet.id ? { ...a, items: [...forms, ...a.items.filter((i) => i.side === "back")] } : a));
    named(BOOK_CHECK_STEPS.source({ ...bad, history: { ...history, lastAttempts } }), "source", "new-order", { sheet: checked.sheet.id, slot: `slot-${front[0].number}` });
  });

  it("stops a question twice on a sheet when its row has questions the sheet does not print", () => {
    const { items } = repeatOf(weak);
    const twin = items.findIndex((i, n) => n > 0 && isMixed(weak, i) && items[n - 1].rowId === i.rowId);
    const second = items[twin];
    const bad = withItems(weak, (all) => { const at = all.findIndex((i) => i.id === second.id); all[at] = { ...all[at], question: items[twin - 1].question, answer: items[twin - 1].answer }; });
    named(BOOK_CHECK_STEPS.source(bad), "source", "no-repeat", { sheet: second.sheetId, slot: `slot-${second.number}` });
  });
});

/** The drawing of the book with one page image changed. */
const withImage = (input: BookCheckInput, page: number, change: (canvas: ReturnType<typeof drawPage>, model: PageModel) => void): BookCheckInput => {
  const canvas = drawPage(input.pages[page]);
  change(canvas, input.pages[page]);
  const images = input.drawn.images.map((image, i) => (i === page ? toPng(canvas) : image));
  return { ...input, drawn: { ...input.drawn, images } };
};
const regionOf = (page: PageModel, role: Region["role"]) => page.regions.find((r) => r.role === role)!;
const layout = (input: BookCheckInput) => BOOK_CHECK_STEPS.layout(input);

describe("the layout check", () => {
  it("locates quiet-zone ink on the sheet, page and QR rectangle", () => {
    const pages = structuredClone(weak.pages);
    const [page] = pages;
    const qr = page.regions.find(({ role }) => role === "qr")!;
    const [first] = qr.ink;
    qr.ink.push({ ...first, rect: { ...first.rect, x: qr.rect.x } });

    const finding = named(layout({ ...weak, pages }), "layout", "page-rule", {
      sheet: page.sheetId, page: page.page, slot: "qr",
    });
    expect(finding.message).toContain('ink enters the quiet zone of "qr" at');
  });

  it("stops a fit assertion that fired: a text wider than its place", () => {
    const texts = weak.drawn.texts.map((t, i) => (i === 0 ? { ...t, natural: { ...t.natural, w: 500 } } : t));
    const finding = named(layout({ ...weak, drawn: { ...weak.drawn, texts } }), "layout", "fit", { page: weak.pages[0].page, slot: "heading" });
    expect(finding.message).toMatch(/is 500 points wide and its place is/);
  });

  it.each<[string, (page: PageModel) => { x: number; y: number }, string]>([
    ["an answer area", (page) => { const { rect } = regionOf(page, "answer"); return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }; }, "answer-1"],
    ["a reach box", (page) => { const { rect } = regionOf(page, "reach"); return { x: rect.x + 4, y: rect.y + rect.h / 2 }; }, "reach-1"],
    ["the spine zone", () => ({ x: 50, y: 400 }), "spine-zone"],
    ["the margin", (page) => ({ x: page.size.w - 18, y: 400 }), "margin"],
  ])("stops ink in %s", (_name, at, slot) => {
    const bad = withImage(weak, 0, (canvas, page) => paint(canvas, { ...at(page), w: 3, h: 3 }));
    named(layout(bad), "layout", "blank-zone-ink", { page: weak.pages[0].page, sheet: weak.pages[0].sheetId, slot });
  });

  it("stops a whole book whose pages and cover are not a multiple of 4", async () => {
    const pages = weak.pages.slice(0, 2);
    const finding = named(layout({ ...weak, pages, drawn: await fakeRenderer().render(pages) }), "layout", "page-count", { sheet: "none", page: "none", slot: "none" });
    expect(finding.message).toBe(`the book has 2 pages and ${COVER_PAGES} cover pages, 6 in all, which is not a multiple of 4`);
  });

  it("stops a whole book of more than 120 pages with its cover, and passes a part of a book", () => {
    const pages = Array.from({ length: MAX_TOTAL_PAGES - COVER_PAGES + 4 }, () => weak.pages[0]);
    const finding = named(checkLayout({ pages, items: weak.items, drawn: weak.drawn, wholeBook: true }), "layout", "page-count", { page: "none" });
    expect(finding.message).toBe(`the book has 120 pages and ${COVER_PAGES} cover pages, 124 in all, and a book has at most ${MAX_TOTAL_PAGES}`);
    expect(checkLayout({ pages, items: weak.items, drawn: weak.drawn, wholeBook: false }).filter((f) => f.rule === "page-count")).toEqual([]);
  });

  it("stops a QR code that reads another payload than its page", () => {
    const pages = weak.pages.map((p, i) => (i === 1 ? { ...p, qr: "https://unicalearning.com/tutor/p/another-page" } : p));
    const finding = named(layout({ ...weak, pages }), "layout", "qr", { page: weak.pages[1].page, slot: "qr" });
    expect(finding.message).toMatch(/^the QR code reads ".+" and must read "https:\/\/unicalearning\.com\/tutor\/p\/another-page"$/);
  });

  it("stops a page whose QR code cannot be read", () => {
    const page = weak.pages[2];
    const images = weak.drawn.images.map((image, i) => (i === 2 ? pagePng({ ...page, regions: page.regions.filter((r) => r.role !== "qr") }) : image));
    const finding = named(layout({ ...weak, drawn: { ...weak.drawn, images } }), "layout", "qr", { page: page.page, slot: "qr" });
    expect(finding.message).toBe("the image has no QR code that can be read in its box");
  });

  it("names the page of a typesetter that gives no image of it, and stops before it reads the images", () => {
    const drawn: Rendering = { ...weak.drawn, images: weak.drawn.images.map((image, i) => (i === 1 ? new Uint8Array() : image)) };
    expect(layout({ ...weak, drawn })).toEqual([{ check: "layout", rule: "typesetter", sheet: weak.pages[1].sheetId, page: weak.pages[1].page, slot: "page", message: `The typesetter gave no image of page ${weak.pages[1].page}.` }]);
  });
});

describe("the level check", () => {
  it("stops a sheet that is not of the child's level", () => {
    const foreign = { ...weak.sheets[1], sheet: { ...weak.sheets[1].sheet, id: "foreign-sheet" } };
    named(checkLevel({ ...weak, sheets: [weak.sheets[0], foreign] }), "level", "in-level", { sheet: "foreign-sheet", page: "none", slot: "page" });
    const page = { ...weak.pages[3], sheetId: "another-level-sheet" };
    named(checkLevel({ ...weak, pages: [...weak.pages.slice(0, 3), page] }), "level", "in-level", { sheet: "another-level-sheet", page: page.page, slot: "page" });
  });

  it("stops new sheets out of the level order", () => {
    const sheets = [...strong.sheets].reverse().map((s, i) => ({ ...s, startsDay: i === 0 }));
    named(checkLevel({ ...strong, sheets }), "level", "order", { sheet: strong.sheets[0].sheet.id, page: strong.pages[0].page, slot: "page" });
  });

  it("stops a new sheet before a repeat", () => {
    const sheets = [...weak.sheets].reverse().map((s, i) => ({ ...s, startsDay: i === 0 }));
    const repeat = weak.sheets[0];
    const finding = named(checkLevel({ ...weak, sheets }), "level", "repeats-first", { sheet: repeat.sheet.id, page: weak.pages[0].page });
    expect(finding.message).toBe(`attempt ${repeat.attempt} of this sheet comes after a new sheet, and repeats come first`);
  });

  it("stops pages a day that differ from the number set for the book, and a day that starts in the wrong place", () => {
    const finding = named(checkLevel({ ...weak, ...wholeBook(8) }), "level", "pages-a-day", { sheet: weak.sheets[0].sheet.id, page: weak.pages[0].page, slot: "time-log" });
    expect(finding.message).toBe("day 1 has 4 pages, and this book has 8 pages a day");
    // 2 pages a day of 1 day is 1 sheet, and the book takes 1 more so that it has an even number: 4 pages on its last day.
    expect(checkLevel({ ...weak, ...wholeBook(2) })).toEqual([]);
    const split = weak.sheets.map((s) => ({ ...s, startsDay: true }));
    named(checkLevel({ ...weak, sheets: split }), "level", "pages-a-day", { sheet: weak.sheets[1].sheet.id, page: weak.pages[2].page });
    const late = weak.sheets.map((s) => ({ ...s, startsDay: false }));
    named(checkLevel({ ...weak, sheets: late }), "level", "pages-a-day", { sheet: weak.sheets[0].sheet.id, page: weak.pages[0].page });
  });

  it("passes a short last day only in a book that ends its level, and holds every other book to whole days", () => {
    // 8 pages a day from topic 19 of the late-start level: 4 days of 4 sheets and a last day of 4, or of 2 when it is short.
    const planOf = (queue: readonly { sheetId: string }[], lengths: readonly number[]) => {
      const starts = lengths.flatMap((n) => Array.from({ length: n }, (_, i) => i === 0));
      const sheets = queue.slice(0, starts.length).map(({ sheetId }, i) => ({ sheetId, attempt: 1, qr: { front: `https://unicalearning.com/tutor/p/f${i}`, back: `https://unicalearning.com/tutor/p/b${i}` }, ...(starts[i] ? { startsDay: true } : {}) }));
      const plan = planBook({ snapshot: lateStartSnapshot(), book: { bookId: "late-book", childId: "child-1", sheets } });
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      return { ...plan.source, pages: plan.pages, items: plan.items };
    };
    const short = [4, 4, 4, 4, 2];
    const toEnd = lateStartQueue(19);
    expect(checkLevel({ ...planOf(toEnd.slice(2), short), ...wholeBook(8) })).toEqual([]);
    const notEnd = planOf(toEnd, short);
    const finding = named(checkLevel({ ...notEnd, ...wholeBook(8) }), "level", "pages-a-day", { sheet: toEnd[16].sheetId, slot: "time-log" });
    expect(finding.message).toBe("day 5 has 4 pages, and this book has 8 pages a day");
    // A book that ends its level still has whole days before its last day, and no last day longer than one extra sheet.
    named(checkLevel({ ...planOf(toEnd.slice(2), [4, 2, 4, 4, 4]), ...wholeBook(8) }), "level", "pages-a-day", { sheet: toEnd[6].sheetId });
    named(checkLevel({ ...planOf(toEnd.slice(2), [4, 4, 4, 6]), ...wholeBook(8) }), "level", "pages-a-day", { sheet: toEnd[14].sheetId });
  });

  it("runs the order and the days only for a whole planned book, and the order of the pages for every book", () => {
    const sheets = [...weak.sheets].reverse();
    const rules = (findings: readonly BookFinding[]) => [...new Set(findings.map((f) => f.rule))].sort();
    expect(rules(checkLevel({ ...weak, sheets, ...PART_OF_BOOK }))).toEqual(["page-order"]);
    expect(rules(checkLevel({ ...weak, sheets }))).toEqual(["page-order", "pages-a-day", "repeats-first"]);
  });
});

/** A sheet of one row on its front, for the repeat rule on its own. */
function oneRowSheet(shapeId: string, rawLimits: unknown, items: number): { sheet: SnapshotSheet; row: SnapshotRow } {
  const shape = SHAPES.get(shapeId)!;
  const read = shape.readLimits(rawLimits);
  if (!read.ok) throw new Error(read.problem);
  const row: SnapshotRow = { id: "row-1", shape, limits: read.limits, items };
  const side = (rows: SnapshotRow[]) => ({ instruction: "Work.", template: {} as SnapshotSheet["front"]["template"], rows });
  return { row, sheet: { id: "sheet-1", topic: { id: "t", code: "3-1", title: "T" }, firstPage: 1, front: side([row]), back: side([]) } };
}
const printed = (row: SnapshotRow, attempt: number, questions: unknown[]): BookItem[] => questions.map((question, i) => ({
  id: `sheet-1/${attempt}/front/${i + 1}`, sheetId: "sheet-1", side: "front", rowId: row.id, number: i + 1, shape: row.shape.id, shapeVersion: row.shape.version,
  question, face: row.shape.face(question), answer: row.shape.answer(question), steps: [], difficulty: row.shape.difficulty(question),
}));
const seenIn = (row: SnapshotRow, questions: unknown[]): BookHistory => ({ books: [{ bookId: "book-1", items: questions.map((q) => ({ shape: row.shape.id, key: questionKey(row.shape, q) })) }], lastAttempts: [], seenPhrasings: [] });
const placeOfItem = (item: BookItem) => ({ sheet: item.sheetId, page: 1, slot: `slot-${item.number}` });
const repeats = (sheet: SnapshotSheet, attempt: number, items: BookItem[], history: BookHistory | null) =>
  repeatFindings({ sheets: [{ sheet, attempt, startsDay: true }], items, history }, placeOfItem, rowMembership());

describe("the repeat rule on a large space and on a row in order", () => {
  // 2 to 4 digits by 1 digit: 79,920 questions, more than the check reads whole.
  const wide = oneRowSheet("mul.column", {
    digits: { min: 2, max: 4 }, a: { min: 10, max: 9999 }, b: { min: 2, max: 9 }, carries: { min: 0, max: 3 }, carryIntoTens: { min: 0, max: 8 },
    carryIntoHundreds: { min: 0, max: 8 }, carryIntoThousands: { min: 0, max: 8 }, product: { min: 10, max: 99_999 }, zeroInProduct: "allowed", wholeTens: "allowed",
  }, 4);

  it("stops a question twice on a sheet of a space too large to read whole", () => {
    expect(wide.row.shape.space!(wide.row.limits).count).toBeGreaterThan(20_000);
    const items = printed(wide.row, 1, [{ a: 22, b: 2 }, { a: 22, b: 2 }, { a: 31, b: 3 }, { a: 45, b: 4 }]);
    expect(repeats(wide.sheet, 1, items, null)).toEqual([expect.objectContaining({ check: "source", rule: "no-repeat", slot: "slot-2" })]);
    expect(repeats(wide.sheet, 1, printed(wide.row, 1, [{ a: 22, b: 2 }, { a: 23, b: 2 }, { a: 31, b: 3 }, { a: 45, b: 4 }]), null)).toEqual([]);
  });

  it("stops a seen question on a repeat when the large space has unseen ones, and passes unseen questions", () => {
    const questions = [{ a: 22, b: 2 }, { a: 23, b: 2 }, { a: 31, b: 3 }, { a: 45, b: 4 }];
    const items = printed(wide.row, 2, questions);
    expect(repeats(wide.sheet, 2, items, seenIn(wide.row, [questions[1]]))).toEqual([expect.objectContaining({ rule: "unseen-first", slot: "slot-2" })]);
    expect(repeats(wide.sheet, 2, items, seenIn(wide.row, [{ a: 99, b: 9 }]))).toEqual([]);
  });

  // The tables of 5 and of 6 in order: each table is one run of 9.
  const ordered = oneRowSheet("fact.mul", { tables: [5, 6], second: { min: 1, max: 9 }, result: { min: 0, max: 100 }, order: "up" }, 9);
  const [fives, sixes] = ordered.row.shape.orderedRuns!(ordered.row.limits, 9)!;

  it("stops a row in order that prints no run of its table, and passes a run", () => {
    expect(repeats(ordered.sheet, 1, printed(ordered.row, 1, [...fives].reverse()), null)).toEqual([expect.objectContaining({ rule: "ordered-run", slot: "slot-1" })]);
    expect(repeats(ordered.sheet, 1, printed(ordered.row, 1, sixes), null)).toEqual([]);
  });

  it("stops a repeat of a row in order that prints its seen table while a run of its table is unseen", () => {
    expect(repeats(ordered.sheet, 2, printed(ordered.row, 2, fives), seenIn(ordered.row, fives))).toEqual([expect.objectContaining({ rule: "unseen-first", slot: "slot-1" })]);
    expect(repeats(ordered.sheet, 2, printed(ordered.row, 2, fives), seenIn(ordered.row, [...fives, ...sixes]))).toEqual([]);
    expect(repeats(ordered.sheet, 2, printed(ordered.row, 2, sixes), seenIn(ordered.row, fives))).toEqual([]);
  });

  it("stops a repeat of a row in order whose run has more seen questions than another legal run", () => {
    // Both tables were seen in part: 3 questions of the 5s and 1 of the 6s. The 6s are the better choice.
    const history = seenIn(ordered.row, [...fives.slice(0, 3), sixes[0]]);
    expect(repeats(ordered.sheet, 2, printed(ordered.row, 2, fives), history)).toEqual([expect.objectContaining({ rule: "unseen-first", slot: "slot-1" })]);
    expect(repeats(ordered.sheet, 2, printed(ordered.row, 2, sixes), history)).toEqual([]);
  });

  it("stops a repeat of a row in order that prints the run of the last attempt when another run is no worse", () => {
    const shape = ordered.row.shape;
    const lastOf = (questions: unknown[]): BookHistory => ({
      books: [{ bookId: "book-1", items: [...fives, ...sixes].map((q) => ({ shape: shape.id, key: questionKey(shape, q) })) }],
      lastAttempts: [{ sheetId: "sheet-1", attempt: 1, items: questions.map((q) => ({ shape: shape.id, key: questionKey(shape, q), side: "front" as const, rowId: ordered.row.id, form: JSON.stringify(q) })) }],
      seenPhrasings: [],
    });
    expect(repeats(ordered.sheet, 2, printed(ordered.row, 2, fives), lastOf(fives))).toEqual([expect.objectContaining({ rule: "new-order", slot: "slot-1" })]);
    expect(repeats(ordered.sheet, 2, printed(ordered.row, 2, sixes), lastOf(fives))).toEqual([]);
  });

  it("stops a sheet whose rows in order print one table on both sides while another table is free", () => {
    // The same row of the 5s and 6s on the front and on the back: the back must print the other table.
    const both: SnapshotSheet = { ...ordered.sheet, back: { ...ordered.sheet.back, rows: [ordered.row] } };
    const onBack = (questions: unknown[]) => printed(ordered.row, 1, questions).map((item, i) => ({ ...item, id: `sheet-1/1/back/${i + 10}`, side: "back" as const, number: i + 10 }));
    const same = [...printed(ordered.row, 1, fives), ...onBack(fives)];
    const found = repeats(both, 1, same, null);
    expect(found).toEqual([expect.objectContaining({ rule: "no-repeat", slot: "slot-10" })]);
    expect(found[0].message).toBe('the row "row-1" in order prints questions that another row in order of the sheet prints, and its table has a run with fewer of them');
    expect(repeats(both, 1, [...printed(ordered.row, 1, fives), ...onBack(sixes)], null)).toEqual([]);
  });

  /** A sheet of the given rows, and the items that print the given questions of each row, numbered down each side. */
  const rowOf = (id: string, rawLimits: unknown, items: number): SnapshotRow => ({ ...oneRowSheet("fact.mul", rawLimits, items).row, id });
  const facts = (tables: number[], order: string, second = { min: 1, max: 9 }) => ({ tables, second, result: { min: 0, max: 100 }, order });
  const sheetOf = (front: SnapshotRow[], back: SnapshotRow[]): SnapshotSheet => {
    const { sheet } = oneRowSheet("fact.mul", facts([5], "up"), 9);
    return { ...sheet, front: { ...sheet.front, rows: front }, back: { ...sheet.back, rows: back } };
  };
  const itemsOf = (attempt: number, sides: Record<"front" | "back", [SnapshotRow, unknown[]][]>): BookItem[] => (["front", "back"] as const).flatMap((side) =>
    sides[side].flatMap(([row, questions]) => questions.map((question) => ({ row, question }))).map(({ row, question }, i): BookItem => ({
      ...printed(row, attempt, [question])[0], id: `sheet-1/${attempt}/${side}/${i + 1}`, side, number: i + 1 })));
  const tableOf = (a: number, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ a, b: from + i }));

  it("stops a row in order that shares questions with a later row in order while its other table is free", () => {
    // The first row may print the 3s or the 5s, the two after it only the 3s: the first row must print the 5s.
    const [flexible, threesA, threesB] = [rowOf("flexible", facts([3, 5], "up"), 6), rowOf("threes-a", facts([3], "up"), 6), rowOf("threes-b", facts([3], "up"), 6)];
    const sheet = sheetOf([flexible, threesA, threesB], []);
    const tampered = itemsOf(1, { front: [[flexible, tableOf(3, 1, 6)], [threesA, tableOf(3, 4, 9)], [threesB, tableOf(3, 1, 6)]], back: [] });
    expect(repeats(sheet, 1, tampered, null)).toContainEqual(expect.objectContaining({ rule: "no-repeat", slot: "slot-1" }));
    expect(repeats(sheet, 1, itemsOf(1, { front: [[flexible, tableOf(5, 1, 6)], [threesA, tableOf(3, 4, 9)], [threesB, tableOf(3, 1, 6)]], back: [] }), null)).toEqual([]);
  });

  it("stops a repeat of a row in order with two questions seen long ago while a run has one seen in a newer book", () => {
    const old = seenIn(ordered.row, fives.slice(0, 2));
    const history: BookHistory = { ...old, books: [...old.books, { bookId: "book-2", items: [{ shape: "fact.mul", key: questionKey(ordered.row.shape, sixes[0]) }] }] };
    expect(repeats(ordered.sheet, 2, printed(ordered.row, 2, fives), history)).toEqual([expect.objectContaining({ rule: "unseen-first", slot: "slot-1" })]);
    expect(repeats(ordered.sheet, 2, printed(ordered.row, 2, sixes), history)).toEqual([]);
  });

  it("passes a run in order whose better run would repeat a question that another row of the sheet prints, and stops it when that row does not", () => {
    // The front may print the 3s or the 5s and the back prints the 5s. On a repeat the 3s are all seen and were the last
    // run, but the 5s would repeat the questions of the back: the 3s stay. With a back of the 4s, the 5s beat the 3s.
    const front = rowOf("threes-or-fives", facts([3, 5], "up"), 9);
    const [fivesBack, foursBack] = [rowOf("fives-back", facts([5], "down"), 7), rowOf("fours-back", facts([4], "down"), 7)];
    const threes = tableOf(3, 1, 9);
    const shape = front.shape;
    const history: BookHistory = {
      books: [{ bookId: "book-1", items: threes.map((q) => ({ shape: shape.id, key: questionKey(shape, q) })) }],
      lastAttempts: [{ sheetId: "sheet-1", attempt: 1, items: threes.map((q) => ({ shape: shape.id, key: questionKey(shape, q), side: "front" as const, rowId: front.id, form: JSON.stringify(q) })) }],
      seenPhrasings: [],
    };
    const down = (a: number) => tableOf(a, 3, 9).reverse();
    expect(repeats(sheetOf([front], [fivesBack]), 2, itemsOf(2, { front: [[front, threes]], back: [[fivesBack, down(5)]] }), history)).toEqual([]);
    expect(repeats(sheetOf([front], [foursBack]), 2, itemsOf(2, { front: [[front, threes]], back: [[foursBack, down(4)]] }), history)).toEqual([expect.objectContaining({ rule: "unseen-first", slot: "slot-1" })]);
  });

  it("passes a back row in order that shares the front's questions when its other table would repeat a question of its own side", () => {
    // The back row may print the 8s or the 9s; a mixed row of the back prints three 9s, and the front prints the 8s. The
    // 9s would repeat the mixed row's questions on the back, so the 8s stay. With no 9s on the back, the 9s beat the 8s.
    const [frontEights, back, mixedNines, mixedSevens] = [rowOf("eights", facts([8], "up"), 9), rowOf("eights-or-nines", facts([8, 9], "up"), 9), rowOf("nines", facts([9], "mixed"), 3), rowOf("sevens", facts([7], "mixed"), 3)];
    const eights = tableOf(8, 1, 9);
    const sheetWith = (mixed: SnapshotRow, questions: unknown[]) => repeats(sheetOf([frontEights], [back, mixed]), 1, itemsOf(1, { front: [[frontEights, eights]], back: [[back, eights], [mixed, questions]] }), null);
    expect(sheetWith(mixedNines, tableOf(9, 1, 3))).toEqual([]);
    expect(sheetWith(mixedSevens, tableOf(7, 1, 3))).toEqual([expect.objectContaining({ rule: "no-repeat", slot: "slot-1" })]);
  });
});

describe("the order of the pages and the place of a typesetter's page", () => {
  it("stops pages drawn in another order than the planned sheets, with repeats first in the plan", () => {
    const [front, back, ...rest] = weak.pages;
    const pages = [...rest.slice(0, 2), front, back, ...rest.slice(2)];
    const finding = named(checkLevel({ ...weak, pages }), "level", "page-order", { page: pages[0].page, sheet: pages[0].sheetId, slot: "page" });
    expect(finding.message).toMatch(/^page 1 of the book prints the front of attempt \d+ of ".+", and the plan has the front of attempt 2 of ".+" there$/);
  });

  it("stops a page that prints another template than the plan of its side, though the page breaks no page rule", async () => {
    const planOf = (template: string) => {
      const plan = planBook(shortFactsInput(template));
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      return plan;
    };
    // The plan has the open example sheet; the pages print the boxed fact grid, with no worked example and two answer boxes.
    const planned = planOf("example-facts-2x7-open");
    const emitted = planOf("facts-2x10");
    expect(checkBook(bookCheckInput(planned, await fakeRenderer().render(planned.pages), PART_OF_BOOK))).toEqual([]);
    const swapped = { ...bookCheckInput(emitted, await fakeRenderer().render(emitted.pages), PART_OF_BOOK), ...planned.source };
    const findings = checkBook(swapped);
    expect(findings.map((f) => [f.check, f.rule, f.page])).toEqual(emitted.pages.map((p) => ["level", "page-template", p.page]));
    const [front] = emitted.pages;
    const finding = named(findings, "level", "page-template", { sheet: front.sheetId, page: front.page, slot: "page" });
    expect(finding.message).toBe(`page 1 of the book prints the template "facts-2x10", and the plan has the template "example-facts-2x7-open" for the front of "${front.sheetId}"`);
  });

  describe("each question in the place of its planned template", () => {
    const plannedOf = (input: BuildInput, templates?: TemplateLibrary) => {
      const plan = planBook(input, SHAPES, templates);
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      return plan;
    };
    const checked = async (plan: BookPlan, pages = plan.pages, source = plan.source) =>
      checkBook({ ...bookCheckInput(plan, await fakeRenderer().render(pages), PART_OF_BOOK), pages, ...source });
    const places = (findings: readonly BookFinding[]) => findings.map((f) => [f.check, f.rule, f.page, f.slot]);
    const moveRegion = (region: Region, dx: number, dy: number): Region => ({
      ...region, rect: { ...region.rect, x: region.rect.x + dx, y: region.rect.y + dy }, ink: region.ink.map((ink) => ({ ...ink, rect: { ...ink.rect, x: ink.rect.x + dx, y: ink.rect.y + dy } })),
    });

    it("stops an example sheet of stacks drawn with the wider answer boxes of another template under its own id", async () => {
      const planned = plannedOf(exampleSheetInput("example-columns-2x3"));
      expect(await checked(planned)).toEqual([]);
      // The stacks of example-columns-wide-2x3 have wider answer boxes in the same slots; the page keeps the planned id.
      const wide = plannedOf(exampleSheetInput("example-columns-wide-2x3"));
      const pages = wide.pages.map((page) => ({ ...page, template: planned.pages.find((p) => p.id === page.id)?.template ?? page.template }));
      const [front] = pages;
      const numbers = planned.items.filter((item) => item.id.startsWith(`${front.id}/`)).map((item) => item.number);
      const findings = await checked(planned, pages);
      expect(places(findings)).toEqual(numbers.map((n) => ["level", "page-template", front.page, `slot-${n}`]));
      const [answer] = front.regions.filter((r) => r.role === "answer");
      expect(answer.rect.w).toBeCloseTo(115.4125, 4);
      // The wider stack stands over the wider box, so its face is the first part that is not where the plan puts it.
      expect(findings[0].message).toMatch(/^question \d+ has "question-\d+" at \([\d.]+, [\d.]+, 115\.41\d* by [\d.]+\), and its place on the template "example-columns-2x3" puts it at \([\d.]+, [\d.]+, 80\.2075 by [\d.]+\)$/);
    });

    it.each(["front", "back"] as const)("stops two facts of example-facts-2x7-open read out of order on the %s: question 1 on the right, question 2 on the left", async (side) => {
      const planned = plannedOf(shortFactsInput("example-facts-2x7-open"));
      const page = planned.pages.find((p) => p.side === side)!;
      const [first, second] = page.regions.filter((r) => r.role === "slot");
      const [dx, dy] = [second.rect.x - first.rect.x, second.rect.y - first.rect.y];
      const swapped = { ...page, regions: page.regions.map((r) => (r.item === first.item ? moveRegion(r, dx, dy) : r.item === second.item ? moveRegion(r, -dx, -dy) : r)) };
      const findings = await checked(planned, planned.pages.map((p) => (p === page ? swapped : p)));
      expect(places(findings)).toEqual([1, 2].map((n) => ["level", "page-template", page.page, `slot-${n}`]));
    });

    it.each(["facts-2x10", "facts-2x10-open", "example-facts-2x7", "example-facts-2x7-open"].flatMap((t) => [[t, 0], [t, 1]] as const))("stops a page of %s (side %i) with its two facts in one wide column", (template, index) => {
      const planned = plannedOf(shortFactsInput(template));
      const page = structuredClone(planned.pages[index]);
      // Each fact has its label at the left edge of the left column and its answer area in the right column, one below the other.
      const [first, second] = page.regions.filter((r) => r.role === "slot");
      const [left, across, dy, shift] = [first.rect.x, second.rect.x + second.rect.w - first.rect.x, first.rect.y + first.rect.h - second.rect.y, second.rect.x - first.rect.x];
      page.regions = page.regions.map((r) => {
        if (r.item === second.item) return moveRegion(r, r.role === "label" ? -shift : 0, dy);
        return r.item === first.item && (r.role === "question" || r.role === "answer" || r.role === "reach") ? moveRegion(r, shift, 0) : r;
      });
      for (const slot of page.regions.filter((r) => r.role === "slot")) slot.rect = { ...slot.rect, x: left, w: across };
      const pages = planned.pages.map((p, i) => (i === index ? page : p));
      expect(places(checkLevel({ ...planned.source, pages, items: planned.items, ...PART_OF_BOOK }))).toEqual([1, 2].map((n) => ["level", "page-template", page.page, `slot-${n}`]));
    });

    it("judges a page by the template library that the planner read: a supplied fact grid with its right column 4 points to the left", async () => {
      const input = shortFactsInput("facts-2x10", 20);
      const base = TEMPLATES.get("facts-2x10")!;
      const shifted = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(shifted);
        if (!value || typeof value !== "object") return value;
        if ("x" in value && typeof value.x === "number") return { ...value, x: value.x - 4 };
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shifted(v)]));
      };
      const side = (s: "front" | "back") => ({ ...base.sides[s], places: base.sides[s].places.map((p, i) => (i < 10 ? p : (shifted(p) as typeof p))) });
      const library: TemplateLibrary = new Map([...TEMPLATES, ["facts-2x10", { ...base, sides: { front: side("front"), back: side("back") } }]]);
      const supplied = plannedOf(input, library);
      expect(await checked(supplied)).toEqual([]);
      // The plan reads a frozen copy of the supplied template: a later change to the library or to the plan's template
      // cannot make the template agree with a page, and the caller's own objects stay as they were.
      const read = supplied.source.sheets[0].sheet.front.template;
      expect(read).not.toBe(library.get("facts-2x10"));
      expect(read).toEqual(library.get("facts-2x10"));
      expect(() => { read.sides.front.places[10].slot.x -= 4; }).toThrow(TypeError);
      expect(Object.isFrozen(library.get("facts-2x10")!.sides.front.places[10].slot)).toBe(false);
      // The pages of the built-in grid do not stand where the supplied plan puts them: the right column is 4 points off.
      const builtIn = plannedOf(input);
      const findings = await checked(supplied, builtIn.pages);
      expect(places(findings)).toEqual(builtIn.pages.flatMap((p) => Array.from({ length: 10 }, (_, i) => ["level", "page-template", p.page, `slot-${i + 11}`])));
    });

    it("stops the worked example of the front of example-facts-2x7-open printed 60 points low while the back keeps its place", async () => {
      const planned = plannedOf(shortFactsInput("example-facts-2x7-open"));
      const [front, back] = planned.pages;
      const panelOf = (page: PageModel) => page.regions.find((r) => r.role === "example")!;
      expect([panelOf(front).rect.y, panelOf(back).rect.y]).toEqual([96, 96]);
      const low = { ...front, regions: front.regions.map((r) => (r.role === "example" ? moveRegion(r, 0, 60) : r)) };
      const findings = await checked(planned, [low, back]);
      // Moved down, the box also stands over the first questions, which the rules of a page find too.
      expect(places(findings)).toEqual([["layout", "page-rule", front.page, "example"], ["level", "page-template", front.page, "example"]]);
      expect(findings[1].message).toMatch(/^the example panel is at \([\d.]+, 156, [\d.]+ by [\d.]+\), and the template "example-facts-2x7-open" puts it at \([\d.]+, 96, [\d.]+ by [\d.]+\)$/);
    });

    /**
     * A typesetter that changes rectangles of the pages in place before it draws them, as a careless step after planning
     * would: each rectangle object once, wherever the page holds it (a region and its ink may hold the same one).
     */
    const changingInPlace = (pick: (pages: readonly PageModel[]) => Region[], change: (rect: Rect) => void): Renderer => {
      const fake = fakeRenderer();
      return { ...fake, render: (pages) => {
        for (const rect of new Set(pick(pages).flatMap((r) => [r.rect, ...r.ink.map((ink) => ink.rect)]))) change(rect);
        return fake.render(pages);
      } };
    };
    const builtPlaces = async (input: BuildInput, renderer: Renderer) => {
      const result = await buildBook(input, renderer, PART_OF_BOOK);
      return { status: result.status, places: result.status === "failed" ? places(result.findings ?? []) : [], findings: result.status === "failed" ? result.findings ?? [] : [] };
    };

    it("stops the worked example of example-facts-2x7-open and its label moved 60 points down in place on the page model", async () => {
      const input = shortFactsInput("example-facts-2x7-open");
      const [front] = plannedOf(input).pages;
      const built = await builtPlaces(input, changingInPlace((pages) => pages[0].regions.filter((r) => r.role === "example"), (rect) => { rect.y += 60; }));
      // Moved down, the box also stands over the first questions, which the rules of a page find too.
      expect(built.places).toEqual([["layout", "page-rule", front.page, "example"], ["level", "page-template", front.page, "example"]]);
      expect(built.findings[1].message).toMatch(/^the example panel is at \([\d.]+, 156, [\d.]+ by [\d.]+\), and the template "example-facts-2x7-open" puts it at \([\d.]+, 96, [\d.]+ by [\d.]+\)$/);
      // The template, and the boxed sheet that it comes from, keep their panel.
      for (const id of ["example-facts-2x7-open", "example-facts-2x7"]) expect(TEMPLATES.get(id)!.sides.front.example!.y, id).toBe(96);
    });

    it.each([
      ["a slot 1 point taller (130 to 131)", ["slot"], (rect: Rect) => { rect.h += 1; }],
      ["an answer area and its reach 4 points wider", ["answer", "reach"], (rect: Rect) => { rect.w += 4; }],
    ] as const)("stops a stack of example-columns-2x3 with %s in place on the page model", async (_name, roles, change) => {
      const input = exampleSheetInput("example-columns-2x3");
      const [front] = plannedOf(input).pages;
      const first = (page: PageModel) => page.regions.find((r) => r.role === "slot")!.item;
      const pick = (pages: readonly PageModel[]) => pages[0].regions.filter((r) => r.item === first(pages[0]) && (roles as readonly string[]).includes(r.role));
      const number = plannedOf(input).items.find((item) => item.id === first(front))!.number;
      if (roles[0] === "slot") expect(pick([front])[0].rect.h).toBe(130);
      const built = await builtPlaces(input, changingInPlace(pick, change));
      expect(built.places).toContainEqual(["level", "page-template", front.page, `slot-${number}`]);
      // A wider reach also enters the work area beside it, which the rules of a page find too.
      expect(built.places.filter(([check]) => check !== "level")).toEqual(roles[0] === "slot" ? [] : [["layout", "page-rule", front.page, `work-${number}`]]);
    });

    it("prints working and labelled answers for a multi-equation example", () => {
      const box = TEMPLATES.get("example-worked-polynomials-1x3")!.sides.front.example!;
      const ink = exampleInk(box, {
        face: { kind: "fields", prompt: "x+2y+3z=21;2x+3y+3z=31;4x+y+3z=43",
          rows: ["x", "y", "z"].map(variable => ({ label: variable + "=", blank: variable })) },
        answer: { parts: [{ name: "x", kind: "fraction", value: "8" }, { name: "y", kind: "fraction", value: "2" },
          { name: "z", kind: "fraction", value: "3" }] },
        steps: [{ text: "Subtract the first equation from the other two.", marks: [] }, { text: "8, 2, 3", marks: [] }],
      });
      expect(ink.flatMap(mark => mark.kind === "text" ? [mark.text] : [])).toEqual([
        "Solution", "x+2y+3z=21, 2x+3y+3z=31, 4x+y+3z=43",
        "Subtract the first equation from the other two.", "x = 8, y = 2, z = 3",
      ]);
    });

    it("finds the worked example of each side of every example template only in its planned place", () => {
      const [page] = plannedOf(shortFactsInput("facts-2x10")).pages;
      const examples = [...TEMPLATES.values()].filter((t) => t.sides.front.example);
      expect(examples.map(({ id }) => id)).toEqual([...TEMPLATES.keys()].filter(isExampleTemplate));
      for (const template of examples) {
        for (const side of ["front", "back"] as const) {
          const rect = template.sides[side].example!;
          const panel: Region = { id: `${page.id}/example`, role: "example", rect, item: null, part: null, ink: exampleInk(rect, null) };
          const problems = (regions: Region[]) => placeProblems({ ...page, side, template: template.id, regions }, template, []).map((p) => p.slot);
          const label = `${template.id} ${side}`;
          expect(problems([panel]), label).toEqual([]);
          expect(problems([moveRegion(panel, 0, 60)]), label).toEqual(["example"]);
          expect(problems([{ ...panel, ink: panel.ink.map((ink, i) => (i === 1 ? { ...ink, rect: { ...ink.rect, y: ink.rect.y + 1 } } : ink)) }]), label).toEqual(["example"]);
          expect(problems([]), label).toEqual(["example"]);
          expect(problems([panel, panel]), label).toEqual(["example"]);
        }
      }
      // A template with no worked example has no panel.
      const plain = TEMPLATES.get("facts-2x10")!;
      const rect = TEMPLATES.get("example-facts-2x7")!.sides.front.example!;
      expect(placeProblems(page, plain, []).length).toBe(0);
      expect(placeProblems({ ...page, regions: [{ id: `${page.id}/example`, role: "example", rect, item: null, part: null, ink: exampleInk(rect, null) }] }, plain, []).map((p) => p.slot)).toEqual(["example"]);
    });
  });

  it("stops a first page of a day with no time log", () => {
    const pages = weak.pages.map((p, i) => (i === 0 ? { ...p, captures: [] } : p));
    named(checkLevel({ ...weak, pages }), "level", "day-start", { page: weak.pages[0].page, slot: "page" });
  });

  it("names the page of the model of a text that the typesetter drew on a page of the file", () => {
    const [first] = weak.drawn.texts;
    const drawn = { ...weak.drawn, texts: [...weak.drawn.texts, { ...first, text: "extra", x: 1, y: 1 }] };
    const finding = named(layout({ ...weak, drawn }), "layout", "fit", { sheet: weak.pages[first.sheet - 1].sheetId, page: weak.pages[first.sheet - 1].page, slot: "page" });
    expect(finding.message).toBe(`"extra" on page ${first.sheet} of the file is not in the model.`);
    expect(finding.page).not.toBe(NONE);
  });
});

describe("a full-size book of 120 pages", () => {
  /**
   * Times each check of the book. The engine has no clock; the test does. The budget is on the processor time of this
   * process, which other programs on a busy computer do not add to; the time on the clock is printed beside it.
   */
  function timed(input: BookCheckInput) {
    const ms: Record<string, number> = {};
    const findings: BookFinding[] = [];
    const cpu = process.cpuUsage();
    const start = performance.now();
    for (const [name, step] of Object.entries(BOOK_CHECK_STEPS)) {
      const at = performance.now();
      findings.push(...step(input));
      ms[name] = Math.round(performance.now() - at);
    }
    const used = process.cpuUsage(cpu);
    return { findings, ms, totalMs: Math.round(performance.now() - start), cpuMs: Math.round((used.user + used.system) / 1000) };
  }

  /**
   * The processor time one page that the checks read may cost. This is a tripwire, not a budget: `process.cpuUsage()`
   * counts processor seconds, so a runner with a lower CPU clock reports more of them for the same work. Four attempts
   * of one commit (run 49186957382, 2026-12-14) read 33.6, 56.0, 58.6 and 59.2 ms a page of the fake typesetter, and
   * thirteen runs on one machine read 30.4 to 34.7, so the spread between runners is about 1.8 times and no ceiling near
   * the cost keeps the same work green on one runner and red on another. Over 30 CI readings of that day and the one
   * before, the slowest was 59.2 for the fake typesetter and 69.9 for Typst's page images. Each ceiling is 1.5 times
   * its own: a slower runner with the same work passes, and five times the work fails with the number in the message
   * (docs/ci/README.md).
   */
  const MS_A_PAGE = { fake: 90, typst: 105 } as const;

  /** Fails with the cost of a page rather than of the book, so the number keeps its meaning if the book grows. */
  function expectWithinBudget(input: BookCheckInput, cpuMs: number, budget: number) {
    const aPage = Math.round((cpuMs / input.pages.length) * 10) / 10;
    expect(aPage, `${cpuMs} ms of processor time, ${aPage} ms a page over ${input.pages.length}`).toBeLessThan(budget);
  }

  it("is 58 sheets: 3 repeats first, the last day with one more sheet, and passes all three checks at under 90 ms of processor time a page", async () => {
    const { input, plan } = await fullSizeCheckInput(fakeRenderer());
    // "square-and-roots" is in the database check already; its shape (root.square-and-roots, #1407) is not registered yet.
    expect(new Set(plan.items.flatMap((i) => i.answer.parts.map((p) => p.kind)))).toEqual(new Set(ANSWER_KINDS.filter(kind => kind !== "solution-kind" && kind !== "square-and-roots")));
    expect(new Set(plan.items.map((i) => i.answer.parts[0].name))).toEqual(new Set(["answer", "x", "quotient", "blank-1", "thousands", "hundreds", "tens"]));
    expect(input.pages).toHaveLength(2 * MAX_SHEETS);
    expect(input.pages.length + COVER_PAGES).toBe(MAX_TOTAL_PAGES);
    expect(pagesPerDayOf(input)).toBe(FULL_SIZE_PAGES_A_DAY);
    expect(input.sheets.slice(0, 4).map((s) => s.attempt)).toEqual([2, 2, 2, 1]);
    expect(input.sheets.filter((s) => s.startsDay)).toHaveLength(19);
    const { findings, ms, totalMs, cpuMs } = timed(input);
    expect(findings.map(formatFinding)).toEqual([]);
    console.info(`120-page book, fake typesetter: ${JSON.stringify({ ...ms, totalMs, cpuMs })} ms`);
    expectWithinBudget(input, cpuMs, MS_A_PAGE.fake);
  }, 60_000);

  it.skipIf(skipTypstTests())("passes all three checks at under 105 ms of processor time a page with the page images of Typst", async () => {
    const { input } = await fullSizeCheckInput(await openRenderer(testAssets()));
    const { findings, ms, totalMs, cpuMs } = timed(input);
    expect(findings.map(formatFinding)).toEqual([]);
    console.info(`120-page book, Typst: ${JSON.stringify({ ...ms, totalMs, cpuMs })} ms`);
    expectWithinBudget(input, cpuMs, MS_A_PAGE.typst);
  }, 120_000);
});

describe("the level check of a note", () => {
  // Six stacks in three rows with a note after row 2: the side gives the note its place.
  const plan = () => {
    const snapshot = structuredClone(carrySnapshot);
    for (const row of snapshot.sheets[0].front.rows) row.items = 3;
    Object.assign(snapshot.sheets[0].front, { note: { text: "Line up the ones first.", afterRow: 2 } });
    const planned = planBook({ snapshot, book: carryRequest });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const [page] = planned.pages;
    return { page, template: TEMPLATES.get(page.template)!, items: planned.items.filter((i) => i.id.startsWith(`${page.id}/`)) };
  };
  const NOTE = { text: "Line up the ones first.", afterRow: 2 };

  it("holds the panel at the place its side gives it", () => {
    const { page, template, items } = plan();
    expect(placeProblems(page, template, items, NOTE)).toEqual([]);
  });

  it("refuses a panel on a side with no note, a panel moved from its place and a note with no room", () => {
    const { page, template, items } = plan();
    expect(placeProblems(page, template, items, null).map((p) => p.message)).toContain("the note prints 1 times, and the side has 0");
    // The note after row 1 instead: the side puts the panel higher, and the questions below it lower.
    expect(placeProblems(page, template, items, { ...NOTE, afterRow: 1 }).map((p) => p.message).join("\n")).toMatch(/the note is at .*, and its side puts it at|the note has no room/);
    const moved = { ...page, regions: page.regions.map((r) => (r.role === "note" ? { ...r, rect: { ...r.rect, y: r.rect.y + 5 } } : r)) };
    expect(placeProblems(moved, template, items, NOTE).map((p) => p.message).join("\n")).toMatch(/the note is at .*, and its side puts it at/);
    const full = TEMPLATES.get("facts-2x8")!;
    expect(placeProblems({ ...page, template: full.id }, full, Array.from({ length: 16 }, () => items[0]), NOTE)).toEqual([{ slot: "note", message: expect.stringMatching(/^the note has no room: /) }]);
  });

  // The words after "Note:" are the planned words of the side, every one of them, and the lead is "Note:".
  it("refuses a panel whose words are not the planned words of its side", () => {
    const { page, template, items } = plan();
    const withWords = (change: (tokens: FlowToken[]) => FlowToken[]) => ({
      ...page,
      regions: page.regions.map((r) => (r.role === "note" ? { ...r, ink: r.ink.map((ink) => (ink.kind === "flow" ? { ...ink, tokens: change(ink.tokens) } : ink)) } : r)),
    });
    const message = (p: typeof page) => placeProblems(p, template, items, NOTE).map((x) => x.message).join("\n");
    expect(message(withWords((t) => [...t.slice(0, -1), wordToken("last.")]))).toBe('the note prints "Note: Line up the ones last.", and its side has "Note: Line up the ones first."');
    expect(message(withWords((t) => t.slice(0, -1)))).toMatch(/^the note prints "Note: Line up the ones", and its side has/);
    expect(message(withWords((t) => [wordToken("Tip:"), ...t.slice(1)]))).toMatch(/^the note prints "Tip: Line up the ones first\.", and its side has/);
    expect(placeProblems(page, template, items, { ...NOTE, text: "Line up the tens first." }).map((x) => x.message)).toEqual(['the note prints "Note: Line up the ones first.", and its side has "Note: Line up the tens first."']);
  });

  it("refuses a note after a row that the side does not have, and never moves it to the last row", () => {
    const { page, template, items } = plan();
    expect(placeProblems(page, template, items, { ...NOTE, afterRow: 999 })).toEqual([{ slot: "note", message: "the note has no room: the note comes after row 999, and the side has 3 rows of questions" }]);
    const snapshot = structuredClone(carrySnapshot);
    for (const row of snapshot.sheets[0].front.rows) row.items = 3;
    Object.assign(snapshot.sheets[0].front, { note: { text: "Line up the ones first.", afterRow: 4 } });
    const planned = planBook({ snapshot, book: carryRequest });
    expect(planned.ok ? [] : planned.problems.join("\n")).toMatch(/the note comes after row 4, and the side has 3 rows of questions/);
  });
});
