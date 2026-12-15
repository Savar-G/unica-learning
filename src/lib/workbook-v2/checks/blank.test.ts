import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PRINT_RULES, wordToken, type Ink, type PageModel, type Rect, type Region, type RegionRole } from "../contract";
import { roleOverhang } from "../layout/text-width";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { drawPage as draw, paint, paintSmooth, toColourPng, toPng, type Canvas } from "../testing/raster";
import { divisionBook, factsBook, goodPages, inventedBook } from "../testing/sample";
import { flatGrey, inkOutside, outer, strayInk } from "./blank";
import { checkImages } from "./images";
import { readPageImage, type PageImage } from "./page-image";

const pages = goodPages();
const [front, back] = pages;
const facts = factsBook().pages;
const divisions = divisionBook().pages;
/** The first page starts a day and has the time log; pages 3 and 4 are bar models. */
const invented = inventedBook().pages;
/** The drawing of a page, made one time. Each call gives a copy that a test can paint on. */
const drawn = new Map<PageModel, Canvas>();
const drawPage = (page: PageModel): Canvas => {
  const canvas = drawn.get(page) ?? draw(page);
  drawn.set(page, canvas);
  return { ...canvas, grey: canvas.grey.slice() };
};
const named = (page: PageModel, name: string): Region => {
  const found = page.regions.find((r) => r.id.endsWith(`/${name}`));
  if (!found) throw new Error(`no ${name}`);
  return found;
};
const imageOf = ({ width, height, grey }: Canvas): PageImage => ({ width, height, low: grey, colour: null });
/** Where a page has ink that its model does not have, when a rectangle is painted on it. */
const placesWith = (page: PageModel, rect: Rect, value = 0): string[] => {
  const canvas = drawPage(page);
  paintSmooth(canvas, rect, value);
  return strayInk(page, imageOf(canvas)).map((s) => s.place);
};
const square = (x: number, y: number, side = 1): Rect => ({ x, y, w: side, h: side });
const middle = ({ x, y, w, h }: Rect): Rect => square(x + w / 2, y + h / 2);

it("the example pages have no ink but that of their models", () => {
  for (const page of [...pages, ...facts, ...divisions, ...invented]) expect(strayInk(page, imageOf(drawPage(page)))).toEqual([]);
});

it("allows the story font’s left bearing and still checks the rest of the label gutter", () => {
  const page = invented[4];
  const flow = named(page, "question-1").ink.find(ink => ink.kind === "flow");
  if (!flow) throw new Error("a word problem must have flow text");
  const { left, top } = outer(flow.rect);
  const canvas = drawPage(page);
  const row = (top + 45) * canvas.width;
  canvas.grey[row + left - 1] = 0;
  expect(strayInk(page, imageOf(canvas))).toEqual([]);
  canvas.grey[row + left - 2] = 0;
  expect(strayInk(page, imageOf(canvas))).toEqual([expect.objectContaining({ slot: "slot-1" })]);
});

