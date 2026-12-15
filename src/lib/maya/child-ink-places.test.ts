import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { applyBatch, boardPaths, createScene, type Batch } from "@/lib/board";
import type { BoardEvent, BoardSnapshot } from "@/lib/board-protocol";
import type { TurnBrief } from "@/lib/maya-model";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { createTextSession } from "@/lib/maya-text";
import type { Stroke } from "@/lib/whiteboard";
import { childInkNote, childInkPlaces, EMPTY_PLACE, MAX_PLACES, placeOf } from "./child-ink-places";
import { createSession, step } from "./session";
import { tutorBrief } from "./tutor-prompt";

// Where the child drew on a voice call's board (UNI-392, UNI-9): the places of their strokes among Maya's objects, never
// what the strokes are, and the brief's one line about them, told once, on Maya's next turn only.

const COLUMNS: Batch = {
  transactionId: "b1",
  commands: [{ op: "columns", id: "sum", operation: "add", operands: [{ id: "top", value: "27" }, { id: "bottom", value: "39" }], place: { region: "main" } }],
};
const WIDTH = 500;
const ink = (stroke: Stroke): BoardEvent => ({ kind: "ink", page: 1, stroke, boardWidth: WIDTH });
const dot = (x: number, y: number): Stroke => ({ erase: false, w: 4, pts: [[x, y], [x + 0.002, y + 0.002]] });

/** A point on the drawing of a target of the columns ("tens" or "ones" column), in board widths. */
function onColumn(column: string): [number, number] {
  const r = applyBatch(createScene(), COLUMNS);
  if (!r.ok) throw new Error("refused");
  const path = boardPaths(r.scene).find((p) => p.target && "column" in p.target && p.target.column === column)!;
  return path.pts[0];
}
const snapshot = (...events: BoardEvent[]): BoardSnapshot => ({ events: [{ kind: "batch", batchId: "b1", commands: [...COLUMNS.commands] }, ...events] });

describe("childInkPlaces", () => {
  it("names the part of Maya's work a stroke is near, never the stroke", () => {
    const [x, y] = onColumn("tens");
    const read = childInkPlaces(snapshot(ink(dot(x, y))), 0);
    expect(read?.count).toBe(1);
    expect(read?.places).toHaveLength(1);
    expect(read?.places[0]).toMatch(/"sum"/);
    expect(read?.places[0]).not.toMatch(/\d/);
  });

  it("a stroke far from Maya's work is in an empty part of the board", () => {
    expect(childInkPlaces(snapshot(ink(dot(0.9, 1.8))), 0)).toEqual({ count: 1, places: [EMPTY_PLACE] });
  });

  it("only ink after `seen`; erasers and strokes drawn again are not new drawing", () => {
    const a = dot(0.9, 1.8);
    const log = snapshot(ink(a), ink({ erase: true, w: 4 * WIDTH, pts: [[0.5, -1], [0.5, 8]] }), ink(a));
    expect(childInkPlaces(log, 3)).toBeNull();
    expect(childInkPlaces(log, 1)).toEqual({ count: 3, places: [] });
    expect(childInkPlaces(snapshot(), 0)).toBeNull();
  });

  it("each place once, at most MAX_PLACES", () => {
    const strokes = [dot(0.9, 1.8), dot(0.9, 1.7), ...["ones", "tens"].map((c) => dot(...onColumn(c)))];
    const read = childInkPlaces(snapshot(...strokes.map(ink)), 0)!;
    expect(read.places.length).toBeLessThanOrEqual(MAX_PLACES);
    expect(new Set(read.places).size).toBe(read.places.length);
  });

  it("a number line's point is never its value", () => {
    expect(placeOf({ objectId: "line", part: "value", value: "3/4" }, "line")).toBe('a point on "line"');
    expect(placeOf({ objectId: "f", part: "numerator" }, "f")).toBe('the numerator of "f"');
    expect(placeOf({ objectId: "sum", part: "column", column: "ten_thousands" }, "sum")).toBe('the ten thousands column of "sum"');
  });

  it("the brief's line", () => {
    expect(childInkNote(undefined)).toBeNull();
    expect(childInkNote([])).toBeNull();
    expect(childInkNote([EMPTY_PLACE])).toBe("The child drew on the board near: an empty part of the board. You cannot read their drawing; ask them to say it.");
  });
});

describe("the session", () => {
  const PKG = SAMPLE_PACKAGES["add-27-39"];

  it("the child's next turn briefs the places; Maya's reply clears only those; ink read while she thinks waits", () => {
    let s = createSession({ callId: "ink", package: PKG, conversational: true, tutor: true });
    s = step(s, { type: "start", at: 0 }).session;
    s = step(s, { type: "child_ink", at: 1, count: 2, places: [EMPTY_PLACE] }).session;
    expect(s.inkSeen).toBe(2);
    // Read, but not in a brief until the child's turn.
    expect(tutorBrief(s).notes.join(" ")).not.toContain("drew on the board");
    // The same board read again changes nothing.
    expect(step(s, { type: "child_ink", at: 2, count: 2, places: ['"sum"'] }).session.inkPlaces).toEqual([EMPTY_PLACE]);
    s = step(s, { type: "child_turn", at: 3, text: "Look at this." }).session;
    expect(tutorBrief(s).notes).toContain(childInkNote([EMPTY_PLACE]));
    // Ink read while Maya thinks: not in this turn's brief, kept for the next.
    s = step(s, { type: "child_ink", at: 4, count: 3, places: ['the ones column of "sum"'] }).session;
    expect(s.inkBriefed).toEqual([EMPTY_PLACE]);
    expect(s.inkPlaces).toEqual(['the ones column of "sum"']);
  });

  it("through the text session: the next brief has the line, the one after does not", async () => {
    const briefs: TurnBrief[] = [];
    let now = Date.UTC(2026, 11, 8);
    const model = conversationalFake({ answer: (brief) => { briefs.push(structuredClone(brief)); return reply("What is 7 plus 9?", "guide"); } });
    const session = createTextSession({ callId: "ink-1", package: PKG, model, clock: () => (now += 500), random: 3, reviewer: fakeTalkReviewer(), mathReviewer: fakeMathReviewer(), tutor: true });
    await session.start();
    await session.child("Hi Maya.");
    session.childInk(snapshot(ink(dot(0.9, 1.8))));
    session.childInk(snapshot(ink(dot(0.9, 1.8))));
    await session.child("Look at this.");
    await session.child("Is it 16?");
    const lines = briefs.map((b) => b.notes.filter((n) => n.includes("drew on the board")));
    expect(lines.at(-3)).toEqual([]);
    expect(lines.at(-2)).toEqual([childInkNote([EMPTY_PLACE])]);
    expect(lines.at(-1)).toEqual([]);
  });
});
