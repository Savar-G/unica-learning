import { describe, expect, it } from "vitest";
import { planBook } from "../build/build-book";
import { checkPage } from "../checks/page-rules";
import type { FaceToken, PageModel, Rect } from "../contract";
import { shortFactsInput } from "../testing/sample";
import { PRINTED_ROLES as ROLE, TYPE_ROLES } from "../type-roles";
import type { TokenCell } from "./template-types";
import { runCells } from "./text-run";

// A practice fact prints in one line (Practice-final): one space on each side of its sign and before "=", from the first
// text cell of its place. Disproved if a fact with other spaces, or a whole line moved from its place, is not refused.
const PITCH = 0.6 * TYPE_ROLES[ROLE.tokens].size + TYPE_ROLES[ROLE.tokens].tracking;
const cell = (x: number, w: number): TokenCell => ({ text: { x, y: 100, w, h: 12 }, area: null });
const fact = (...texts: string[]): FaceToken[] => [...texts.map((text) => ({ text })), { blank: "a" }];
const AREA: TokenCell = { text: null, area: { answer: { x: 300, y: 94, w: 60, h: 24 }, reach: { x: 292, y: 90, w: 76, h: 32 } } as unknown as TokenCell["area"] };

describe("the cells of a practice fact in one line", () => {
  it("puts one whole space after each text, from the first text cell", () => {
    const placed = runCells([cell(200, 20), cell(220, 12), cell(232, 20), cell(252, 60), AREA], fact("7", "×", "15", "="));
    if (!("cells" in placed)) throw new Error(placed.problem);
    const xs = placed.cells.slice(0, 4).map((c) => c.text!.x);
    expect(xs[0]).toBe(200);
    expect(xs[1] - xs[0]).toBeCloseTo(PITCH + PITCH, 6);
    expect(xs[2] - xs[1]).toBeCloseTo(PITCH + PITCH, 6);
    expect(xs[3] - xs[2]).toBeCloseTo(2 * PITCH + PITCH, 6);
    expect(placed.cells[4]).toBe(AREA);
  });

  it("gives a line too long for whole spaces narrower spaces of one width, and refuses one under half a space", () => {
    const tight = runCells([cell(200, 20), cell(220, 20), cell(240, 20), cell(260, 20), AREA], fact("48", "÷", "16", "="));
    if (!("cells" in tight)) throw new Error(tight.problem);
    const xs = tight.cells.slice(0, 4).map((c) => c.text!.x);
    const spaces = [xs[1] - xs[0] - 2 * PITCH, xs[2] - xs[1] - PITCH, xs[3] - xs[2] - 2 * PITCH];
    expect(spaces[0]).toBeLessThan(PITCH);
    expect(spaces[0]).toBeGreaterThanOrEqual(PITCH / 2);
    for (const space of spaces) expect(space).toBeCloseTo(spaces[0], 6);
    const refused = runCells([cell(200, 8), cell(208, 8), cell(216, 8), cell(224, 8), AREA], fact("48", "÷", "16", "="));
    expect(refused).toEqual({ problem: expect.stringMatching(/^has the line "48 ÷ 16 =", which is [\d.]+ points wide with half spaces, and its place is 32$/) });
  });
});

describe("a page of practice facts", () => {
  const plan = planBook(shortFactsInput("facts-2x8", 4));
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  const [page] = plan.pages;
  const question = page.regions.find((r) => r.role === "question" && r.ink.filter((i) => i.kind === "text").length > 2)!;
  const moved = (move: (rect: Rect, i: number) => Rect): PageModel => ({
    ...page,
    regions: page.regions.map((r) => (r === question ? { ...r, ink: r.ink.map((ink, i) => (ink.kind === "text" ? { ...ink, rect: move(ink.rect, i) } : ink)) } : r)),
  });

  it("passes the page rules as planned, each fact from the left end of its question", () => {
    expect(checkPage(page, plan.items)).toEqual([]);
    expect(question.ink.find((i) => i.kind === "text")!.rect.x).toBeCloseTo(question.rect.x, 6);
  });

  it.each<[string, (rect: Rect, i: number) => Rect]>([
    ["a whole line moved 6 points to the right", (r) => ({ ...r, x: r.x + 6 })],
    ["a line with a narrower space after its first text", (r, i) => (i === 0 ? r : { ...r, x: r.x - 1 })],
  ])("refuses %s", (_name, move) => {
    expect(checkPage(moved(move), plan.items).join("\n")).toMatch(/must print "[^"]+" at/);
  });
});