describe("a black square of one point", () => {
  const { x, y, w, h } = named(front, "answer-1").rect;
  const reach = named(front, "reach-1").rect;
  const qr = named(front, "qr").rect;
  it.each<[string, PageModel, Rect, string]>([
    ["in an answer area", front, square(x + w / 2, y + h / 2), '"answer-1"'],
    // A round corner curves inside the lines of its sides: the square of its radius at each corner may hold ink.
    ["in an answer area, at its border", front, square(x + PRINT_RULES.answer.radius + PRINT_RULES.answer.outline, y + PRINT_RULES.answer.outline / 2), '"answer-1"'],
    ["in an answer area, at the other corner", front, square(x + w - PRINT_RULES.answer.radius - PRINT_RULES.answer.outline - 1, y + h - PRINT_RULES.answer.outline / 2 - 1), '"answer-1"'],
    ["in a reach, on the left", front, square(reach.x, y + 5), '"reach-1"'],
    ["in a reach, on the right", front, square(reach.x + reach.w - 1, y + 5), '"reach-1"'],
    ["in a reach, beside the border of the answer area", front, square(x + w + PRINT_RULES.answer.outline / 2, y + 5), '"reach-1"'],
    ["in a reach, above", front, square(x + 5, reach.y + 1), '"reach-1"'],
    ["in a reach, below", front, square(x + 5, reach.y + reach.h - 1), '"reach-1"'],
    ["in a work area", front, middle(named(front, "work-3").rect), '"work-3"'],
    ["in the work area of a word problem", invented[4], middle(named(invented[4], "work-1").rect), '"work-1"'],
    ["in the work area of a word problem, right below its text", invented[5], square(named(invented[5], "work-3").rect.x + 2, named(invented[5], "work-3").rect.y), '"work-3"'],
    ["in the answer area of a word problem", invented[4], middle(named(invented[4], "answer-2").rect), '"answer-2"'],
    ["between the work and the reach of a word problem", invented[4], square(named(invented[4], "work-1").rect.x + named(invented[4], "work-1").rect.w + 1.6, named(invented[4], "work-1").rect.y + 50), '"question-1"'],
    ["in the spine zone of a front page", front, square(40, 400), "the spine zone"],
    ["at the inner edge of the spine zone", front, square(111, 400), "the spine zone"],
    ["in the spine zone of a back page", back, square(612 - 111, 400), "the spine zone"],
    ["in the outer margin of a front page", front, square(612 - 30, 400), "the margin"],
    ["in the outer margin of a back page", back, square(29, 400), "the margin"],
    ["in the top margin", front, square(300, 29), "the margin"],
    ["in the bottom margin", front, square(300, 762), "the margin"],
    ["at the corner of the paper", front, square(0, 0), "the spine zone"],
    ["in the quiet zone of the QR code", front, square(qr.x + 1, qr.y + 20), '"qr"'],
    ["at the corner of the quiet zone of the QR code", front, square(qr.x + qr.w - 1, qr.y), '"qr"'],
    ["in the slot of a question", front, square(named(front, "slot-1").rect.x + 1, named(front, "slot-1").rect.y + 1), '"slot-1"'],
    ["beside a digit of a question", front, square(named(front, "question-1").rect.x + 4, named(front, "question-1").rect.y + 4), '"question-1"'],
    ["between two questions", front, square(330, 400), "no rectangle of the page"],
    ["in an answer area in a line", facts[0], middle(named(facts[0], "answer-7").rect), '"answer-7"'],
    ["in an answer area of a ladder", facts[8], middle(named(facts[8], "answer-1-blank-2").rect), '"answer-1-blank-2"'],
    ["in the reach of a ladder", facts[8], square(named(facts[8], "reach-1-blank-2").rect.x + 1, named(facts[8], "reach-1-blank-2").rect.y + 1), '"reach-1-blank-2"'],
    ["in the area of a quotient", divisions[6], middle(named(divisions[6], "answer-1-quotient").rect), '"answer-1-quotient"'],
    ["in the area of a remainder", divisions[6], middle(named(divisions[6], "answer-2-remainder").rect), '"answer-2-remainder"'],
    ["in the reach of a quotient", divisions[6], square(named(divisions[6], "reach-1-quotient").rect.x + 2, named(divisions[6], "reach-1-quotient").rect.y + 2), '"reach-1-quotient"'],
    ["in the work area of a bracket", divisions[13], middle(named(divisions[13], "work-2").rect), '"work-2"'],
    ["at the top of the work area of a bracket", divisions[13], square(named(divisions[13], "work-3").rect.x + 90, named(divisions[13], "work-3").rect.y), '"work-3"'],
    ["in the start box of the time log, left of its colon", invented[0], square(invented[0].captures[0].fields[0].rect.x + 8, invented[0].captures[0].fields[0].rect.y + 8), 'the box "start" of the time-log'],
    ["in the finish box of the time log, near its border", invented[0], square(invented[0].captures[0].fields[1].rect.x + 1, invented[0].captures[0].fields[1].rect.y + 1), 'the box "finish" of the time-log'],
    ["in the clear space of the start box", invented[0], square(invented[0].captures[0].fields[0].reach.x + 0.5, invented[0].captures[0].fields[0].reach.y + 0.5), 'the reach of the box "start" of the time-log'],
    ["in the clear space of the finish box, on the right", invented[0], square(invented[0].captures[0].fields[1].reach.x + invented[0].captures[0].fields[1].reach.w - 1, invented[0].captures[0].fields[1].reach.y + 1), 'the reach of the box "finish" of the time-log'],
    ["inside a bar of a bar model", invented[2], square(named(invented[2], "question-1").ink[0].rect.x + 2, named(invented[2], "question-1").ink[0].rect.y + 2), '"question-1"'],
  ])("%s is found", (_name, page, rect, place) => {
    // A pixel on an edge has its middle on one side of it, so the square can be in the place beside it too.
    const places = placesWith(page, rect);
    expect(places).toContain(place);
    expect(places.length).toBeLessThanOrEqual(2);
  });

  it("is found at each place of each zone, also when it is as light as ink can be", () => {
    const zones = (page: PageModel) => page.regions.filter((r) => ["answer", "reach", "work"].includes(r.role)).map((r) => r.rect)
      .concat([{ x: 0, y: 0, w: page.side === "front" ? 90 : 36, h: 792 }, { x: page.side === "front" ? 576 : 522, y: 0, w: page.side === "front" ? 36 : 90, h: 792 }, { x: 0, y: 0, w: 612, h: 36 }, { x: 0, y: 756, w: 612, h: 36 }]);
    const part = fc.double({ min: 0, max: 1, noNaN: true });
    fc.assert(fc.property(fc.constantFrom(front, back, facts[8]), fc.nat(), part, part, fc.constantFrom(0, 128, 244), (page, which, across, down, value) => {
      const all = zones(page);
      const zone = all[which % all.length];
      const at = square(zone.x + across * (zone.w - 1), zone.y + down * (zone.h - 1));
      // A square that touches the border of an answer area is not in the blank part of the zone.
      const borders = page.regions.filter((r) => r.role === "answer").map(({ rect }) => rect);
      const line = PRINT_RULES.answer.outline / 2;
      const touches = borders.some((b) => at.x < b.x + b.w + line && at.x + 1 > b.x - line && at.y < b.y + b.h + line && at.y + 1 > b.y - line && !(at.x >= b.x + line && at.x + 1 <= b.x + b.w - line && at.y >= b.y + line && at.y + 1 <= b.y + b.h - line));
      fc.pre(!touches);
      const copy = drawPage(page);
      paintSmooth(copy, at, value);
      expect(strayInk(page, imageOf(copy)).length).toBeGreaterThan(0);
    }), { numRuns: 24 });
  });

  it("of a grey of 244 is ink, and of 245 it is paper", () => {
    const { rect } = named(front, "answer-1");
    expect(placesWith(front, middle(rect), 244)).toEqual(['"answer-1"']);
    expect(placesWith(front, middle(rect), 245)).toEqual([]);
  });

  it("is named one time for each place, with the place in points", () => {
    const canvas = drawPage(front);
    for (const x of [150, 160, 170]) paint(canvas, square(x, 190, 3));
    paint(canvas, square(20, 20, 3));
    expect(checkImages([front], [toPng(canvas)])).toEqual([
      "Page 381: the image has ink that the model does not have, at (20, 20) in the spine zone.",
      'Page 381: the image has ink that the model does not have, at (150, 190) in "answer-1".',
    ]);
  });
});

