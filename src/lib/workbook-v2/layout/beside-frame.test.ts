import { describe, expect, it } from "vitest";
import { planBook } from "../build/build-book";
import { PRINT_RULES, type PageModel, type Rect, type Region } from "../contract";
import type carrySnapshot from "../fixtures/snapshot.json";
import { checkPage } from "../checks/page-rules";
import { placeProblems } from "../checks/level-check";
import { validateSnapshot } from "../bank/snapshot";
import { exampleSheetInput } from "../testing/sample";
import { besideFrame, isAcross, ROWS_BOTTOM } from "./beside-frame";
import { workedExample } from "./example";
import { frame } from "./page-frame";
import { sidePlaces, TEMPLATES, type ColumnPlace } from "./templates";

// A carry page with its note after row 1 (Carry-final): the note moves row 3 below the bottom of the rows, and the row
// runs beside the QR code. Disproved if a part of a question enters the QR code with its quiet zone, stands over the QR
// code across the page below the bottom of the rows, or enters the page number, or if such a page is not refused.
const right = (r: Rect) => r.x + r.w;
const bottom = (r: Rect) => r.y + r.h;
const overlaps = (a: Rect, b: Rect) => a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a);
const NOTE = "Write the carry in its place above the tens.";

function notedCarryPage() {
  const input = exampleSheetInput();
  const front = (input.snapshot as typeof carrySnapshot).sheets[0].front as { rows: { limits: unknown }[]; note?: unknown; method?: string };
  for (const row of front.rows) row.limits = structuredClone(front.rows[1].limits);
  front.method = "Multiply the ones, then the tens, and add the carry.";
  front.note = { text: NOTE, afterRow: 1 };
  const plan = planBook(input);
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return { input, plan, page: plan.pages[0] };
}

describe("a row that a note moves beside the QR code", () => {
  const { input, plan, page } = notedCarryPage();
  const qr = page.regions.find((r) => r.role === "qr")!.rect;
  const footer = page.regions.find((r) => r.role === "footer")!.rect;
  const parts = page.regions.filter((r) => r.item !== null);
  const low = parts.filter((r) => bottom(r.rect) > ROWS_BOTTOM);

  it("prints the note after row 1, and the page passes the page rules and the level check", () => {
    const note = page.regions.find((r) => r.role === "note")!;
    const slots = page.regions.filter((r) => r.role === "slot").map((r) => r.rect.y);
    const rows = [...new Set(slots)].sort((a, b) => a - b);
    expect(rows).toHaveLength(3);
    expect(note.rect.y).toBeGreaterThan(rows[0]);
    expect(note.rect.y).toBeLessThan(rows[1]);
    expect(low.length).toBeGreaterThan(0);
    expect(checkPage(page, plan.items)).toEqual([]);
    const read = validateSnapshot(structuredClone(input.snapshot));
    if (!read.ok) throw new Error(read.problems.join("\n"));
    const sheet = [...read.snapshot.sheets.values()][0];
    const onPage = plan.items.filter((i) => i.id.startsWith(`${page.id}/`));
    const template = TEMPLATES.get(page.template)!;
    expect(placeProblems(page, template, onPage, sheet.front.note, sheet.front.method, workedExample(sheet, "front", onPage)).map((p) => p.message)).toEqual([]);
  });

  it("keeps every part of a question out of the QR code with its quiet zone, and out of the page number", () => {
    // The QR region is the code with its quiet zone of 4 modules: its modules stand inside that border (checkQr).
    for (const region of parts) {
      expect(overlaps(region.rect, qr), `${region.id} enters the QR code`).toBe(false);
      expect(overlaps(region.rect, footer), `${region.id} enters the page number`).toBe(false);
    }
    // Below the bottom of the rows, nothing stands over the QR code across the page.
    for (const region of low) expect(isAcross(region.rect, qr), `${region.id} stands over the QR code`).toBe(false);
  });

  it("cuts the work of a stack at the QR code and above the page number, and keeps the parts that it prints", () => {
    const works = low.filter((r) => r.role === "work");
    expect(works).toHaveLength(2);
    const [left, atQr] = [...works].sort((a, b) => a.rect.x - b.rect.x);
    expect(bottom(left.rect)).toBeCloseTo(footer.y, 6);
    expect(left.rect.h).toBeGreaterThanOrEqual(PRINT_RULES.stackWork.h);
    expect(right(atQr.rect)).toBeCloseTo(qr.x, 6);
    expect(atQr.rect.w).toBeGreaterThanOrEqual(PRINT_RULES.stackWork.besideQr);
    // The answer box and its reach do not move or shrink.
    const answers = low.filter((r) => r.role === "answer");
    for (const answer of answers) expect(answer.rect.w).toBeGreaterThanOrEqual(PRINT_RULES.answer.minWidth);
  });

  it("is refused by the page rules when a part goes below the bottom of the rows over the QR code, or the cut work is too narrow", () => {
    const changed = (role: Region["role"], change: (r: Rect) => Rect): PageModel => {
      const target = low.find((r) => r.role === role && right(r.rect) > qr.x - 40)!;
      return { ...page, regions: page.regions.map((r) => (r === target ? { ...r, rect: change(r.rect) } : r)) };
    };
    const wide = changed("work", (r) => ({ ...r, w: r.w + 20, h: ROWS_BOTTOM + 2 - r.y }));
    expect(checkPage(wide, plan.items).join("\n")).toMatch(/goes below the bottom of the rows at 700 points over the QR code/);
    const narrow = changed("work", (r) => ({ ...r, x: r.x + r.w - 20, w: 20 }));
    expect(checkPage(narrow, plan.items).join("\n")).toMatch(/is 20 by \d+(\.\d+)? points and needs 24 by 120/);
  });

  it("refuses a moved row whose printed parts stand over the QR code across the page or enter the page number", () => {
    const template = TEMPLATES.get(page.template)!;
    const placed = sidePlaces(template, "front", 6, { afterRow: 1 });
    expect(typeof placed.note).not.toBe("string");
    const moved = placed.places.slice(0, 6).filter((p) => bottom(p.slot) > ROWS_BOTTOM) as ColumnPlace[];
    expect(moved).toHaveLength(2);
    const shift = <T,>(value: T, dx: number, dy: number): T => {
      if (Array.isArray(value)) return value.map((v) => shift(v, dx, dy)) as T;
      if (value === null || typeof value !== "object") return value;
      const record = value as Record<string, unknown>;
      if (typeof record.x === "number" && typeof record.y === "number") return { ...record, x: (record.x as number) + dx, y: (record.y as number) + dy } as T;
      return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, shift(v, dx, dy)])) as T;
    };
    const { qr: frameQr, footer: frameFooter } = frame("front");
    const [left, rightPlace] = [...moved].sort((a, b) => a.slot.x - b.slot.x);
    // Its answer box reaches over the QR code across the page.
    const overQr = besideFrame(shift(rightPlace, frameQr.x - right(rightPlace.answer) + 10, 0), "front");
    expect(overQr).toEqual({ problem: "would stand over the QR code below the bottom of the rows" });
    // Its answer box goes down into the page number.
    const overFooter = besideFrame(shift(left, 0, frameFooter.y - bottom(left.answer) + 5), "front");
    expect(overFooter).toEqual({ problem: "would stand over the page number" });
    // The same row as planned stands beside both.
    expect("place" in besideFrame(left, "front")).toBe(true);
  });
});
