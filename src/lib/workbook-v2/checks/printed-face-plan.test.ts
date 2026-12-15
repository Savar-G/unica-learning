// UNI-357: a step between the plan and the drawing that moves a printed part of a question, or the QR code, is drawn as the
// page says by Typst, so the drawing agrees with its page and only the plan can tell. Each such change gives a finding that
// names the part and where the plan puts it, and the good pages give none.
import { describe, expect, it } from "vitest";
import { buildBook, PART_OF_BOOK, planBook, type BookPlan, type BuildInput } from "../build/build-book";
import type { Ink, PageModel, Rect, Region } from "../contract";
import carryRequest from "../fixtures/book.json";
import carrySnapshot from "../fixtures/snapshot.json";
import { qrSquares } from "../layout/qr";
import { openRenderer } from "../render/typst";
import type { Renderer, Rendering } from "../renderer";
import { fakeRenderer } from "../testing/fake-renderer";
import { exampleSheetInput } from "../testing/sample";
import { skipTypstTests, testAssets } from "../testing/typst";
import { PRINTED_ROLES, TYPE_ROLES, type TypeRoleName } from "../type-roles";
import type { BookFinding } from "./book-checks";
import { placeProblems } from "./level-check";

const carryInput = (): BuildInput => ({ snapshot: structuredClone(carrySnapshot), book: carryRequest });
const show = ({ x, y, w, h }: Rect) => `(${x}, ${y}, ${w} by ${h})`;
const places = (findings: readonly BookFinding[]) => findings.map((f) => [f.check, f.rule, f.page, f.slot]);

function plannedOf(input: BuildInput): BookPlan {
  const plan = planBook(input);
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return plan;
}

/** The first question of a page and its number. */
function firstOf(plan: BookPlan, page: PageModel) {
  const item = page.regions.find((r) => r.role === "slot")!.item!;
  return { item, number: plan.items.find((i) => i.id === item)!.number };
}
const partOf = (page: PageModel, item: string, role: Region["role"]) => page.regions.find((r) => r.item === item && r.role === role)!;
const moveInPlace = (region: Region, dx: number, dy: number) => {
  for (const rect of new Set([region.rect, ...region.ink.map((ink) => ink.rect)])) { rect.x += dx; rect.y += dy; }
};

/** The stack role (Column maths) and the smaller role of the digits of a worked example (Example maths). */
const STACK_ROLE = PRINTED_ROLES.stack;
const SMALL_ROLE: TypeRoleName = PRINTED_ROLES.exampleMaths;

interface Change {
  name: string;
  /** Changes one page of the plan in place, as a careless step after planning would, and gives the level finding it must cause. */
  apply: (plan: BookPlan, page: PageModel) => { slot: string; message: string };
}

const CHANGES: readonly Change[] = [
  {
    name: "the stack and its question number moved up 4 points",
    apply: (plan, page) => {
      const { item, number } = firstOf(plan, page);
      const label = partOf(page, item, "label");
      const planned = { ...label.rect };
      for (const role of ["label", "question"] as const) moveInPlace(partOf(page, item, role), 0, -4);
      return { slot: `slot-${number}`, message: `question ${number} has "label-${number}" at ${show(label.rect)}, and its place on the template "${page.template}" puts it at ${show(planned)}` };
    },
  },
  {
    name: `the digits of the stack set smaller (${TYPE_ROLES[STACK_ROLE].size} to ${TYPE_ROLES[SMALL_ROLE].size} points)`,
    apply: (plan, page) => {
      const { item, number } = firstOf(plan, page);
      const question = partOf(page, item, "question");
      const digits = question.ink.filter((ink): ink is Extract<Ink, { kind: "text" }> => ink.kind === "text" && /^\d$/.test(ink.text));
      for (const digit of digits) digit.role = SMALL_ROLE;
      const [first] = digits;
      return { slot: `slot-${number}`, message: `question ${number} prints "${first.text}" in the role "${SMALL_ROLE}" in "question-${number}" where its place on the template "${page.template}" prints "${first.text}" in the role "${STACK_ROLE}"` };
    },
  },
  {
    name: "the work area of the stack moved left 2 points",
    apply: (plan, page) => {
      const { item, number } = firstOf(plan, page);
      const work = partOf(page, item, "work");
      const planned = { ...work.rect };
      moveInPlace(work, -2, 0);
      return { slot: `slot-${number}`, message: `question ${number} has "work-${number}" at ${show(work.rect)}, and its place on the template "${page.template}" puts it at ${show(planned)}` };
    },
  },
  {
    name: "the QR code moved up 4 points",
    apply: (_plan, page) => {
      const qr = page.regions.find((r) => r.role === "qr")!;
      const planned = { ...qr.rect };
      moveInPlace(qr, 0, -4);
      return { slot: "qr", message: `the QR code is at ${show(qr.rect)}, and the template "${page.template}" puts it at ${show(planned)}` };
    },
  },
];