it("a border that is thicker, or a text that leaves its place, is found", () => {
  const { x, y, w, h } = named(front, "answer-1").rect;
  expect(placesWith(front, { x: x - 1.5, y: y - 1.5, w: 3, h: h + 3 }).sort()).toEqual(['"answer-1"', '"reach-1"']);
  expect(placesWith(front, { x: x + 4, y: y - 4, w: 3, h: 3 }).length).toBeGreaterThan(0);
  expect(placesWith(front, { x: 500, y: 40, w: 60, h: 10 })).toEqual(["no rectangle of the page"]);
  expect(w).toBeCloseTo(80.2075, 4);
});

it.each<[string, PageModel, string]>([["an answer area", front, "answer-1"], ["a reach", front, "reach-1"], ["a work area", front, "work-1"], ["the box of a QR code", front, "qr"], ["the area of a remainder", divisions[6], "answer-1-remainder"], ["the work area of a bracket", divisions[6], "work-1"]])("a text over %s is found, also when the model has the text there", (_name, good, zone) => {
  // The text is at the left end of the zone, 8 points high in its middle, and inside it.
  const { rect } = named(good, zone);
  const over = { ...rect, x: rect.x + 4, w: 12 };
  const page: PageModel = { ...good, regions: good.regions.map((r) => (r.id.endsWith("/label-1") ? { ...r, ink: r.ink.map((i) => ({ ...i, rect: over })) } : r)) };
  expect(strayInk(page, imageOf(draw(page))).map((s) => s.place)).toContain(`"${zone}"`);
});

