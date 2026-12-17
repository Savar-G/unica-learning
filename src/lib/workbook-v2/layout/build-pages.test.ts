import { RATIONAL_STORY_SEVEN_TEMPLATE, RATIONAL_STORY_TEMPLATE } from "./rational-story-place";
import { BOOK_FRACTION_STORY_TEMPLATE, BOOK_STORY_TEMPLATE, FRACTION_STORY_TEMPLATE } from "./story-place";
import { roleTextWidth } from "./text-width";
import { describe, expect, it } from "vitest";
import { planBook } from "../build/build-book";
import { answerLine, CONTENT_WIDTH, DIVISION_REVIEW, contentLeft, PRINT_RULES, SCAN_LAYOUTS, templateFamily, tokenText, V3_SCAN_LAYOUT_VERSION, type Answer, type BookItem, type BracketFace, type Face, type FaceToken, type PageModel, type Rect, type Region, type RegionRole } from "../contract";
import wideBook from "../fixtures/book-4-digits.json";
import wideSnapshot from "../fixtures/snapshot-4-digits.json";
import { canonicalJson, sha256 } from "../hash";
import { checkPage } from "../checks/page-rules";
import { placeProblems } from "../checks/level-check";
import { near } from "../checks/rects";
import { notePracticeInput, exampleSheetBook, exampleSheetInput, factsBook, goodPages, inventedBook, placesBook, shortFactsBook } from "../testing/sample";
import { SHAPES, shapeLibrary } from "../shapes";
import { wholeNumber } from "../shapes/shape";
import { validateSnapshot } from "../bank/snapshot";
import { sheetItems } from "../build/items";
import { identityFreeFactsSnapshot } from "../testing/identity-free-facts";
import { currentFactsSnapshot } from "../testing/current-facts-snapshot";
import factsRequest from "../fixtures/book-facts.json";
import carrySnapshot from "../fixtures/snapshot.json";
import carryRequest from "../fixtures/book.json";
import { buildPages } from "./build-pages";
import { DIVISION_REVIEW_TEMPLATE } from "./division-continuations";
import { answerLine as printedLine, ANSWER_KINDS } from "../contract";
import { exampleInk, workedExample } from "./example";
import { carryPlaceOf } from "./carry-place";
import { GUIDED_FRACTION_TEMPLATE } from "./guided-fraction";
import { fitProblem, LAYOUTS, needsOf, questionText, sidePlaces, TEMPLATES, type ColumnPlace, type ItemPlace } from "./templates";
import { LINE_BOX_EMS, PRINTED_ROLES, TYPE_ROLES } from "../type-roles";

// The shared workbook rules (2026-12-13) require identity-free facts and disjoint printed exercises.
const factsSnapshot = identityFreeFactsSnapshot();

const pages = () => goodPages();
const regions = (page: PageModel, role: RegionRole) => page.regions.filter((r) => r.role === role);
const texts = (region: Region) => region.ink.flatMap((i) => (i.kind === "text" ? [i.text] : []));
const one = (page: PageModel, role: RegionRole): Region => {
  const found = regions(page, role);
  if (found.length !== 1) throw new Error(`${found.length} ${role}`);
  return found[0];
};
const r = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