/** A typesetter that changes one page in place before it draws, and keeps what it drew. */
function changing(base: Renderer, index: number, change: (page: PageModel) => void, seen: { drawn?: Rendering }): Renderer {
  return { ...base, render: async (pages) => {
    change(pages[index]);
    seen.drawn = await base.render(pages);
    return seen.drawn;
  } };
}

/** Builds a book through the production entry point with one page changed between the plan and the drawing. */
async function changedBuild(input: BuildInput, renderer: Renderer, index: number, change: Change) {
  const plan = plannedOf(input);
  let wanted: { slot: string; message: string } | undefined;
  const seen: { drawn?: Rendering } = {};
  const result = await buildBook(input, changing(renderer, index, (page) => { wanted = change.apply(plan, page); }, seen), PART_OF_BOOK);
  if (!wanted || !seen.drawn) throw new Error("the page was not drawn");
  return { plan, page: plan.pages[index], wanted, drawn: seen.drawn, findings: result.status === "failed" ? result.findings ?? [] : [] };
}

const BOOKS: readonly (readonly [string, () => BuildInput, number])[] = [
  ["columns-2x4, front", carryInput, 0],
  ["columns-2x4, back", carryInput, 1],
  ["example-columns-2x3, front", () => exampleSheetInput("example-columns-2x3"), 0],
];

describe("each printed question face and the QR code, compared with the plan (fake typesetter)", () => {
  it.each(BOOKS)("passes the good pages of %s", async (_name, input) => {
    expect((await buildBook(input(), fakeRenderer(), PART_OF_BOOK)).status).toBe("built");
  });

  it.each(BOOKS.flatMap(([book, input, index]) => CHANGES.map((change) => [change.name, book, input, index, change] as const)))("stops %s on %s", async (_name, _book, input, index, change) => {
    const { page, wanted, findings } = await changedBuild(input(), fakeRenderer(), index, change);
    const level = findings.filter((f) => f.check === "level");
    expect(places(level)).toEqual([["level", "page-template", page.page, wanted.slot]]);
    expect(level[0].message).toBe(wanted.message);
  });

  it("stops a stack and its number moved up 2 points, which stay inside the slot, with the level check alone", async () => {
    const up = { name: "up 2", apply: (plan: BookPlan, page: PageModel) => {
      const { item, number } = firstOf(plan, page);
      for (const role of ["label", "question"] as const) moveInPlace(partOf(page, item, role), 0, -2);
      return { slot: `slot-${number}`, message: "" };
    } };
    const { page, wanted, findings } = await changedBuild(carryInput(), fakeRenderer(), 0, up);
    expect(places(findings)).toEqual([["level", "page-template", page.page, wanted.slot]]);
  });

  it("stops a QR code that prints the squares of another payload in its planned place", async () => {
    const other = { name: "payload", apply: (plan: BookPlan, page: PageModel) => {
      const qr = page.regions.find((r) => r.role === "qr")!;
      // The squares of the payload of the back page, in the box of the front.
      const squares = qrSquares(qr.rect, plan.pages[1].qr);
      if (typeof squares === "string") throw new Error(squares);
      qr.ink.splice(0, qr.ink.length, ...squares);
      return { slot: "qr", message: `the QR code does not print the squares of its payload where the template "${page.template}" puts them` };
    } };
    const { page, wanted, findings } = await changedBuild(carryInput(), fakeRenderer(), 0, other);
    const level = findings.filter((f) => f.check === "level");
    expect(places(level)).toEqual([["level", "page-template", page.page, "qr"]]);
    expect(level[0].message).toBe(wanted.message);
  });
});