describe("ink in more than one place", () => {
  it("names every place: an answer area and the reach round it, on both sides", () => {
    for (const page of [front, back]) {
      const { x, y } = named(page, "answer-1").rect;
      const canvas = drawPage(page);
      paintSmooth(canvas, square(x - 5, y - 3));
      paintSmooth(canvas, square(x + 5, y + 5));
      expect(strayInk(page, imageOf(canvas)).map((s) => s.place).sort()).toEqual(['"answer-1"', '"reach-1"']);
    }
  });

  it("keeps the ink of a place beside another one, to the pixel", () => {
    const { x, y } = named(front, "reach-1").rect;
    const canvas = drawPage(front);
    // The middle of this pixel is before the left end of the reach, and the reach touches it.
    const edge = Math.floor((x * 150) / 72);
    expect(edge + 0.5).toBeLessThan((x * 150) / 72);
    const line = Math.ceil(((y + 20) * 150) / 72);
    canvas.grey[line * canvas.width + edge] = 0;
    canvas.grey[line * canvas.width + edge + 10] = 0;
    expect(strayInk(front, imageOf(canvas)).map((s) => s.place)).toEqual(['"slot-1"', '"reach-1"']);
  });

  it("names every place of one mark that crosses the page", () => {
    const { y } = named(front, "answer-1").rect;
    const found = placesWith(front, { x: 0, y: y + 20, w: 612, h: 3 });
    expect(found).toEqual(expect.arrayContaining(['"answer-1"', '"reach-1"', '"work-1"', '"answer-2"', '"reach-2"', '"work-2"', "the spine zone", "the margin"]));
    expect(new Set(found).size).toBe(found.length);
  });

  it("names each zone of random pairs of zones, whichever holds the other", () => {
    const zones = front.regions.filter((r) => ["answer", "work"].includes(r.role));
    fc.assert(fc.property(fc.constantFrom(...zones), fc.constantFrom(...zones), (a, b) => {
      const canvas = drawPage(front);
      for (const zone of [a, b]) paintSmooth(canvas, middle(zone.rect));
      expect(new Set(strayInk(front, imageOf(canvas)).map((s) => s.place))).toEqual(new Set([a, b].map((z) => `"${z.id.slice(z.id.lastIndexOf("/") + 1)}"`)));
    }), { numRuns: 12 });
  });
});

describe("an edge of a zone in the middle of a pixel, beside print of the model", () => {
  // On the back page of blanks the reach of question 1 ends at 284.1 points, where its sign starts: at 0.875 of pixel 591.
  const page = facts[6];
  const reach = named(page, "reach-1").rect;
  const end = reach.x + reach.w;
  const sign = named(page, "question-1").ink.find((i) => i.kind === "text" && i.rect.x === end);
  // A line beside the sign, as high as it.
  const line = (x: number, w: number) => placesWith(page, { x, y: (sign?.rect.y ?? 0) + 2, w, h: 20 });

  it("is in the middle of a pixel, at the start of the sign", () => {
    expect(page.template).toBe("blanks-1x10");
    expect(((end * 150) / 72) % 1).toBeCloseTo(0.875, 3);
    expect(sign).toBeDefined();
  });

  it("hides a line less than a pixel wide in that pixel, and nothing as wide as a stroke of a digit", () => {
    // The pixel is in part print of the sign, so it is not in the zone: a line of 0.4 points in it is not found. Above and
    // below the sign the same line is found.
    expect(placesWith(page, { x: end - 0.42, y: reach.y + 1, w: 0.4, h: 4 })).toEqual(['"reach-1"']);
    expect(line(end - 0.42, 0.4)).toEqual([]);
    // A stroke of 1 point covers a whole pixel of the zone, wherever its edge is.
    for (const x of [end - 1, end - 1.2, end - 1.6]) expect(line(x, 1)).toEqual(['"reach-1"']);
  });
});

