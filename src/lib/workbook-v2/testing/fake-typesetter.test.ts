import { describe, expect, it } from "vitest";
import { planBook } from "../build/build-book";
import carryRequest from "../fixtures/book.json";
import carrySnapshot from "../fixtures/snapshot.json";
import { checkFit } from "./drawn-checks";
import { linesOf, reportedTexts } from "./fake-typesetter";

describe("the fake typesetter", () => {
  // A note is a flow with `middle`: its lines stand in the middle of the height of the panel, as Typst draws them.
  it("puts the lines of a middle flow in the middle of its height, and the fit check passes the note", () => {
    const snapshot = structuredClone(carrySnapshot);
    for (const row of snapshot.sheets[0].front.rows) row.items = 3;
    Object.assign(snapshot.sheets[0].front, { note: { text: "Line up the ones first.", afterRow: 2 } });
    const plan = planBook({ snapshot, book: carryRequest });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const [page] = plan.pages;
    const flow = page.regions.find((r) => r.role === "note")!.ink.find((ink) => ink.kind === "flow")!;
    const lines = linesOf(flow);
    const top = Math.min(...lines.map((l) => l.start.y)) - 8, bottom = Math.max(...lines.map((l) => l.start.y));
    expect((top - flow.rect.y + (bottom - flow.rect.y - flow.rect.h)) / 2).toBeCloseTo(0, 6);
    expect(checkFit([page], reportedTexts([page]))).toEqual([]);
  });
});