describe("a balanced page (rowFit), whose rows are fitted to the drawing", () => {
  const plan = plannedOf(carryInput());
  const [front] = plan.pages;
  const template = plan.source.sheets[0].sheet.front.template;
  const onPage = plan.items.filter((i) => i.id.startsWith(`${front.id}/`));
  const { item } = firstOf(plan, front);
  const fitted = (change: (page: PageModel) => void) => {
    const page: PageModel = { ...structuredClone(front), rowFit: "balanced" };
    // The fitting moves the whole row of the first question down, and its slot round the moved parts.
    for (const region of page.regions.filter((r) => r.item === item && r.role !== "slot")) moveInPlace(region, 0, 12);
    change(page);
    return placeProblems(page, template, onPage).map((p) => p.slot);
  };

  it("passes a row moved as a whole, a number that a deeper story leaves where it was, and shortened lines of work", () => {
    expect(fitted(() => {})).toEqual([]);
    expect(fitted((page) => moveInPlace(partOf(page, item, "label"), 0, -3))).toEqual([]);
    expect(fitted((page) => { partOf(page, item, "work").rect.h -= 20; })).toEqual([]);
  });

  it("stops a number, a digit or a work area moved across, and a digit moved within its row", () => {
    const slot = `slot-${firstOf(plan, front).number}`;
    expect(fitted((page) => moveInPlace(partOf(page, item, "label"), 2, 0))).toEqual([slot]);
    expect(fitted((page) => { partOf(page, item, "question").ink[0].rect.x += 1; })).toEqual([slot]);
    expect(fitted((page) => { partOf(page, item, "question").ink[0].rect.y -= 1; })).toEqual([slot]);
    expect(fitted((page) => moveInPlace(partOf(page, item, "work"), -2, 0))).toEqual([slot]);
    expect(fitted((page) => moveInPlace(partOf(page, item, "work"), 0, -2))).toEqual([slot]);
  });
});

// With the pinned Typst: each change is printed (the digits come out at the smaller size) and still gives its finding.
describe.skipIf(skipTypstTests())("each printed question face and the QR code, compared with the plan (Typst)", () => {
  let renderer: Promise<Renderer> | undefined;
  const typst = () => (renderer ??= openRenderer(testAssets()));

  it.each(BOOKS)("passes the good pages of %s", async (_name, input) => {
    expect((await buildBook(input(), await typst(), PART_OF_BOOK)).status).toBe("built");
  }, 120_000);

  it.each(BOOKS.flatMap(([book, input, index]) => CHANGES.map((change) => [change.name, book, input, index, change] as const)))("stops %s on %s", async (name, _book, input, index, change) => {
    const { page, wanted, findings, drawn } = await changedBuild(input(), await typst(), index, change);
    const level = findings.filter((f) => f.check === "level");
    expect(places(level)).toEqual([["level", "page-template", page.page, wanted.slot]]);
    expect(level[0].message).toBe(wanted.message);
    if (name === CHANGES[1].name) {
      // Typst printed the digits of the first stack at the smaller size, as the changed page asked.
      const sizes = drawn.texts.filter((t) => t.sheet === index + 1 && /^\d$/.test(t.text)).map((t) => t.size);
      expect(sizes).toContain(TYPE_ROLES[SMALL_ROLE].size);
      expect(sizes).toContain(TYPE_ROLES[STACK_ROLE].size);
    }
  }, 120_000);
});