describe("a letter that prints a little outside the rectangle of its text", () => {
  // The "j" of Geist Regular starts 5 font units left of its advance box. A word problem whose line starts with "juice"
  // prints that far left of its flow: in the pixel before the flow when the flow starts at the edge of a pixel.
  const pixel = 72 / 150;
  const x = 271 * pixel;
  const story = PRINTED_ROLES.story;
  const size = TYPE_ROLES[story].size;
  const flow: Ink = { kind: "flow", rect: { x, y: 300, w: 166 * pixel, h: 60 }, role: story, tokens: [wordToken("juice"), wordToken("boxes")] };
  const page: PageModel = { ...front, regions: [...front.regions.filter((r) => r.role === "qr"), { id: `${front.id}/slot-1`, role: "slot", rect: flow.rect, item: null, part: null, ink: [flow] }] };
  const reach = roleOverhang(story);
  const end = flow.rect.x + flow.rect.w;

  it("is ink of the model, as far out as a letter of its role can print", () => {
    expect(TYPE_ROLES[story].font).toBe("Geist-Regular");
    expect(placesWith(page, { x: x - (5 / 1000) * size, y: 310, w: 1, h: 4 })).toEqual([]);
    expect(placesWith(page, { x: x - reach, y: 310, w: 1, h: 4 })).toEqual([]);
    expect(placesWith(page, { x: end - 1, y: 310, w: 1 + reach, h: 4 })).toEqual([]);
  });

  it("is found one pixel farther out, on both sides", () => {
    expect(placesWith(page, { x: x - reach - 0.5, y: 310, w: 0.4, h: 4 })).toEqual(["no rectangle of the page"]);
    expect(placesWith(page, { x: end + reach + 0.1, y: 310, w: 0.4, h: 4 })).toEqual(["no rectangle of the page"]);
  });

  const zoneRoles: (RegionRole | "capture")[] = ["answer", "work", "reach", "capture"];
  it.each(zoneRoles.flatMap((role) => [0, 0.8].map((part): [RegionRole | "capture", number] => [role, part])))("does not hide ink in a %s zone right beside the text, with its edge at %f of a pixel", (role, part) => {
    // A text ends where the zone starts, so the letters of the text may reach into the first whole pixel of the zone. The
    // check clears that pixel with the text, and gives it back to the zone: ink there is still found. (An answer area has
    // its border there, which the check clears again after.)
    const edge = (300 + part) * pixel;
    const text: Ink = { kind: "text", rect: { x: edge - 40, y: 300, w: 40, h: 20 }, role: story, text: "4 + 5", align: "right" };
    const zone = { x: edge, y: 290, w: 40, h: 40 };
    const question: Region = { id: `${front.id}/question-1`, role: "question", rect: text.rect, item: null, part: null, ink: [text] };
    const qr = front.regions.filter((r) => r.role === "qr");
    // A field of a time log is a zone of the page, with no region of its own.
    const near: PageModel = role === "capture"
      ? { ...front, regions: [...qr, question], captures: [{ id: `${front.id}/time-log`, kind: "time-log", rect: zone, fields: [{ name: "start", rect: zone, reach: zone }] }] }
      : { ...front, regions: [...qr, question, { id: `${front.id}/${role}-1`, role, rect: zone, item: null, part: null, ink: [] }] };
    expect(strayInk(near, imageOf(drawPage(near)))).toEqual([]);
    const first = Math.ceil(edge / pixel - 1e-9) * pixel;
    expect(first).toBeLessThan(edge + reach);
    expect(placesWith(near, { x: first, y: 305, w: pixel, h: 4 })).toEqual([role === "capture" ? 'the box "start" of the time-log' : `"${role}-1"`]);
  });

  it.each(zoneRoles)("finds a stroke in the first pixel of the %s zone that starts 0.2 of a pixel after the text, as without the reach of its letters", (role) => {
    // The text ends at the edge of a pixel and the zone starts 0.2 of a pixel later: the middle of that pixel is in the
    // zone, though not all of the pixel is. The letters of the text could reach into it, and it is still checked: a stroke
    // of a child there is the zone's.
    const end = 300 * pixel;
    const text: Ink = { kind: "text", rect: { x: end - 40, y: 300, w: 40, h: 20 }, role: story, text: "4 + 5", align: "right" };
    const zone = { x: end + 0.2 * pixel, y: 290, w: 40, h: 40 };
    expect(reach).toBeGreaterThan(0.2 * pixel);
    const question: Region = { id: `${front.id}/question-1`, role: "question", rect: text.rect, item: null, part: null, ink: [text] };
    const qr = front.regions.filter((r) => r.role === "qr");
    const near: PageModel = role === "capture"
      ? { ...front, regions: [...qr, question], captures: [{ id: `${front.id}/time-log`, kind: "time-log", rect: zone, fields: [{ name: "start", rect: zone, reach: zone }] }] }
      : { ...front, regions: [...qr, question, { id: `${front.id}/${role}-1`, role, rect: zone, item: null, part: null, ink: [] }] };
    expect(strayInk(near, imageOf(drawPage(near)))).toEqual([]);
    expect(placesWith(near, { x: end, y: 305, w: pixel, h: 4 })).toEqual([role === "capture" ? 'the box "start" of the time-log' : `"${role}-1"`]);
  });

  it("still lets a letter reach a pixel beside its text whose middle is in no zone that a child writes in", () => {
    // The same text with the zone starting 0.6 of a pixel later: the middle of the pixel after the text is outside it.
    const end = 300 * pixel;
    const text: Ink = { kind: "text", rect: { x: end - 40, y: 300, w: 40, h: 20 }, role: story, text: "4 + 5", align: "right" };
    const question: Region = { id: `${front.id}/question-1`, role: "question", rect: text.rect, item: null, part: null, ink: [text] };
    const near: PageModel = { ...front, regions: [...front.regions.filter((r) => r.role === "qr"), question, { id: `${front.id}/work-1`, role: "work", rect: { x: end + 0.6 * pixel, y: 290, w: 40, h: 40 }, item: null, part: null, ink: [] }] };
    expect(placesWith(near, { x: end, y: 305, w: reach, h: 4 })).toEqual([]);
  });
});