describe("the two pages of a sheet", () => {
  it("wraps an overwide day-start title without moving the Time field, instruction or questions", () => {
    const loaded = validateSnapshot(carrySnapshot);
    if (!loaded.ok) throw new Error(loaded.problems.join("\n"));
    const request = carryRequest.sheets[0];
    const sheet = loaded.snapshot.sheets.get(request.sheetId)!;
    const items = sheetItems(sheet, carryRequest.childId, request.attempt);
    const input = { sheet, items, attempt: request.attempt, qr: request.qr, levelName: "3", startsDay: true };
    const baseline = buildPages([input]);
    const topic = { ...sheet.topic, title: "Multiplication strategies with regrouping" };
    const result = buildPages([{ ...input, sheet: { ...sheet, topic } }]);
    expect(result.ok && baseline.ok).toBe(true);
    if (!result.ok || !baseline.ok) return;
    const [front, back] = result.pages;
    const heading = one(front, "heading");
    const titleLines = texts(heading).slice(1);
    expect(titleLines).toHaveLength(2);
    expect(titleLines.join(" ")).toBe(topic.title);
    expect(texts(one(back, "heading"))).toEqual([topic.code, topic.title]);
    expect(front.captures).toEqual(baseline.pages[0].captures);
    expect(front.regions.filter((r) => r.role !== "heading")).toEqual(baseline.pages[0].regions.filter((r) => r.role !== "heading"));
    expect(checkPage(front, items.filter((i) => i.side === "front"))).toEqual([]);
  });

  it("plans a day-start division review with both the title and instruction on two lines", () => {
    const title = "Long division with quotient and remainder";
    const instruction = "Divide. For (3)–(6), write the quotient above the number and the remainder in the R box.";
    const snapshot = {
      ...carrySnapshot,
      topics: carrySnapshot.topics.map(topic => ({ ...topic, title })),
      sheets: carrySnapshot.sheets.map(sheet => ({
        ...sheet,
        front: {
          instruction, template: DIVISION_REVIEW_TEMPLATE, rows: [
            { id: "division-facts", shape: "div.fact", items: 2, limits: {
              divisors: [7, 8, 9], quotient: { min: 2, max: 9 }, order: "mixed", form: "line",
            } },
            { id: "division-brackets", shape: "div.mental-bracket", items: 4, limits: {
              dividend: { min: 12, max: 99 }, divisor: { min: 2, max: 9 }, remainder: "some",
            } },
          ],
        },
      })),
    };
    const book = { ...carryRequest, sheets: carryRequest.sheets.map(sheet => ({ ...sheet, startsDay: true })) };
    const baseline = planBook({ snapshot: {
      ...snapshot, topics: snapshot.topics.map(topic => ({ ...topic, title: "Division review" })),
    }, book });
    const result = planBook({ snapshot, book });
    if (!baseline.ok) throw new Error(baseline.problems.join("\n"));
    if (!result.ok) throw new Error(result.problems.join("\n"));
    const [front] = result.pages;
    const heading = texts(one(front, "heading")).slice(1);
    const directions = one(front, "instruction");
    expect(heading).toHaveLength(2);
    expect(heading.join(" ")).toBe(title);
    expect(texts(directions)).toHaveLength(2);
    expect(texts(directions).join(" ")).toBe(instruction);
    expect(directions.rect).toEqual(one(baseline.pages[0], "instruction").rect);
    const firstSlot = Math.min(...regions(front, "slot").map(slot => slot.rect.y));
    expect(firstSlot - directions.rect.y - directions.rect.h).toBeGreaterThanOrEqual(PRINT_RULES.frame.gap);
    expect(front.captures).toEqual(baseline.pages[0].captures);
    expect(front.regions.filter(region => region.item !== null))
      .toEqual(baseline.pages[0].regions.filter(region => region.item !== null));
  });

  it("print the unit code and the title, the instruction and the page number", () => {
    const [front, back] = pages();
    expect(texts(one(front, "heading"))).toEqual(["3-20", "Multiplying 2 digits by 1 digit"]);
    expect(texts(one(front, "instruction"))).toEqual(["Multiply. Start with the ones."]);
    expect(texts(one(front, "footer"))).toEqual(["Page 381"]);
    expect(texts(one(back, "footer"))).toEqual(["Page 382"]);
    expect([front.qr, back.qr]).toEqual(["https://unicalearning.com/tutor/p/example-front-381", "https://unicalearning.com/tutor/p/example-back-382"]);
  });

  it("print the far anchors of scan layout 3 where its contract says: unit code, Time rule and page number, away from the code", () => {
    // Disproved if a part the scanner looks for stands outside the zone the contract gives it, or a zone covers the code.
    const inside = (a: Rect, b: Rect) => a.x >= b.x - 0.01 && a.y >= b.y - 0.01 && a.x + a.w <= b.x + b.w + 0.01 && a.y + a.h <= b.y + b.h + 0.01;
    const crosses = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const day = planBook({ snapshot: currentFactsSnapshot, book: { ...factsRequest, sheets: [{ ...factsRequest.sheets[0], startsDay: true }] } });
    if (!day.ok) throw new Error(day.problems.join("\n"));
    let timed = 0;
    for (const page of [...pages(), ...day.pages]) {
      const layout = SCAN_LAYOUTS[V3_SCAN_LAYOUT_VERSION][page.side];
      const zones = Object.fromEntries(layout.anchors.map(({ corner, zones }) => [corner, zones]));
      const bottom = page.side === "front" ? "bottom-left" : "bottom-right";
      expect(Object.keys(zones).sort(), page.id).toEqual(["top-left", "top-right", bottom].sort());
      const code = one(page, "heading").ink.find((i) => i.kind === "text" && i.text === page.topicCode)!;
      expect(inside(code.rect, zones["top-left"][0]), `${page.id} unit code`).toBe(true);
      const footer = one(page, "footer").ink[0];
      expect(inside(footer.rect, zones[bottom][0]), `${page.id} page number`).toBe(true);
      const log = regions(page, "capture")[0];
      if (log) {
        timed++;
        const rule = log.ink.find((i) => i.kind === "fill" && i.rect.h < 2)!;
        expect(inside(rule.rect, zones["top-right"][0]), `${page.id} Time rule`).toBe(true);
      }
      for (const zone of layout.anchors.flatMap((a) => a.zones)) expect(crosses(zone, layout.qr), page.id).toBe(false);
    }
    expect(timed).toBeGreaterThan(0);
  });

  it("of a repeated sheet print the attempt after the page number, and the first attempt prints as before", () => {
    const footers = (attempt: number) => {
      const book = structuredClone(factsRequest);
      for (const sheet of book.sheets) sheet.attempt = attempt;
      const plan = planBook({ snapshot: currentFactsSnapshot, book });
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      return plan.pages.map((page) => texts(one(page, "footer"))[0]);
    };
    expect(footers(1).slice(0, 2)).toEqual(["Page 121", "Page 122"]);
    expect(footers(2).slice(0, 2)).toEqual(["Page 121 · #2", "Page 122 · #2"]);
    expect(footers(12).at(-1)).toMatch(/^Page \d+ · #12$/);
  });

  it("prints no level in the footer of a Level 5 book, on first and repeat attempts (Intro-final)", () => {
    const snapshot = {
      ...currentFactsSnapshot,
      level: { ...currentFactsSnapshot.level, name: "5", contentRules: "source-content-v1" },
      topics: currentFactsSnapshot.topics.map(topic => ({ ...topic, code: topic.code.replace(/^2-/, "5-") })),
    };
    const book = structuredClone(factsRequest);
    book.sheets[0].attempt = 2;
    // Rules for every workbook, every level (2026-12-13) need a Solution and a wider fact range than this
    // historical facts level has. This check reads the footer alone.
    const plan = planBook({ snapshot, book }, undefined, undefined, { legacyContent: true });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(texts(one(plan.pages[0], "footer"))).toEqual(["Page 121 · #2"]);
    expect(texts(one(plan.pages[2], "footer"))).toEqual(["Page 123"]);
  });

  it("put the fixed rectangles where the template says, mirrored between the sides", () => {
    const [front, back] = pages();
    // The QR code stands at the outer bottom corner, 20 points in from the content edge (Intro-final).
    expect(one(front, "qr").rect).toEqual(r(505.2, 703.95, 57.6, 57.6));
    expect(one(back, "qr").rect).toEqual(r(49.2, 703.95, 57.6, 57.6));
    const answers = (page: PageModel) => regions(page, "answer").map((a) => [a.rect.x, a.rect.y]);
    expect(answers(front)).toEqual([[148, 173], [376, 173], [148, 313], [376, 313], [148, 453], [376, 453], [148, 593], [376, 593]]);
    expect(answers(back)).toEqual(answers(front).map(([x, y]) => [x - 54, y]));
    // A stack of 3 digit places is a little wider than the approved one of 74 points, so that its digits keep their pitch.
    expect(regions(front, "answer").every((a) => near(a.rect.w, 80.2075) && a.rect.h === 40)).toBe(true);
  });

  it("give each question a label, a stack, an answer area, its reach and a work area", () => {
    const [front] = pages();
    for (const role of ["slot", "label", "question", "answer", "reach", "work"] as const) expect(regions(front, role)).toHaveLength(8);
    expect(regions(front, "label").flatMap(texts)).toEqual(["(1)", "(2)", "(3)", "(4)", "(5)", "(6)", "(7)", "(8)"]);
  });

  it("line up the digits: ones under ones, and the sign left of the bottom number", () => {
    const [front] = pages();
    const ink = regions(front, "question")[0].ink;
    const digits = ink.flatMap((i) => (i.kind === "text" ? [{ text: i.text, x: i.rect.x + i.rect.w / 2 - 148, y: i.rect.y }] : []));
    digits.forEach(({ x }, i) => expect(x).toBeCloseTo([48.005, 65.6075, 14.80125, 65.6075][i], 8));
    expect(digits.map((d) => d.text)).toEqual([expect.stringMatching(/^\d$/), expect.stringMatching(/^\d$/), "×", expect.stringMatching(/^\d$/)]);
    expect(digits[0].y).toBe(digits[1].y);
    expect(digits[2].y).toBe(digits[3].y);
    expect(digits[2].y).toBeGreaterThan(digits[0].y);
  });

  it("never print an answer", () => {
    for (const page of pages()) for (const answer of regions(page, "answer")) expect(answer.ink.map((i) => i.kind)).toEqual(["outline"]);
  });

  it("hold no object of a template, and no object twice, so that a change to a page changes no template and no other rectangle", () => {
    const parts = (value: unknown): object[] => (value && typeof value === "object" ? [value, ...Object.values(value).flatMap(parts)] : []);
    const ofTemplates = new Set([...TEMPLATES.values()].flatMap(parts));
    const books = [goodPages(), exampleSheetBook().pages, shortFactsBook("example-facts-2x7-open").pages, shortFactsBook("facts-2x10", 20).pages, inventedBook().pages];
    for (const page of books.flat()) {
      const own = parts(page);
      expect(own.filter((part) => ofTemplates.has(part)), page.id).toEqual([]);
      expect(new Set(own).size, page.id).toBe(own.length);
    }
    // The panel of a worked example is a copy of the template's rectangle, and its border has a copy of its own.
    const [front] = shortFactsBook("example-facts-2x7-open").pages;
    const panel = one(front, "example");
    const planned = TEMPLATES.get("example-facts-2x7-open")!.sides.front.example!;
    expect(panel.rect).toEqual(planned);
    expect(panel.rect).not.toBe(planned);
    expect(panel.ink[0].rect).toEqual(panel.rect);
    expect(panel.ink[0].rect).not.toBe(panel.rect);
  });

  it("have ids that no other rectangle of the book has", () => {
    const ids = pages().flatMap((p) => p.regions.map((g) => g.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("the note of a side", () => {
  // A page of stacks in two columns, with a note after a row of them.
  const carry = (note?: { text: string; afterRow?: number }) => {
    const plan = planBook(notePracticeInput(note));
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    return Object.assign(plan.pages, { items: plan.items });
  };
  const slots = (page: PageModel) => regions(page, "slot").map((r) => r.rect);

  it("prints no panel on a side with no note", () => {
    for (const page of carry()) expect(regions(page, "note")).toEqual([]);
  });

  it("prints one grey panel with round corners, the bold lead and the words, and moves the rows below it down", () => {
    const [, plainBack] = carry();
    const book = carry({ text: "Think of the times table.", afterRow: 2 });
    const [opener, practice] = book;
    const panel = one(practice, "note");
    const [fill, words] = panel.ink;
    expect(fill).toEqual({ kind: "fill", rect: panel.rect, color: "note-grey", radius: PRINT_RULES.note.radius });
    expect(words.kind === "flow" && words.tokens.map((t) => [tokenText(t), t.role ?? null])).toEqual([["Note:", PRINTED_ROLES.noteLead], ...["Think", "of", "the", "times", "table."].map((w) => [w, null])]);
    expect(panel.rect.h).toBe(PRINT_RULES.note.h);
    // Rows 1 and 2 stay; every row below moves down by the height of the panel and its room.
    const before = slots(plainBack), after = slots(practice);
    const rowTops = [...new Set(before.map((r) => r.y))].sort((a, b) => a - b);
    for (const [i, rect] of after.entries()) {
      const moved = before[i].y > rowTops[1] ? PRINT_RULES.note.h + PRINT_RULES.note.shift : 0;
      expect(rect.y, `slot ${i + 1}`).toBeCloseTo(before[i].y + moved, 6);
    }
    expect(panel.rect.y).toBeGreaterThan(Math.max(...before.filter((r) => r.y <= rowTops[1]).map((r) => r.y)));
    expect(panel.rect.y + panel.rect.h).toBeLessThan(Math.min(...after.filter((r) => r.y > rowTops[1] + 1).map((r) => r.y)));
    expect(regions(opener, "note")).toEqual([]);
    expect(checkPage(practice, book.items)).toEqual([]);
  });

  it("stands between the last row and the QR code when it names no row, and moves nothing", () => {
    const [, plainBack] = carry();
    const book = carry({ text: "Check each answer." });
    const [, practice] = book;
    expect(slots(practice)).toEqual(slots(plainBack));
    const panel = one(practice, "note");
    expect(panel.rect.y).toBeGreaterThan(Math.max(...slots(practice).map((r) => r.y)));
    expect(panel.rect.y + panel.rect.h).toBeLessThan(one(practice, "qr").rect.y);
    expect(checkPage(practice, book.items)).toEqual([]);
  });
});

// D-347 and the Level 4 column opener decision: reserve the approved Solution sheet with six practice stacks.
it("works a Level 4 column opener on the approved sheet", () => {
  const input = notePracticeInput();
  const snapshot = input.snapshot as typeof carrySnapshot;
  Object.assign(snapshot.level, { name: "4", contentRules: "source-content-v1" });
  snapshot.topics[0].code = "4-1";
  const plan = planBook({ ...input, snapshot });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  const [front, back] = plan.pages;
  expect(front.template).toBe("example-columns-2x3");
  expect(regions(front, "slot")).toHaveLength(6);
  expect(texts(one(front, "example"))[0]).toBe("Solution");
  expect(regions(back, "example")).toHaveLength(0);
});

describe("a sheet of 4 digits by 1 digit", () => {
  const plan = planBook({ snapshot: wideSnapshot, book: wideBook });
  const wide = plan.ok ? plan.pages : [];

  it("passes every check that needs no drawing, with all places of both sides full", () => {
    expect(plan).toMatchObject({ ok: true });
    expect(wide.map((page) => [page.template, regions(page, "slot").length])).toEqual([["columns-2x4-wide", 8], ["columns-2x4-wide", 8]]);
    if (plan.ok) expect(Math.max(...plan.items.map((i) => answerLine(i.answer).length))).toBe(5);
  });

  it("has answer areas of five digit places in the two columns of the other template, mirrored between the sides", () => {
    const [front, back] = wide;
    const answers = (page: PageModel) => regions(page, "answer").map(({ rect }) => [rect.x, rect.y, rect.w, rect.h]);
    expect(answers(front).map(([x, y, w, h]) => [x, y, Math.round(w * 100) / 100, h])).toEqual([173, 313, 453, 593].flatMap((y) => [[148, y, 115.41, 40], [376, y, 115.41, 40]]));
    expect(answers(back)).toEqual(answers(front).map(([x, ...more]) => [x - 54, ...more]));
  });

  it("lines up the digits from the right: ones under ones, and the sign left of the bottom number", () => {
    const placed = regions(wide[0], "question")[0].ink.flatMap((i) => (i.kind === "text" ? [{ text: i.text, x: i.rect.x + i.rect.w / 2 - 148 }] : []));
    placed.forEach(({ x }, i) => expect(x).toBeCloseTo([48.005, 65.6075, 83.21, 100.8125, 14.80125, 100.8125][i], 8));
    expect(placed[4].text).toBe("×");
  });

  it("leaves a work area beside each stack, outside the reach of its answer", () => {
    expect(wide).toHaveLength(2);
    for (const page of wide) {
      const works = regions(page, "work");
      expect(works).toHaveLength(8);
      works.forEach(({ rect }, i) => {
        const reach = regions(page, "reach")[i].rect;
        expect(rect.x).toBeGreaterThan(reach.x + reach.w);
        expect(rect.w).toBeGreaterThanOrEqual(PRINT_RULES.stackWork.w);
        expect(rect.h).toBe(130);
      });
    }
  });

  it("keeps five digit places in both wide stack layouts", () => {
    expect([...LAYOUTS.values()].filter((t) => t.faces.includes("column")).map((t) => [t.id, t.holds])).toEqual([
      ["columns-2x4", { "digit places": 3 }], ["columns-2x4-wide", { "digit places": 5 }], ["columns-2x3-wide", { "digit places": 5 }],
      ["decimal-stacks-2x3", { "digit places": 5, "characters in a stack answer": 7 }],
    ]);
  });
});

describe("a question with one answer area", () => {
  // Hashes of the approved Level 3 frame (UNI-181, engine 2.0.0-s30: round answer boxes, the carry places and the carry
  // boxes of the example) with digit x and width omitted. The pitch tests above verify those fields.
  it.each([["the example sheet", goodPages, "21322adfdf2eea7d1f864ea43cce545602ae9fec65beba317d1e07a487b3083f"], ["the sheet of 4 digits by 1 digit", () => { const plan = planBook({ snapshot: wideSnapshot, book: wideBook }); return plan.ok ? plan.pages : []; }, "823fd5e6d9c9b7f3806fb39c2223ac94e343d83edbf0db9458786b41e2f7356e"]])("keeps the frozen page geometry outside the stack digit pitch: %s", (_name, made, hash) => {
    const before = made().map(({ captures, ...page }) => {
      expect(captures).toEqual([]);
      return { ...page, regions: page.regions.map(({ part, ...region }) => {
        expect(part).toBe(region.role === "answer" || region.role === "reach" ? "answer" : null);
        const ink = region.ink.map((mark) => region.role === "question" && mark.kind === "text" && /^\d$/.test(mark.text)
          ? { ...mark, rect: { y: mark.rect.y, h: mark.rect.h } } : mark);
        return { ...region, ink };
      }) };
    });
    expect(sha256(canonicalJson(before))).toBe(hash);
  });
});

describe("the templates of tokens", () => {
  const book = factsBook();
  const [facts, , , , sums, blanks, , short, long] = book.pages;
  const corners = (page: PageModel, role: RegionRole) => regions(page, role).map(({ rect }) => [rect.x, rect.y]);
  const columnsOf = (page: PageModel) => [...new Set(regions(page, "answer").map(({ rect }) => rect.x))];

  it("have as many places as the print rules allow", () => {
    expect([...LAYOUTS.values()].map((t) => [t.id, t.sides.front.places.length, t.sides.back.places.length])).toEqual([
      ["columns-2x4", 8, 8], ["columns-2x4-wide", 8, 8], ["facts-2x10", 20, 20], ["facts-2x8", 16, 16], ["sums-1x10", 10, 10], ["blanks-1x10", 10, 10], ["sequences-2x2", 4, 4], ["sequences-2x1", 2, 2],
      ["remainders-1x10", 10, 10], ["expressions-1x10", 10, 10], ["expressions-wide-1x10", 10, 10],
      ["fractions-1x4", 4, 4], ["fractions-1x6", 6, 6], ["fractions-1x8", 8, 8],
      ["line-graphs-1x3", 3, 3], ["brackets-2x6", 12, 12], ["brackets-2x4", 8, 8], ["brackets-2x3", 6, 6], ["brackets-1x4", 4, 4], ["brackets-1x3", 3, 3], [DIVISION_REVIEW.template, 6, 6],
      ["places-2x2", 4, 4], ["places-2x3", 6, 6], ["figures-1x4", 4, 4], ["stories-1x3", 3, 3], [FRACTION_STORY_TEMPLATE, 3, 3], [BOOK_STORY_TEMPLATE, 3, 3], [BOOK_FRACTION_STORY_TEMPLATE, 3, 3], [RATIONAL_STORY_TEMPLATE, 3, 3], [RATIONAL_STORY_SEVEN_TEMPLATE, 3, 3], ["columns-2x3-wide", 6, 6], ["decimal-stacks-2x3", 6, 6],
    ]);
    const guided = TEMPLATES.get(GUIDED_FRACTION_TEMPLATE)!;
    expect([guided.sides.front.places.length, guided.sides.back.places.length]).toEqual([6, 6]);
    // One row more would reach the QR code: a row is an answer area with its reach.
    const [qr] = regions(facts, "qr");
    const lowest = Math.max(...regions(facts, "slot").map(({ rect }) => rect.y + rect.h));
    expect(lowest).toBeLessThanOrEqual(qr.rect.y);
    expect(lowest + 61.2).toBeGreaterThan(qr.rect.y + 40);
  });

  it("run down a column, so that a table in order reads down", () => {
    const answers = corners(facts, "answer");
    expect(answers.slice(0, 3).map(([x]) => x)).toEqual([238, 238, 238]);
    expect(answers[10][1]).toBe(answers[0][1]);
    expect(answers[10][0] - answers[0][0]).toBe(226);
  });

  it.each([1, 2, 4, 8, 10, 11, 12, 19])("use the practice area for %i facts per side", (count) => {
    const snapshot = structuredClone(factsSnapshot);
    const sheet = snapshot.sheets[0];
    for (const side of [sheet.front, sheet.back]) {
      side.rows.shift();
      side.rows[0].items = count;
    }
    const book = { ...factsRequest, sheets: [{ ...factsRequest.sheets[0], startsDay: true }] };
    // Rules for every workbook, every level (2026-12-13) put a Solution on a new opener. This check measures
    // the original practice geometry.
    const plan = planBook({ snapshot, book }, undefined, undefined, { legacyContent: true });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));

    for (const page of plan.pages) {
      const labels = regions(page, "label");
      const numbered = plan.items.filter((item) => item.side === page.side).map((item) => `(${item.number})`);
      expect(labels.flatMap(texts)).toEqual(numbered);
      expect(regions(page, "slot").every(({ rect }) => rect.h === regions(facts, "slot")[0].rect.h)).toBe(true);
      if (count === 1) {
        const slot = one(page, "slot").rect;
        // The instruction spans the content; the heading line of a front page ends at the time field.
        const instruction = one(page, "instruction").rect;
        expect(slot.x + slot.w / 2).toBeCloseTo(instruction.x + instruction.w / 2);
        continue;
      }
      const leftCount = Math.ceil(count / 2);
      expect(labels.slice(0, leftCount).every(({ rect }) => rect.x === labels[0].rect.x)).toBe(true);
      expect(labels.slice(leftCount).every(({ rect }) => rect.x > labels[0].rect.x)).toBe(true);
      for (const column of [labels.slice(0, leftCount), labels.slice(leftCount)]) {
        expect(column.every(({ rect }, i) => i === 0 || rect.y > column[i - 1].rect.y)).toBe(true);
        if (column.length > 1) expect(column[column.length - 1].rect.y - column[0].rect.y).toBeGreaterThanOrEqual(300);
      }
    }
  });

  const factGrids = [...TEMPLATES.keys()].filter((id) => templateFamily(id) === "facts");
  it("know each fact grid by its family: with and without answer boxes, and as an example sheet", () => {
    expect(factGrids).toEqual(["facts-2x10", "facts-2x8", "facts-2x10-wide-answer", "example-facts-2x7", "example-facts-2x6", "facts-2x10-open", "facts-2x8-open", "example-facts-2x7-open", "example-facts-2x6-open"]);
  });

  // A short side has fewer facts than its template has places: 13, or 11 on the example sheet of 12 places.
  const fewer = (template: string) => Math.min(13, TEMPLATES.get(template)!.sides.front.places.length - 1);
  it.each(factGrids.flatMap((template) => [[template, 2], [template, fewer(template)]] as const))("put the facts of a short side of %s (%i facts) in both columns, below any worked example", (template, count) => {
    const shortBook = shortFactsBook(template, count);
    expect(shortBook.pages.map((page) => page.template)).toEqual([template, template]);
    for (const page of shortBook.pages) {
      expect(columnsOf(page)).toHaveLength(2);
      const labels = regions(page, "label");
      expect(labels).toHaveLength(count);
      if (template === "facts-2x10-wide-answer") {
        const step = page.side === "front" ? 226 : 223;
        for (const [i, label] of labels.entries()) {
          expect(label.rect.x - labels[0].rect.x).toBe(i % 2 === 0 ? 0 : step);
          if (i % 2 === 1) expect(label.rect.y).toBe(labels[i - 1].rect.y);
          else if (i > 0) expect(label.rect.y).toBeGreaterThan(labels[i - 2].rect.y);
        }
      } else {
        // Practice facts stand 230 points apart. The other stock grids stand 226 points apart.
        expect(labels[Math.ceil(count / 2)].rect.x - labels[0].rect.x).toBe(template.includes("2x8") || template.includes("2x6") ? 230 : 226);
      }
      const [example] = regions(page, "example");
      if (example) expect(regions(page, "slot").every(({ rect }) => rect.y >= example.rect.y + example.rect.h)).toBe(true);
      expect(checkPage(page, shortBook.items)).toEqual([]);
    }
  });

  it("keep the answer areas of a side in one or two columns, wherever the blank stands", () => {
    expect([facts, sums, blanks, short, long].map((page) => columnsOf(page).length)).toEqual([2, 1, 1, 2, 2]);
    const kinds = new Set(book.items.filter((i) => i.id.startsWith(`${blanks.id}/`)).map((i) => (i.question as { blank: string }).blank));
    expect([...kinds].sort()).toEqual(["first", "second"]);
  });

  it("give each blank an area and a reach with the name of its part, and no work area", () => {
    const own = short.regions.filter((g) => g.item === `${short.id}/1`).map((g) => [g.id.slice(short.id.length + 1), g.role, g.part]);
    expect(own).toEqual([["slot-1", "slot", null], ["label-1", "label", null], ["question-1", "question", null],
      ...["blank-1", "blank-2", "blank-3"].flatMap((part) => [[`answer-1-${part}`, "answer", part], [`reach-1-${part}`, "reach", part]])]);
    expect(book.pages.flatMap((page) => regions(page, "work"))).toEqual([]);
  });

  it("put a line above the lower of two sequences", () => {
    const lines = regions(short, "question").map((g) => g.ink.filter((i) => i.kind === "fill").length);
    expect(lines).toEqual([0, 1, 0, 1]);
  });

  const equation = (...tokens: string[]) => ({ kind: "equation" as const, tokens: tokens.map((t) => (t === "□" ? { blank: "answer" } : { text: t })) });
  const column = { kind: "column" as const, top: "24", sign: "×", bottom: "3" };
  it.each([
    ["a fact", "facts-2x10", equation("10", "×", "10", "=", "□"), 100, null],
    ["a short sum in a long line", "sums-1x10", equation("4", "+", "4", "=", "□"), 8, null],
    ["a blank in the first place", "blanks-1x10", equation("□", "×", "7", "=", "35"), 5, null],
    ["a blank in the second place", "blanks-1x10", equation("5", "×", "□", "=", "35"), 7, null],
    ["a blank inside, in a template with one at the end", "facts-2x10", equation("5", "×", "□", "=", "35"), 7, 'has its blanks where the template "facts-2x10" has no answer area'],
    ["a blank at the end, in a template with one inside", "blanks-1x10", equation("5", "×", "7", "=", "□"), 35, 'has its blanks where the template "blanks-1x10" has no answer area'],
    ["a line that is too long", "facts-2x10", equation("4", "+", "4", "+", "4", "=", "□"), 12, 'needs 7 places in its line and the template "facts-2x10" has 5'],
    ["a number that is too long", "sums-1x10", equation("100", "+", "100", "=", "□"), 200, 'needs 3 characters in a number and the template "sums-1x10" has 2'],
    ["an answer that is too long", "facts-2x10", equation("5", "×", "7", "=", "□"), 1035, 'needs 4 characters in a number and the template "facts-2x10" has 3'],
    ["a four-digit product", "facts-2x10-wide-answer", equation("716", "×", "8", "=", "□"), 5728, null],
    ["a four-digit operand", "facts-2x10-wide-answer", equation("1076", "×", "2", "=", "□"), 2152, 'needs 4 characters in a number and the template "facts-2x10-wide-answer" has 3'],
    ["a five-digit answer", "facts-2x10-wide-answer", equation("828", "×", "5", "=", "□"), 10000, 'needs 5 characters in an answer and the template "facts-2x10-wide-answer" has 4'],
    ["a stack", "facts-2x10", column, 72, 'is a column question and the template "facts-2x10" has no place for one'],
    ["an equation in a template of stacks", "columns-2x4", equation("5", "×", "7", "=", "□"), 35, 'is an equation question and the template "columns-2x4" has no place for one'],
    ["a sequence in a template of equations", "facts-2x10", { kind: "sequence" as const, tokens: [{ text: "5" }, { blank: "answer" }] }, 10, 'is a sequence question and the template "facts-2x10" has no place for one'],
  ])("say whether %s fits", (_name, id, face, answer, problem) => {
    const template = TEMPLATES.get(id);
    if (!template) throw new Error("no template");
    expect(fitProblem(template, face, wholeNumber(answer))).toBe(problem);
  });

  it.each([0, 2, 3])("say that a stack with %s answer parts does not fit", (count) => {
    const parts = Array.from({ length: count }, (_, i) => ({ ...wholeNumber(72).parts[0], name: `blank-${i + 1}` }));
    for (const id of ["columns-2x4", "columns-2x4-wide"]) expect(fitProblem(TEMPLATES.get(id)!, column, { parts })).toBe(`has ${count} answer parts and a stack has one answer area`);
  });

  it("lays compact four-digit facts across each row in the original page frame", () => {
    const base = TEMPLATES.get("facts-2x10")!;
    const wide = TEMPLATES.get("facts-2x10-wide-answer")!;
    for (const side of ["front", "back"] as const) {
      expect(wide.sides[side].frame).toEqual(base.sides[side].frame);
      expect(wide.sides[side].places).toHaveLength(20);
      const { places } = sidePlaces(wide, side, 16);
      expect(places).toHaveLength(16);
      expect(places.every((place) => "run" in place && place.run === "book")).toBe(true);
      expect(places[0].slot.y).toBe(places[1].slot.y);
      expect(places[0].slot.x).toBeLessThan(places[1].slot.x);
      expect(places[2].slot.y).toBeGreaterThan(places[1].slot.y);
      expect(places[2].slot.x).toBe(places[0].slot.x);
    }
  });

  it("prints regular mono labels and keeps a shared answer line for compact facts in each column", () => {
    const template = TEMPLATES.get("facts-2x10-wide-answer")!;
    const spec = { instruction: "Find each answer.", template, rows: [] };
    const sheet = { id: "compact-facts", firstPage: 1, topic: { id: "t", code: "5-1", title: "Facts" }, front: spec, back: spec };
    const faces = [
      equation("231", "×", "5", "=", "□"),
      equation("75", "×", "4+3", "=", "□"),
      equation("8", "×", "6", "=", "□"),
      equation("176", "×", "6", "=", "□"),
    ];
    const items: BookItem[] = faces.map((face, i) => ({
      id: `${sheet.id}/1/front/${i + 1}`, sheetId: sheet.id, side: "front", rowId: "r", number: i + 1, face,
      shape: "fact.mul", shapeVersion: 1, question: {}, steps: [], difficulty: 0,
      answer: wholeNumber([1155, 303, 48, 1056][i]),
    }));
    const result = buildPages([{ sheet, items, levelName: "5", attempt: 1, qr: { front: "https://example.test/1", back: "https://example.test/2" } }]);
    if (!result.ok) throw new Error(result.problems.join("\n"));
    const [page] = result.pages;
    expect(checkPage(page, items)).toEqual([]);
    const label = regions(page, "label")[0].ink[0];
    const question = regions(page, "question")[0].ink;
    expect(label).toMatchObject({ text: "(1)", role: PRINTED_ROLES.tokens });
    expect(question.every((ink) => ink.kind === "text" && ink.role === PRINTED_ROLES.tokens)).toBe(true);
    expect(question[0].rect.x - label.rect.x - label.rect.w).toBeGreaterThanOrEqual(4);
    expect(texts(regions(page, "question")[1])).toEqual(["75", "×", "4", "+", "3", "="]);
    const answers = regions(page, "answer").map(({ rect }) => rect);
    expect(answers[0].x).toBeCloseTo(answers[2].x);
    expect(answers[1].x).toBeCloseTo(answers[3].x);
    expect(answers.every((answer) => answer.w === 72 && answer.h === 40)).toBe(true);
  });

  it("show a question with its answer, and how large it is", () => {
    expect(questionText(equation("5", "×", "□", "=", "35"), wholeNumber(7))).toBe("5 × [7] = 35");
    expect(questionText(column, wholeNumber(72))).toBe("24 × 3 = 72");
    expect(needsOf({ kind: "sequence", tokens: [{ text: "5" }, { text: "10" }, { blank: "blank-1" }] }, { parts: [{ name: "blank-1", kind: "whole-number", value: "115" }] })).toEqual({ terms: 3, "characters in a number": 3 });
  });

  // A division as the layout sees it: tokens, with no math.
  const value = (name: string, text: string) => ({ name, kind: "whole-number" as const, value: text });
  const both = { parts: [value("quotient", "73"), value("remainder", "5")] };
  const rest = [{ text: "R" }, { blank: "remainder" }];
  const bracket = (outside: string, inside: string, workLines: number, ...after: FaceToken[]): BracketFace => ({ kind: "bracket", above: [{ blank: after.length > 0 ? "quotient" : "answer" }, ...after], outside, inside, workLines });
  const line = (...tokens: FaceToken[]): Face => ({ kind: "equation", tokens: [{ text: "443" }, { text: "÷" }, { text: "6" }, { text: "=" }, ...tokens] });
  it.each<[string, Face, Answer, string[]]>([
    ["a line with one area", line({ blank: "answer" }), wholeNumber(73), ["facts-2x10"]],
    ["a line with a remainder", line({ blank: "quotient" }, ...rest), both, ["remainders-1x10"]],
    ["a bracket with no work", bracket("10", "100", 0), wholeNumber(10), ["brackets-2x6", "brackets-2x4", "brackets-2x3"]],
    ["a bracket with two lines of work", bracket("4", "36", 2), wholeNumber(9), ["brackets-2x4", "brackets-2x3"]],
    ["a bracket with six lines of work", bracket("2", "998", 6), wholeNumber(499), ["brackets-2x3"]],
    ["a bracket with a remainder and two lines", bracket("4", "37", 2, ...rest), both, ["brackets-1x4", "brackets-1x3", DIVISION_REVIEW.template]],
    ["a bracket with a remainder and six lines", bracket("2", "999", 6, ...rest), both, ["brackets-1x3"]],
    ["seven lines of work", bracket("2", "999", 7, ...rest), both, []],
    ["four characters inside", bracket("2", "1998", 2), wholeNumber(9), []],
    ["three characters outside", bracket("100", "100", 0), wholeNumber(1), []],
    ["an answer of five characters", bracket("2", "998", 6), wholeNumber(10000), []],
    ["a remainder of five characters", bracket("2", "998", 6, ...rest), { parts: [both.parts[0], value("remainder", "10000")] }, []],
    ["two areas and no text between them", bracket("2", "998", 6, { blank: "remainder" }), both, []],
    ["no area", { ...bracket("2", "998", 6), above: [] }, { parts: [] }, []],
    ["a text in the place of the area", { ...bracket("2", "998", 6), above: [{ text: "R" }] }, wholeNumber(9), []],
  ])("of divisions take only their own form: %s", (_name, face, answer, wanted) => {
    expect([...LAYOUTS.values()].filter((t) => fitProblem(t, face, answer) === null).map((t) => t.id)).toEqual(wanted);
  });

  it("reserves the small remainder box for one digit and keeps full rows of paired places", () => {
    const template = TEMPLATES.get(DIVISION_REVIEW.template)!;
    const face = bracket("4", "327", 0, ...rest);
    expect(fitProblem(template, face, both)).toBeNull();
    expect(fitProblem(template, face, { parts: [both.parts[0], value("remainder", "12")] })).toContain("one-digit remainder");
    const { places } = template.sides.front;
    expect(places.map((p) => p.slot.y)).toEqual([places[0].slot.y, places[0].slot.y, places[2].slot.y, places[2].slot.y, places[4].slot.y, places[4].slot.y]);
    expect(places[0].slot.x).toBeLessThan(places[1].slot.x);
  });

  it("builds a native sheet with six separate quotient and remainder pairs on both sides", () => {
    const snapshot = structuredClone(factsSnapshot);
    const sheet = snapshot.sheets[0];
    const limits = { dividend: { min: 120, max: 999 }, divisor: { min: 2, max: 9 }, remainder: "any" };
    const side = (id: string, items = 6) => ({
      template: DIVISION_REVIEW.template, instruction: "Divide and write the remainder.",
      rows: [{ id, shape: "div.mental-bracket", limits, items }],
    });
    const input = { ...snapshot, sheets: [{ ...sheet, front: side("review-f"), back: side("review-b") }, ...snapshot.sheets.slice(1)] };
    const book = { ...factsRequest, sheets: [factsRequest.sheets[0]] };
    const odd = validateSnapshot({ ...input, sheets: [{ ...input.sheets[0], front: side("review-f", 5) }, ...snapshot.sheets.slice(1)] });
    expect(odd.ok).toBe(false);
    if (!odd.ok) expect(odd.problems.join(" ")).toContain("long-division review questions must come in pairs");
    const result = planBook({ snapshot: input, book });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    for (const page of result.pages) {
      expect(checkPage(page, result.items)).toEqual([]);
      expect(regions(page, "label").map(texts).flat()).toEqual(["(1)", "(2)", "(3)", "(4)", "(5)", "(6)"]);
      expect(regions(page, "answer").map((region) => [region.part, region.rect.w, region.rect.h])).toEqual(
        Array.from({ length: 6 }, () => [["quotient", 78, 48], ["remainder", 42, 34]]).flat(),
      );
      const regionsWithMovedRemainder = page.regions.map((region) => region.id.endsWith("/answer-2-remainder")
        ? { ...region, rect: { ...region.rect, x: region.rect.x + 6 } } : region);
      expect(checkPage({ ...page, regions: regionsWithMovedRemainder }, result.items).some((problem) => problem.includes("must centre R"))).toBe(true);
    }
  });

  it("say what is wrong with a division that does not fit, and show it with its answer", () => {
    const problem = (id: string, face: Face, answer: Answer) => fitProblem(TEMPLATES.get(id)!, face, answer);
    expect(problem("brackets-1x4", bracket("2", "999", 6, ...rest), both)).toBe('needs 6 lines of work and the template "brackets-1x4" has 3');
    expect(problem("brackets-2x6", bracket("4", "37", 0, ...rest), both)).toBe('has its blanks where the template "brackets-2x6" has no answer area');
    expect(problem("columns-2x4", bracket("4", "36", 2), wholeNumber(9))).toBe('is a bracket question and the template "columns-2x4" has no place for one');
    expect([questionText(bracket("6", "443", 4, ...rest), both), questionText(bracket("6", "438", 4), wholeNumber(73)), questionText(line({ blank: "quotient" }, ...rest), both)]).toEqual(["6)443 = [73] R [5]", "6)438 = [73]", "443 ÷ 6 = [73] R [5]"]);
    expect([answerLine(both), answerLine(wholeNumber(73)), answerLine({ parts: [value("blank-1", "20"), value("blank-2", "30")] })]).toEqual(["73 R5", "73", "20, 30"]);
  });

  it.each(["front", "back"] as const)("are looked at on the side and at the place of each question: %s", (side) => {
    const template = TEMPLATES.get("blanks-1x10");
    const sheet = validateSnapshot(factsSnapshot);
    if (!template || !sheet.ok) throw new Error("no sheet");
    const found = sheet.snapshot.sheets.get("equal-groups");
    if (!found) throw new Error("no sheet");
    const row = found.back.rows[0];
    const places = template.sides[side].places.map((place, i) => (i === 3 ? { ...place, forms: [] } : place));
    const broken = { ...template, sides: { ...template.sides, [side]: { ...template.sides[side], places } } };
    const content = { instruction: "Write the missing number.", template: broken, rows: [{ ...row, items: 4 }] };
    const both = { ...found, front: { ...content, rows: [{ ...row, id: "f", items: 4 }] }, back: content };
    const pages = buildPages([{ sheet: both, levelName: "2", attempt: 1, qr: { front: "f", back: "b" }, items: sheetItems(both, "child", 1) }]);
    const page = side === "front" ? 125 : 126;
    const problem = `Page ${page}: question 4 has its blanks where the template "blanks-1x10" has no answer area.`;
    // The problem names its sheet, page and the slot of the question, for the finding of the build.
    expect(pages).toEqual({ ok: false, problems: [problem], failures: [{ problem, sheet: "equal-groups", page, slot: "slot-4" }] });
  });

  it("stop a page with a question that has no place, and name it", () => {
    const [sheet] = wideSnapshot.sheets;
    const mul = SHAPES.get("mul.column");
    if (!mul) throw new Error("no shape");
    const odd = shapeLibrary([{ ...mul, worstCase: (l) => ({ ...mul.worstCase(l), question: { a: 1000, b: 2 } }), face: (q) => ((q as { a: number }).a === 1000 ? mul.face(q) : equation("5", "×", "7", "=", "□")) }]);
    expect(planBook({ snapshot: { ...wideSnapshot, sheets: [sheet] }, book: wideBook }, odd)).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringMatching(/^Page \d+: question 1 is an equation question and the template "columns-2x4-wide" has no place for one\.$/)]) });
  });
});

describe("the templates of fields", () => {
  const book = placesBook();
  const fields = (rows: number, prompt = "4307".slice(0, rows), label = "tens"): Face => ({ kind: "fields", prompt, rows: Array.from({ length: rows }, (_, i) => ({ label: i === 0 ? label : `row ${i}`, blank: `blank-${i + 1}` })) });
  const digits = (rows: number, value = "4"): Answer => ({ parts: Array.from({ length: rows }, (_, i) => ({ name: `blank-${i + 1}`, kind: "digit" as const, value })) });
  const own = (page: PageModel, number: number) => page.regions.filter((g) => g.item === `${page.id}/${number}`);

  it("hold four questions of up to 4 rows, or six of up to 2 rows, on both sides of the example book", () => {
    expect(book.pages.map((p) => `${p.template} ${regions(p, "slot").length}`)).toEqual(["places-2x3 6", "places-2x3 6", "places-2x2 4", "places-2x2 4"]);
    expect(["places-2x2", "places-2x3"].map((id) => TEMPLATES.get(id)?.holds.rows)).toEqual([4, 2]);
  });

  it("stack the rows of each question, with all answer areas of a side in two columns and below the prompt", () => {
    for (const page of book.pages) {
      expect(new Set(regions(page, "answer").map(({ rect }) => rect.x)).size).toBe(2);
      for (const slot of regions(page, "slot")) {
        const number = Number(slot.id.split("-").at(-1));
        const [question] = own(page, number).filter((g) => g.role === "question");
        const areas = own(page, number).filter((g) => g.role === "answer").map(({ rect }) => rect);
        expect(new Set(areas.map((a) => a.x)).size).toBe(1);
        areas.slice(1).forEach((area, i) => expect(area.y).toBeGreaterThanOrEqual(areas[i].y + areas[i].h));
        const [prompt] = question.ink.filter((i) => i.kind === "text");
        for (const area of areas) expect(area.y).toBeGreaterThan(prompt.rect.y + prompt.rect.h);
      }
    }
  });

  it("give each row a label, an area and a reach with the name of its part, and no work area", () => {
    const [, , front] = book.pages;
    const item = book.items.find((i) => i.id === `${front.id}/4`);
    expect(item?.face).toMatchObject({ kind: "fields", rows: [{ label: "hundreds", blank: "hundreds" }, { label: "tens", blank: "tens" }, { label: "ones", blank: "ones" }] });
    expect(own(front, 4).map((g) => [g.id.slice(front.id.length + 1), g.role, g.part])).toEqual([["slot-4", "slot", null], ["label-4", "label", null], ["question-4", "question", null],
      ...["hundreds", "tens", "ones"].flatMap((part) => [[`answer-4-${part}`, "answer", part], [`reach-4-${part}`, "reach", part]])]);
    const [question] = own(front, 4).filter((g) => g.role === "question");
    expect(texts(question)).toEqual([item?.face.kind === "fields" ? item.face.prompt : "", "hundreds", "tens", "ones"]);
    expect(book.pages.flatMap((page) => regions(page, "work"))).toEqual([]);
  });

  it("put a line above a question that stands below another one", () => {
    expect(book.pages.map((page) => regions(page, "question").map((g) => g.ink.filter((i) => i.kind === "fill").length))).toEqual([[0, 0, 1, 1, 1, 1], [0, 0, 1, 1, 1, 1], [0, 0, 1, 1], [0, 0, 1, 1]]);
  });

  it.each<[string, string, Face, Answer, string | null]>([
    ["4 rows", "places-2x2", fields(4), digits(4), null],
    ["2 rows", "places-2x3", fields(2), digits(2), null],
    ["2 rows in the template of 4", "places-2x2", fields(2), digits(2), null],
    ["3 rows", "places-2x3", fields(3), digits(3), 'needs 3 rows and the template "places-2x3" has 2'],
    ["5 rows", "places-2x2", fields(5, "4307"), digits(5), 'needs 5 rows and the template "places-2x2" has 4'],
    ["a prompt of 5 characters", "places-2x2", fields(2, "43070"), digits(2), 'needs 5 characters in the prompt and the template "places-2x2" has 4'],
    ["a label of 10 characters", "places-2x2", fields(2, "43", "ten thousand"), digits(2), 'needs 12 characters in a label and the template "places-2x2" has 9'],
    ["an answer of 5 characters", "places-2x2", fields(2), digits(2, "10000"), 'needs 5 characters in an answer and the template "places-2x2" has 4'],
    ["fields in a template of equations", "facts-2x10", fields(2), digits(2), 'is a fields question and the template "facts-2x10" has no place for one'],
    ["fields in a template of brackets", "brackets-2x3", fields(2), digits(2), 'is a fields question and the template "brackets-2x3" has no place for one'],
    ["an equation in a template of fields", "places-2x2", { kind: "equation", tokens: [{ text: "5" }, { blank: "answer" }] }, wholeNumber(5), 'is an equation question and the template "places-2x2" has no place for one'],
    ["a stack in a template of fields", "places-2x3", { kind: "column", top: "24", sign: "×", bottom: "3" }, wholeNumber(72), 'is a column question and the template "places-2x3" has no place for one'],
  ])("say whether %s fits", (_name, id, face, answer, problem) => {
    const template = TEMPLATES.get(id);
    if (!template) throw new Error("no template");
    expect(fitProblem(template, face, answer)).toBe(problem);
  });

  it("take fields in no other template, and show a question of fields with its answer", () => {
    expect([...LAYOUTS.values()].filter((t) => t.faces.includes("fields")).map((t) => [t.id, t.faces])).toEqual([["places-2x2", ["fields"]], ["places-2x3", ["fields"]]]);
    expect(questionText(fields(2, "40"), { parts: [{ name: "blank-1", kind: "digit", value: "4" }, { name: "blank-2", kind: "digit", value: "0" }] })).toBe("40 tens [4] row 1 [0]");
  });
});

describe("the template of bar models", () => {
  const book = inventedBook();
  const figures = book.pages.filter((p) => p.template === "figures-1x4");
  const bar = (parts: number, size = "15"): Face => ({ kind: "figure", figure: { kind: "bar-model", parts: Array.from({ length: parts }, () => size), totalLabel: "?" }, prompt: "Total =", blank: "answer" });
  const template = TEMPLATES.get("figures-1x4");
  if (!template) throw new Error("no template");

  it("holds four questions on each side, one under the other, with one column of answer areas at the right end", () => {
    expect(figures.map((p) => [p.side, regions(p, "slot").length, new Set(regions(p, "answer").map((a) => a.rect.x)).size])).toEqual([["front", 4, 1], ["back", 4, 1]]);
    for (const side of ["front", "back"] as const) {
      const places = template.sides[side].places;
      const live = contentLeft(side);
      places.forEach((place, i) => {
        expect("frame" in place && place.frame.w).toBe(288);
        expect("reach" in place && place.reach.x + place.reach.w).toBe(live + CONTENT_WIDTH);
        if (i > 0) expect(place.slot.y).toBe(places[i - 1].slot.y + places[i - 1].slot.h);
      });
    }
  });

  it("draws a bar for each part, side by side and of one width, with its part in the middle, then the bracket, the label of the total and the prompt", () => {
    for (const page of figures) {
      for (const item of book.items.filter((i) => i.id.startsWith(`${page.id}/`))) {
        if (item.face.kind !== "figure") throw new Error("no figure");
        const { parts } = item.face.figure;
        const [question] = page.regions.filter((g) => g.item === item.id && g.role === "question");
        const outlines = question.ink.filter((i) => i.kind === "outline").map((i) => i.rect);
        expect(outlines).toHaveLength(parts.length);
        outlines.forEach((o, i) => { expect(o.w).toBeCloseTo(288 / parts.length, 9); expect(o.x).toBeCloseTo(outlines[0].x + i * o.w, 9); expect(o.y).toBe(outlines[0].y); });
        expect(texts(question)).toEqual([...parts, "?", "Total ="]);
        const words = question.ink.filter((i) => i.kind === "text");
        // The parts stand in their line, the label of the total and the prompt in the line of the area, apart from it.
        const [area] = page.regions.filter((g) => g.item === item.id && g.role === "answer");
        for (const word of words.slice(0, parts.length)) expect(word.rect.y + word.rect.h).toBeLessThan(area.rect.y);
        for (const word of words.slice(parts.length)) expect(word.rect.y + word.rect.h / 2).toBeCloseTo(area.rect.y + area.rect.h / 2, 9);
        expect(question.ink.filter((i) => i.kind === "fill")).toHaveLength(3);
      }
    }
  });

  it("gives each question a label, a question, an answer area and its reach, and no work area", () => {
    const [front] = figures;
    expect(front.regions.filter((g) => g.item === `${front.id}/2`).map((g) => [g.id.slice(front.id.length + 1), g.role, g.part])).toEqual([["slot-2", "slot", null], ["label-2", "label", null], ["question-2", "question", null], ["answer-2", "answer", "answer"], ["reach-2", "reach", "answer"]]);
    expect(figures.flatMap((p) => regions(p, "work"))).toEqual([]);
  });

  it.each<[string, string, Face, Answer, string | null]>([
    ["2 bars", "figures-1x4", bar(2), wholeNumber(30), null],
    ["6 bars", "figures-1x4", bar(6, "99"), wholeNumber(594), null],
    ["7 bars", "figures-1x4", bar(7), wholeNumber(105), 'needs 7 bars and the template "figures-1x4" has 6'],
    ["a figure in a template of fields", "places-2x2", bar(2), wholeNumber(30), 'is a figure question and the template "places-2x2" has no place for one'],
    ["a figure in a template of stacks", "columns-2x4", bar(2), wholeNumber(30), 'is a figure question and the template "columns-2x4" has no place for one'],
    ["a figure in a template of equations", "facts-2x10", bar(2), wholeNumber(30), 'is a figure question and the template "facts-2x10" has no place for one'],
    ["an equation in the template of figures", "figures-1x4", { kind: "equation", tokens: [{ text: "5" }, { blank: "answer" }] }, wholeNumber(5), 'is an equation question and the template "figures-1x4" has no place for one'],
    ["a stack in the template of figures", "figures-1x4", { kind: "column", top: "24", sign: "×", bottom: "3" }, wholeNumber(72), 'is a column question and the template "figures-1x4" has no place for one'],
    ["fields in the template of figures", "figures-1x4", { kind: "fields", prompt: "40", rows: [{ label: "tens", blank: "tens" }] }, { parts: [{ name: "tens", kind: "digit", value: "4" }] }, 'is a fields question and the template "figures-1x4" has no place for one'],
  ])("says whether %s fits", (_name, id, face, answer, problem) => {
    const found = TEMPLATES.get(id);
    if (!found) throw new Error("no template");
    expect(fitProblem(found, face, answer)).toBe(problem);
  });

  it("takes figures in no other template, and shows a figure with its answer", () => {
    expect([...LAYOUTS.values()].filter((t) => t.faces.includes("figure")).map((t) => [t.id, t.faces])).toEqual([["figures-1x4", ["figure"]]]);
    expect(questionText(bar(3), wholeNumber(45))).toBe("15 15 15 ? Total = [45]");
    expect(needsOf(bar(4, "99"), wholeNumber(396))).toEqual({ bars: 4 });
  });
});

describe("the template of word problems", () => {
  // Pages 5 and 6 of the invented book: three word problems a side, each with its flow text, its work area and one area.
  const book = inventedBook();
  const [front, back] = book.pages.slice(4);
  const own = (page: PageModel, number: number, role: RegionRole) => page.regions.filter((r) => r.role === role && r.id.endsWith(`/${role}-${number}`));
  const flowOf = (page: PageModel, number: number) => own(page, number, "question")[0].ink.find((i) => i.kind === "flow");
  const unitOf = (page: PageModel, number: number) => own(page, number, "question")[0].ink.find((i) => i.kind === "text");

  it("has three places a side that end above the time log and the QR code, one below the other", () => {
    expect([front, back].map((p) => p.template)).toEqual(["stories-1x3", "stories-1x3"]);
    // The stories of Word-final start at 113.43 and stand 198 apart, across the content.
    expect(regions(front, "slot").map((s) => s.rect)).toEqual([r(112, 113.43, 442, 190), r(112, 311.43, 442, 190), r(112, 509.43, 442, 190)]);
    expect(regions(back, "slot").map((s) => s.rect)).toEqual([r(58, 113.43, 442, 190), r(58, 311.43, 442, 190), r(58, 509.43, 442, 190)]);
    const lowest = Math.max(...regions(front, "slot").map(({ rect }) => rect.y + rect.h));
    expect(lowest).toBeLessThanOrEqual(one(front, "qr").rect.y);
    expect(lowest).toBeLessThan(700);
  });

  it("puts the number on the line of the first line of the text, the text across the place, the work below it and the unit right of the area", () => {
    const closeTo = (got: Rect | undefined, want: Rect) => (["x", "y", "w", "h"] as const).forEach((k) => expect(got?.[k]).toBeCloseTo(want[k], 6));
    for (const [page, x] of [[front, 112], [back, 58]] as const) {
      [113.43, 311.43, 509.43].forEach((y, i) => {
        const n = i + 1;
        // The letters of the number stand on the line of the letters of the first line: 1.005 of 13 points below the top of the flow.
        closeTo(own(page, n, "label")[0].rect, r(x, y + 3.305, 29.6, 15));
        expect(flowOf(page, n)).toMatchObject({ kind: "flow", role: "body-large" });
        closeTo(flowOf(page, n)?.rect, r(x + 29.6, y + 2, 412.4, 91.9));
        expect(own(page, n, "work").map((w) => w.ink)).toEqual([[]]);
        expect(unitOf(page, n)).toMatchObject({ kind: "text", role: "answer-unit", align: "left" });
        // The unit always stands right of the box, to the content edge: a unit wider than 68 points moves the box, its
        // reach and the end of the work area left by the difference.
        // The boxes of a side stay in one column: the widest unit of the side moves them all.
        const unit = unitOf(page, n);
        const over = Math.max(0, ...[1, 2, 3].map((k) => { const u = unitOf(page, k); return roleTextWidth(u?.kind === "text" ? u.text : "", PRINTED_ROLES.unit) - 68; }));
        closeTo(own(page, n, "work")[0].rect, r(x + 29.6, y + 99.9, 240.9 - over, 88));
        closeTo(own(page, n, "answer")[0].rect, r(x + 282 - over, y + 103.57, 83, 51));
        // The reach ends 8 points right of the box, before the unit, and 9 points above it, below a fifth line of the story.
        closeTo(own(page, n, "reach")[0].rect, r(x + 274.5 - over, y + 94.57, 98.5, 69.6));
        closeTo(unit?.rect, r(x + 374 - over, y + 106.07, 68 + over, 51));
        closeTo(own(page, n, "question")[0].rect, r(x + 29.6, y, 412.4, 190));
      });
    }
  });

  it("gives the text room for five lines of the story role, more than the three lines of 12 points of engine s24", () => {
    // Four line heights of 18.75 points and a line box of 1.3 of 13 points: 91.9. The approved page is narrower, so a long
    // story of a frozen bank takes a fifth line.
    const role = TYPE_ROLES[PRINTED_ROLES.story];
    const { flow } = PRINT_RULES.story;
    expect((flow.lines - 1) * role.lineHeight + LINE_BOX_EMS * role.size).toBeLessThanOrEqual(flow.h);
    expect(flow.lines * (12 / role.size)).toBeGreaterThan(3);
    for (const page of [front, back]) for (const n of [1, 2, 3]) expect(flowOf(page, n)?.rect.h).toBe(flow.h);
  });

  it("keeps the answer areas in one column, outside the work, and the work outside every reach", () => {
    for (const page of [front, back]) {
      expect(new Set(regions(page, "answer").map((a) => a.rect.x)).size).toBe(1);
      for (const work of regions(page, "work")) for (const reach of regions(page, "reach")) expect(work.rect.x + work.rect.w).toBeLessThan(reach.rect.x);
    }
  });

  it("takes word problems only, and no other template takes them", () => {
    const story = book.items.find((i) => i.face.kind === "story")!;
    const stack = book.items.find((i) => i.face.kind === "column")!;
    const stories = TEMPLATES.get("stories-1x3")!;
    expect(fitProblem(stories, story.face, story.answer)).toBeNull();
    expect(fitProblem(stories, stack.face, stack.answer)).toBe('is a column question and the template "stories-1x3" has no place for one');
    const fractionStories = TEMPLATES.get(FRACTION_STORY_TEMPLATE)!;
    for (const template of LAYOUTS.values()) if (!template.faces.includes("story")) expect(fitProblem(template, story.face, story.answer)).toMatch(/is a story question and the template .* has no place for one/);
    expect(fitProblem(stories, story.face, { parts: [{ ...story.answer.parts[0], value: "12345" }] })).toBe('needs 5 characters in an answer and the template "stories-1x3" has 4');
    expect(fitProblem(fractionStories, story.face, { parts: [{ ...story.answer.parts[0], value: "1 2/11" }] })).toBeNull();
    for (const { places } of Object.values(fractionStories.sides)) {
      for (const place of places) {
        if (!("flow" in place)) throw new Error("expected a story place");
        expect([place.answer.w, place.answer.h]).toEqual([100.8, 42]);
        expect(place.unit.x - (place.answer.x + place.answer.w)).toBeCloseTo(9.6);
        expect(place.unit.x).toBeGreaterThan(place.reach.x + place.reach.w);
        expect(place.unit.y + place.unit.h / 2).toBeCloseTo(place.answer.y + place.answer.h / 2);
      }
    }
  });
});

describe("fraction responses", () => {
  it.each(["fractions-1x4", "fractions-1x6", "fractions-1x8", "expressions-1x10", "expressions-wide-1x10"])("checks prompt and answer lengths separately in %s", (id) => {
    const template = TEMPLATES.get(id);
    if (!template) throw new Error("Missing fraction template");
    const equation = (text: string): Face => ({ kind: "equation", tokens: [{ text }, { text: "=" }, { blank: "answer" }] });
    const answer = (value: string): Answer => ({ parts: [{ name: "answer", kind: "fraction", value }] });
    const capacity = id === "expressions-wide-1x10" ? 11 : 9;
    const expression = equation("1/2 + 1/3");
    expect(fitProblem(template, expression, answer("5/6"))).toBeNull();
    expect(fitProblem(template, expression, answer("1".repeat(capacity)))).toBeNull();
    expect(fitProblem(template, expression, answer("1".repeat(capacity + 1)))).toContain(`needs ${capacity + 1} characters in an answer`);
    expect(fitProblem(template, equation("7/5"), answer("1".repeat(21)))).toContain("needs 21 characters in an answer");
    expect(fitProblem(template, equation("1".repeat(41)), answer("1"))).toContain("needs 41 characters in a number");
    expect(fitProblem(template, equation("(2/3 + 1/2) × (1/4 + 1/6)"), answer("1/2"))).toBeNull();
    const placeName: Answer = { parts: [{ name: "answer", kind: "place-name", value: "thousandths" }] };
    const placeProblem = fitProblem(template, equation("Place of 1"), placeName);
    expect(placeProblem).toBe(capacity === 11 ? null : `needs 11 characters in a place name and the template "${id}" has 9`);
  });

  it.each([[4, 4, 13], [6, 6, 13], [8, 8, 13], [5, 8, 13], [8, 8, 17], [5, 8, 17]])("lays out %i fraction conversions in reading order with %i places available, bottoms from %i", (items, capacity, low) => {
    const template = `fractions-1x${capacity}`;
    const bottom = { min: low, max: low + 3 };
    const whole = { min: 9, max: 12 };
    const snapshot = {
      ...factsSnapshot,
      topics: [{ ...factsSnapshot.topics[0], sheets: ["fraction-conversions"] }],
      sheets: [{
        id: "fraction-conversions", firstPage: 1,
        front: {
          instruction: "Write each answer as a mixed number.",
          template,
          rows: [{ id: "mixed", shape: "frac.to-mixed", items, limits: { bottom, whole, wholeAnswer: "never", reduces: "never" } }],
        },
        back: {
          instruction: "Write each answer as an improper fraction.",
          template,
          rows: [{ id: "improper", shape: "frac.to-improper", items, limits: { bottom, whole } }],
        },
      }],
    };
    const book = { ...factsRequest, sheets: [{ ...factsRequest.sheets[0], sheetId: "fraction-conversions", startsDay: true }] };
    // Rules for every workbook, every level (2026-12-13) put a Solution on a new opener. This check measures
    // the original practice geometry. The next test covers the opener.
    const plan = planBook({ snapshot, book }, undefined, undefined, { legacyContent: true });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const [front, back] = plan.pages;
    expect(front.captures.map(capture => capture.kind)).toEqual(["time-log"]);
    expect(back.captures).toEqual([]);
    const answers = (page: PageModel) => regions(page, "answer").map(({ rect }) => rect);
    expect(answers(back)).toEqual(answers(front).map(({ x, ...rest }) => ({ x: x - 54, ...rest })));
    for (const page of plan.pages) {
      const slots = regions(page, "slot");
      expect(slots).toHaveLength(items);
      expect(slots[0].rect.y).toBe(90);
      const last = slots[items - 1].rect;
      expect(last.y + last.h).toBeCloseTo(690);
      expect(answers(page)).toHaveLength(items);
      expect(new Set(answers(page).map(({ x }) => x)).size).toBe(2);
      expect(answers(page).every(({ w }) => w === 144)).toBe(true);
      const labels = regions(page, "label").sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
      const onSide = plan.items.filter(item => item.side === page.side);
      expect(labels.flatMap(texts)).toEqual(onSide.map(item => `(${item.number})`));
      expect(labels.map(label => label.item)).toEqual(onSide.map(item => item.id));
      expect(regions(page, "answer").map(answer => [answer.id, answer.item, answer.part])).toEqual(
        onSide.map(item => [`${page.id}/answer-${item.number}`, item.id, item.answer.parts[0].name]),
      );
      for (const { ink } of regions(page, "question")) {
        expect(ink[0]).toMatchObject({
          kind: "math",
          align: "right",
          notation: page.side === "front" ? { kind: "frac", form: "stacked" } : { kind: "mixed" },
        });
        expect(ink[1]).toMatchObject({ kind: "text", text: "=" });
        expect(ink[0].rect.x + ink[0].rect.w).toBeCloseTo(ink[1].rect.x);
      }
      expect(checkPage(page, plan.items, true)).toEqual([]);
    }
  });

  it.each([[4, 4], [5, 8], [6, 6]])("keeps %i opening fraction conversions below the Solution, with %i places available", (items, capacity) => {
    // Rules for every workbook, every level (2026-12-13): the Solution stands above the questions and works another question.
    const template = `fractions-1x${capacity}`;
    const limits = { bottom: { min: 13, max: 16 }, whole: { min: 9, max: 12 } };
    const snapshot = {
      ...factsSnapshot, level: { ...factsSnapshot.level, contentRules: "source-content-v1" },
      topics: [{ ...factsSnapshot.topics[0], sheets: ["fraction-conversions"] }],
      sheets: [{
        id: "fraction-conversions", firstPage: 1,
        front: { instruction: "Write each answer as a mixed number.", template,
          rows: [{ id: "mixed", shape: "frac.to-mixed", items, limits: { ...limits, wholeAnswer: "never", reduces: "never" } }] },
        back: { instruction: "Write each answer as an improper fraction.", template,
          rows: [{ id: "improper", shape: "frac.to-improper", items, limits }] },
      }],
    };
    const book = { ...factsRequest, sheets: [{ ...factsRequest.sheets[0], sheetId: "fraction-conversions" }] };
    const plan = planBook({ snapshot, book });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    for (const page of plan.pages) {
      const panel = one(page, "example");
      expect(texts(panel)[0]).toBe("Solution");
      const slots = regions(page, "slot");
      expect(slots).toHaveLength(items);
      expect(Math.min(...slots.map(({ rect }) => rect.y))).toBeGreaterThanOrEqual(panel.rect.y + panel.rect.h);
      expect(Math.max(...slots.map(({ rect }) => rect.y + rect.h))).toBeLessThanOrEqual(700);
      expect(checkPage(page, plan.items, true)).toEqual([]);
    }
  });

  it("keeps a long expression from a saved fraction row in its original template", () => {
    const sheet = factsSnapshot.sheets[0];
    const expression = "(1/3 + 1/2) × (1/4 + 1/4)";
    const snapshot = {
      ...factsSnapshot,
      topics: [{ ...factsSnapshot.topics[0], sheets: [sheet.id] }],
      sheets: [{
        ...sheet,
        front: {
          instruction: "Calculate.",
          template: "fractions-1x4",
          rows: [
            { id: "short", shape: "frac.expression", items: 1, limits: { expressions: ["1/2 + 1/3"] } },
            { id: "long", shape: "frac.expression", items: 1, limits: { expressions: [expression] } },
          ],
        },
      }],
    };
    const book = { ...factsRequest, sheets: [{ ...factsRequest.sheets[0], sheetId: sheet.id }] };
    // Rules for every workbook, every level (2026-12-13) work each form where it first appears. This check reads
    // the question line and the template of a saved row.
    const plan = planBook({ snapshot, book }, undefined, undefined, { legacyContent: true });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const [front] = plan.pages;
    expect(front.template).toBe("fractions-1x4");
    const [short, long] = regions(front, "question");
    expect(texts(long)).toEqual([expression, "="]);
    expect(long.ink[0].rect.w).toBeGreaterThan(short.ink[0].rect.w);
    expect(answerLine(plan.items.find(item => item.id === long.item)!.answer)).toBe("5/12");
    expect(checkPage(front, plan.items, true)).toEqual([]);
  });
});

describe("the place of the time log", () => {
  const rectsOf = (place: ItemPlace) => Object.values(place).flatMap((value) => {
    const all = Array.isArray(value) ? value.flatMap((v: unknown) => (v && typeof v === "object" && "x" in v ? [v] : v && typeof v === "object" ? Object.values(v as object) : [])) : [value];
    return all.flatMap((v) => (v && typeof v === "object" && "x" in v && "w" in v ? [v as Rect] : v && typeof v === "object" ? Object.values(v as object).filter((o): o is Rect => !!o && typeof o === "object" && "w" in o) : []));
  });
  const overlap = (a: Rect, b: Rect) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.01 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.01;

  it("is on the front of every template, on the line of the heading at the right of the content, apart from every other rectangle", () => {
    // Opt-in templates have their own frames, including the full-width worksheet.
    expect(TEMPLATES.size).toBe(LAYOUTS.size + 38 + 7 + 3 + 4 + 1 + 1 + 3 + 3 + 2 + 4 + 1 + 1 + 1 + 1 + 1 + 1 + 2 + 1 + 5); // Linear working, story pairs, decimal stacks example three-fraction rewrites and mixed work.
    for (const template of TEMPLATES.values()) {
      expect(template.sides.back.frame.timeLog).toBeNull();
      const { frame, places, example } = template.sides.front;
      const log = frame.timeLog;
      if (!log) throw new Error(`${template.id} has no time log`);
      const own = [log.rect, log.rule, ...log.fields.flatMap((f) => [f.box, f.reach]), ...log.texts.map((t) => t.rect)];
      for (const rect of own) {
        expect(rect.y, template.id).toBeGreaterThanOrEqual(34.5);
        expect(rect.y + rect.h, template.id).toBeLessThanOrEqual(57.5);
        expect(rect.y + rect.h, template.id).toBeLessThanOrEqual(log.rect.y + log.rect.h);
        expect(rect.x + rect.w, template.id).toBeLessThanOrEqual(554.01);
      }
      // The heading line of a page with a time log ends before it (buildPage), so only the rest of the frame is apart.
      const others = [frame.instruction, frame.footer, frame.qr, ...places.flatMap(rectsOf), ...(example ? [example] : [])];
      expect(others.length, template.id).toBeGreaterThan(10);
      for (const other of others) expect(overlap(log.rect, other), `${template.id} ${JSON.stringify(other)}`).toBe(false);
      // No text of the time field stands in the clear space of a field but the colon it stands round.
      for (const t of log.texts) for (const field of log.fields) if (t.text !== ":") expect(overlap(t.rect, field.reach), `${template.id} "${t.text}"`).toBe(false);
    }
  });

});

// The worked example is one more question of the first row: it must never show a question of the page or its answer.
describe("the worked example of a side", () => {
  it("never shows a question of the page or its answer: a row that allows only that question prints the box alone", () => {
    const input = exampleSheetInput();
    const [row] = (input.snapshot as typeof carrySnapshot).sheets[0].front.rows;
    // Only 11 x 2 = 22 is possible in the first row.
    Object.assign(row, { items: 1, limits: { ...row.limits, a: { min: 11, max: 11 }, b: { min: 2, max: 2 }, product: { min: 22, max: 22 } } });
    const plan = planBook(input);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const [front] = plan.pages;
    const asked = plan.items.filter((i) => i.id.startsWith(`${front.id}/`));
    expect(asked.some((i) => canonicalJson(i.answer).includes("22"))).toBe(true);
    const example = front.regions.find((r) => r.role === "example")!;
    expect(example.ink).toEqual(exampleInk(example.rect, null));
  });

  it("compares an answer as it prints: the same value stored as another kind is the same answer", () => {
    const read = validateSnapshot(structuredClone(exampleSheetInput().snapshot));
    if (!read.ok) throw new Error(read.problems.join("\n"));
    const sheet = [...read.snapshot.sheets.values()][0];
    const first = workedExample(sheet, "front")!;
    const [part] = first.answer.parts;
    const other = ANSWER_KINDS.find((k) => k !== part.kind && k !== "quantity")!;
    // Another question of the page whose answer prints as the example's answer, stored as another kind.
    const asked = [{ face: { ...first.face, kind: "other" } as unknown as Face, answer: { parts: [{ ...part, kind: other }] } }];
    const next = workedExample(sheet, "front", asked);
    expect(next === null || printedLine(next.answer) !== printedLine(first.answer)).toBe(true);
  });

  it("never picks a worked question whose question line is wider than its panel", () => {
    const read = validateSnapshot(structuredClone(exampleSheetInput().snapshot));
    if (!read.ok) throw new Error(read.problems.join("\n"));
    const sheet = [...read.snapshot.sheets.values()][0];
    expect(workedExample(sheet, "front")).not.toBeNull();
    // A panel too narrow for the stacks and for the question line: no seed fits, so the panel prints no worked question.
    const { template } = sheet.front;
    const example = template.sides.front.example!;
    const narrow = { ...sheet, front: { ...sheet.front, template: { ...template, sides: { ...template.sides, front: { ...template.sides.front, example: { ...example, w: 60 } } } } } };
    expect(workedExample(narrow, "front")).toBeNull();
  });

  it("keeps the example of every earlier book when it is not on the page", () => {
    const [front] = exampleSheetBook().pages;
    const example = front.regions.find((r) => r.role === "example")!;
    expect(example.ink.length).toBeGreaterThan(exampleInk(example.rect, null).length);
  });
});

describe("the parts of FigJam section 09 (engine s30)", () => {
  // Disproved if a worked example that carries prints no carry box or no place names, a page prints carry places when its
  // example makes no carry or under its first row, or a note with a worked pair prints anything but its words and stacks.
  const METHOD = "Multiply the ones, then the tens, and add the carry.";
  const carrying = (method?: string) => {
    const input = exampleSheetInput();
    const front = (input.snapshot as typeof carrySnapshot).sheets[0].front as { rows: { limits: Record<string, unknown> }[]; method?: string };
    const carries = front.rows[1].limits;
    for (const row of front.rows) row.limits = { ...carries };
    if (method) front.method = method;
    const plan = planBook(input);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    return plan;
  };
  const E = PRINT_RULES.example;

  it("captions a worked example with the method of its side, and with \"Solution\" without one", () => {
    const [front] = carrying(METHOD).pages;
    expect(one(front, "example").ink[1]).toMatchObject({ kind: "text", text: METHOD, role: PRINTED_ROLES.exampleCaption });
    expect(one(carrying().pages[0], "example").ink[1]).toMatchObject({ kind: "text", text: E.caption.text });
  });

  it("prints the carry of each step in its box: white with the carry it makes, then grey with the carry it adds, and names the place of each line", () => {
    const plan = carrying(METHOD);
    const [front] = plan.pages;
    const ink = one(front, "example").ink;
    // The border of a carry box stands half its width inside the outer edge of the print rules.
    const boxes = ink.filter((i) => i.kind === "outline" && near(i.rect.w, E.carry.w - E.carry.outline) && near(i.rect.h, E.carry.h - E.carry.outline));
    // The carry that a step makes has a dashed border; the grey box of the carry that a step adds has a solid one.
    expect(boxes.map((b) => b.kind === "outline" && [b.color, b.radius, b.dash])).toEqual([["black", E.radius, E.carry.dash], ["rule-grey", E.radius, undefined]]);
    const [made, added] = boxes;
    expect(ink.some((i) => i.kind === "fill" && i.color === "note-grey" && canonicalJson(i.rect) === canonicalJson(added.rect))).toBe(true);
    const inBox = (box: Rect) => ink.filter((i) => i.kind === "text" && i.role === PRINTED_ROLES.exampleCarry && i.rect.x >= box.x && i.rect.x + i.rect.w <= box.x + box.w).map((i) => i.kind === "text" && i.text);
    expect(inBox(made.rect)).toEqual([expect.stringMatching(/^[1-9]$/)]);
    expect(inBox(added.rect)).toEqual([`+${inBox(made.rect)[0]}`]);
    expect(texts(one(front, "example")).filter((t) => /^\d\. /.test(t))).toEqual(["1. Ones:", "2. Tens:"]);
    expect(checkPage(front, plan.items)).toEqual([]);
  });

  it("prints a carry place over the tens of each stack of the first row only, and the label after the first one", () => {
    const plan = carrying();
    const [front, back] = plan.pages;
    const carry = one(front, "carry");
    const squares = carry.ink.filter((i) => i.kind === "fill");
    const slots = regions(front, "slot").map((s) => s.rect);
    const firstRow = slots.filter((s) => s.y === Math.min(...slots.map((t) => t.y)));
    expect(squares).toHaveLength(firstRow.length);
    for (const square of squares) {
      expect(square).toMatchObject({ color: "carry-paper", rect: { w: PRINT_RULES.carry.size, h: PRINT_RULES.carry.size } });
      expect(carry.ink.some((i) => i.kind === "outline" && i.color === "carry-grey" && canonicalJson(i.dash) === canonicalJson(PRINT_RULES.carry.dash) && canonicalJson(i.rect) === canonicalJson(square.rect))).toBe(true);
      // Above the first row: never over a question of a lower row.
      expect(square.rect.y + square.rect.h).toBeLessThan(Math.min(...slots.filter((s) => !firstRow.includes(s)).map((s) => s.y)));
    }
    const labels = carry.ink.filter((i) => i.kind === "text");
    const first = squares.reduce((a, b) => (a.rect.x < b.rect.x ? a : b));
    expect(labels).toEqual([expect.objectContaining({ text: PRINT_RULES.carry.label, role: PRINTED_ROLES.exampleLabel })]);
    expect(labels[0].rect.x).toBeCloseTo(first.rect.x + first.rect.w + PRINT_RULES.carry.gap, 6);
    // The back has no worked example: no carry places.
    expect(regions(back, "carry")).toEqual([]);
    expect(checkPage(front, plan.items)).toEqual([]);
  });

  it("prints no carry place when the worked example makes no carry", () => {
    for (const page of goodPages()) expect(regions(page, "carry")).toEqual([]);
  });

  it("is refused by the page rules when a carry place has round corners, has no border or a solid one, or stands on a page with no example", () => {
    const plan = carrying();
    const [front] = plan.pages;
    const carry = one(front, "carry");
    const withCarry = (ink: typeof carry.ink, others = front.regions.filter((r) => r.id !== carry.id)) => checkPage({ ...front, regions: [...others, { ...carry, ink }] }, plan.items).join("\n");
    const square = carry.ink.findIndex((i) => i.kind === "fill");
    expect(withCarry(carry.ink.map((i, k) => (k === square ? { ...i, radius: 3 } : i)))).toMatch(/must print only squares of 18 points with the grey of a carry place/);
    expect(withCarry(carry.ink.filter((i) => i.kind !== "outline"))).toMatch(/must print only squares of 18 points/);
    expect(withCarry(carry.ink.map((i) => (i.kind === "outline" ? { ...i, dash: undefined } : i)))).toMatch(/each with its dashed grey border/);
    expect(withCarry(carry.ink.map((i) => (i.kind === "outline" ? { ...i, dash: [3, 3] as const } : i)))).toMatch(/has a dashed outline, and only the carry boxes of a worked example and the carry places have them, with dashes of 4\.5 and 2\.25 points/);
    expect(withCarry(carry.ink, front.regions.filter((r) => r.id !== carry.id && r.role !== "example"))).toMatch(/needs a worked example on its page/);
    // Only the carry boxes and the carry places are dashed: an answer box with the dashes of a carry box is refused.
    const answers = front.regions.map((r) => (r.role === "answer" ? { ...r, ink: r.ink.map((i) => (i.kind === "outline" ? { ...i, dash: PRINT_RULES.carry.dash } : i)) } : r));
    expect(checkPage({ ...front, regions: answers }, plan.items).join("\n")).toMatch(/"answer-1" has a dashed outline/);
  });

  it("is refused by the level check when the caption is not the method of the side, or a carry place is over no tens", () => {
    const plan = carrying(METHOD);
    const [front] = plan.pages;
    const template = TEMPLATES.get(front.template)!;
    const onPage = plan.items.filter((i) => i.id.startsWith(`${front.id}/`));
    expect(placeProblems(front, template, onPage, null, METHOD)).toEqual([]);
    expect(placeProblems(front, template, onPage, null, null).map((p) => p.message)).toEqual([`the example panel has the caption "${METHOD}", and its side has "Solution"`]);
    const carry = one(front, "carry");
    const moved = { ...front, regions: front.regions.map((r) => (r.id === carry.id ? { ...r, ink: r.ink.map((i) => ({ ...i, rect: { ...i.rect, x: i.rect.x + 5 } })) } : r)) };
    expect(placeProblems(moved, template, onPage, null, METHOD).map((p) => p.slot)).toContain("carry");
  });

  it("is refused by the level check when the working or the carry places are not those of the worked question of the side", () => {
    // Disproved if a page with a wrong carry digit in its example, or with no carry places, passes the level check.
    const input = exampleSheetInput();
    const front = (input.snapshot as typeof carrySnapshot).sheets[0].front as { rows: { limits: Record<string, unknown> }[]; method?: string };
    for (const row of front.rows) row.limits = { ...front.rows[1].limits };
    front.method = METHOD;
    const plan = planBook(input);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const read = validateSnapshot(structuredClone(input.snapshot));
    if (!read.ok) throw new Error(read.problems.join("\n"));
    const sheet = [...read.snapshot.sheets.values()][0];
    const [page] = plan.pages;
    const template = TEMPLATES.get(page.template)!;
    const onPage = plan.items.filter((i) => i.id.startsWith(`${page.id}/`));
    const worked = workedExample(sheet, "front", onPage);
    expect(worked?.steps.some((step) => step.marks.some((m) => m.mark === "carry"))).toBe(true);
    const check = (p: PageModel) => placeProblems(p, template, onPage, null, METHOD, worked).map((x) => x.message);
    expect(check(page)).toEqual([]);
    const plus = one(page, "example").ink.findIndex((i) => i.kind === "text" && i.text.startsWith("+"));
    expect(plus).toBeGreaterThan(0);
    const wrongDigit = { ...page, regions: page.regions.map((r) => (r.role === "example" ? { ...r, ink: r.ink.map((i, k) => (k === plus && i.kind === "text" ? { ...i, text: "+9" } : i)) } : r)) };
    expect(check(wrongDigit)).toEqual(["the example panel does not print the working of the worked question of its side"]);
    const noCarry = { ...page, regions: page.regions.filter((r) => r.role !== "carry") };
    expect(check(noCarry)).toEqual(["the carry places are not the places and the label that the worked question of its side asks for"]);
    const stray = { ...page, regions: page.regions.map((r) => (r.role === "carry" ? { ...r, ink: r.ink.slice(0, 2) } : r)) };
    expect(check(stray)).toEqual(["the carry places are not the places and the label that the worked question of its side asks for"]);
  });

  it("reads the method of a side only for a side with a worked example, on one line", () => {
    const method = (side: "front" | "back", text: string) => {
      const snapshot = structuredClone(exampleSheetInput().snapshot) as typeof carrySnapshot;
      Object.assign(snapshot.sheets[0][side], { method: text });
      const read = validateSnapshot(snapshot);
      return read.ok ? "" : read.problems.join("\n");
    };
    expect(method("front", METHOD)).toBe("");
    expect(method("back", METHOD)).toMatch(/the method is the caption of a worked example, and the back of the template "columns-2x4" has none/);
    expect(method("front", "MW".repeat(30))).toMatch(/does not fit on one line of the example box/);
  });

  it("takes a note of more than 120 characters when its words fit on two lines of the panel of its side", () => {
    // The note of a page with a worked example stands across the example box, wider than the note of a page of stacks.
    const text = "Write the ones of each answer in the box first. Then multiply the tens, add any carry to them, and write the tens before the ones.";
    expect(text.length).toBeGreaterThan(120);
    const input = exampleSheetInput();
    // Two rows of stacks: a note between the rows of a full page takes the third row past the bottom of the rows.
    const front = (input.snapshot as typeof carrySnapshot).sheets[0].front;
    front.rows[0].items = 2;
    Object.assign(front, { note: { text, afterRow: 1 } });
    const plan = planBook(input);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(one(plan.pages[0], "note").rect.h).toBe(PRINT_RULES.note.h);
    expect(checkPage(plan.pages[0], plan.items)).toEqual([]);
  });

  it("stands each carry place over the tens cell of its stack", () => {
    const places = TEMPLATES.get("example-columns-2x3")!.sides.front.places.filter((p): p is ColumnPlace => "topCells" in p);
    for (const place of places) {
      const square = carryPlaceOf(place)!;
      const tens = place.topCells[place.topCells.length - 2];
      expect(square.x + square.w / 2).toBeCloseTo(tens.x + tens.w / 2, 6);
    }
  });
});

describe("a note with a worked pair", () => {
  const PAIR = [
    { caption: "(Addition)", top: "23", sign: "+", bottom: "23", result: "46" },
    { caption: "(Multiplication)", top: "23", sign: "×", bottom: "2", result: "46" },
  ];
  const withPair = (note: Record<string, unknown>) => {
    return planBook(notePracticeInput(note));
  };

  it("prints its words on one line at the top, then the two stacks with \"=\" between them, in a taller panel after the last row", () => {
    const plan = withPair({ text: "Two times a number is that number added to itself.", pair: PAIR });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const [, practice] = plan.pages;
    const panel = one(practice, "note");
    expect(panel.rect.h).toBe(PRINT_RULES.note.pair.h);
    expect(texts(panel)).toEqual(["(Addition)", "2", "3", "+", "2", "3", "4", "6", "=", "(Multiplication)", "2", "3", "×", "2", "4", "6"]);
    expect(panel.ink.filter((i) => i.kind === "text" && i.role === PRINTED_ROLES.exampleResult).map((i) => i.kind === "text" && i.text)).toEqual(["4", "6", "4", "6"]);
    for (const ink of panel.ink) expect(ink.rect.y + ink.rect.h, ink.kind).toBeLessThanOrEqual(panel.rect.y + panel.rect.h);
    expect(panel.rect.y).toBeGreaterThan(Math.max(...regions(practice, "slot").map((s) => s.rect.y + s.rect.h)));
    expect(panel.rect.y + panel.rect.h).toBeLessThan(one(practice, "qr").rect.y);
    expect(checkPage(practice, plan.items)).toEqual([]);
  });

  it("is checked by the level check: each ink of the pair where its side puts it", () => {
    const text = "Two times a number is that number added to itself.";
    const plan = withPair({ text, pair: PAIR });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const [, practice] = plan.pages;
    const template = TEMPLATES.get(practice.template)!;
    const onPage = plan.items.filter((i) => i.id.startsWith(`${practice.id}/`));
    const note = { text, pair: PAIR as never };
    expect(placeProblems(practice, template, onPage, note)).toEqual([]);
    const other = { text, pair: [PAIR[0], { ...PAIR[1], caption: "(Times)" }] as never };
    expect(placeProblems(practice, template, onPage, other).map((p) => p.message)).toEqual(["the note does not print its worked pair as its side has it"]);
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    ["a wrong result", { pair: [{ ...PAIR[0], result: "45" }, PAIR[1]] }, /23 \+ 23 is not 45/],
    ["two results", { pair: [PAIR[0], { ...PAIR[1], bottom: "3", result: "69" }] }, /must have one result, and they have 46 and 69/],
    ["a sign that is not + or ×", { pair: [{ ...PAIR[0], sign: "÷" }, PAIR[1]] }, /sign must be one of "\+", "×"/],
    ["the sign − that no bundled font holds", { pair: [{ ...PAIR[0], top: "69", sign: "−" }, PAIR[1]] }, /sign must be one of "\+", "×"/],
    ["a number that is not whole", { pair: [{ ...PAIR[0], top: "2.3" }, PAIR[1]] }, /top must be a whole number of one to four digits/],
    ["one stack", { pair: [PAIR[0]] }, /pair must be a list of two stacks/],
    ["a row after which it stands", { pair: PAIR, afterRow: 1 }, /a note with a worked pair stands after the last row and has no afterRow/],
    ["words that take two lines", { text: "Two times a number is that number added to itself, so the two stacks below give the same answer.", pair: PAIR }, /must fit on one line/],
  ])("is refused with %s", (_name, change, problem) => {
    const plan = withPair({ text: "Two times a number is that number added to itself.", ...change });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.problems.join("\n")).toMatch(problem);
  });

  it("measures its words by the note panel of its own template", () => {
    // Disproved if words that fit the wide panel of an example sheet are refused there, or fit the narrow panel of 8 stacks.
    const text = "Two times a number is that number added to itself. Both methods agree.";
    const on = (template: string) => {
      const snapshot = structuredClone(carrySnapshot);
      Object.assign(snapshot.sheets[0].front, { template, note: { text, pair: PAIR } });
      for (const row of snapshot.sheets[0].front.rows) row.items = 2;
      const read = validateSnapshot(snapshot);
      return read.ok ? [] : read.problems;
    };
    expect(on("example-columns-2x3")).toEqual([]);
    expect(on("columns-2x4").join("\n")).toMatch(/must fit on one line of the note panel of the template "columns-2x4"/);
  });
});