describe("ink outside one rectangle", () => {
  it("is found, and ink inside it is not", () => {
    const canvas = drawPage({ ...front, regions: [] });
    const slot = { x: 48, y: 48, w: 236, h: 140 };
    paint(canvas, slot);
    expect(inkOutside(imageOf(canvas), slot)).toBeNull();
    paintSmooth(canvas, square(284, 100), 244);
    expect(inkOutside(imageOf(canvas), slot)).toMatchObject({ y: expect.closeTo(100, 0), x: expect.closeTo(284, 0) });
  });
});

describe("the colours of a page", () => {
  const small: PageModel = { ...front, size: { w: 270, h: 270 }, regions: [] };
  const problems = (colour: readonly [number, number, number]) => checkImages([small], [toColourPng(drawPage(small), [{ x: 120, y: 130, colour }])]).join("\n");

  it.each<[string, readonly [number, number, number]]>([["red", [255, 0, 0]], ["yellow", [255, 255, 0]], ["blue that is nearly black", [0, 0, 9]], ["white with a little blue", [255, 255, 250]]])("%s is a problem", (_name, colour) => {
    expect(problems(colour)).toContain("Page 381: the image has a colour that is not a grey, at (58, 62).");
  });

  it("a colour with a light grey value is ink in a blank zone: each part of the colour counts", () => {
    const yellow = readPageImage(toColourPng(drawPage(small), [{ x: 120, y: 130, colour: [255, 255, 0] }]));
    if (typeof yellow === "string") throw new Error(yellow);
    expect(yellow.low[130 * yellow.width + 120]).toBe(0);
    expect(strayInk(small, yellow)).toHaveLength(1);
  });

  it.each([0, 2, 3, 128, 200, 250, 252, 253])("an area of the grey %i is one of the greys of the page, or a problem", (value) => {
    const canvas = drawPage(small);
    paint(canvas, { x: 200, y: 200, w: 3, h: 3 }, value);
    expect(flatGrey(imageOf(canvas), [0, 255])?.grey ?? null).toBe(value < 3 || value > 252 ? null : value);
    expect(flatGrey(imageOf(canvas), [value, 255])).toBeNull();
  });

  it("the soft edge of black ink is not an area of grey", () => {
    // A drawn page has text in the greys of its roles, which only the checks of the whole image allow, inside the text.
    for (const page of [front, facts[0]]) expect(checkImages([page], [toPng(drawPage(page))])).toEqual([]);
    const canvas = drawPage(small);
    for (let i = 0; i < 12; i++) paintSmooth(canvas, { x: 10 + 14 * i, y: 10 + 0.11 * i, w: 9, h: 0.3 + 0.13 * i });
    expect(flatGrey(imageOf(canvas), [0, 255])).toBeNull();
  });

  it("a page on grey paper, and a page with a grey fill, stop the book", () => {
    const paper = drawPage(front);
    paper.grey.forEach((v, i) => { if (v === 255) paper.grey[i] = 250; });
    expect(checkImages([front], [toPng(paper)])).toEqual(["Page 381: the image has the grey 250, which the model does not use, at (0, 0)."]);
    const fill = drawPage(front);
    const { ink } = named(front, "question-1");
    paint(fill, ink[4].rect, 60);
    expect(checkImages([front], [toPng(fill)])).toEqual(['Page 381: the image has no ink for a part of "question-1".']);
  });
});
