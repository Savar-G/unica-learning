import { mathSketch } from "./sketch";
import { expect, it } from "vitest";
import { createLesson, move } from "./lesson";
import { toolsFor, surface, spokenVisual, bridge, readObservation } from "./visuals";

it("keeps the comparison modes distinct and chooses a new representation on repeated difficulty", () => {
  const s = createLesson("subtract-52-28");
  expect(toolsFor("objects", s)).not.toContain("jumps");
  expect(toolsFor("pen", s)).not.toContain("objects");
  expect(surface("adaptive", s, "none")).toBe("pen");
  const stuck = move(s, { kind: "hint" });
  expect(surface("adaptive", stuck, "none")).toBe("objects");
  expect(surface("adaptive", stuck, "jumps")).toBe("jumps");
  expect(surface("objects", s, "jumps")).toBe("objects");
  expect(surface("pen", s, "objects")).toBe("pen");
  expect(toolsFor("adaptive", { ...s, quiet: true })).toEqual([]);
  expect(toolsFor("adaptive", { ...s, solved: true })).toEqual([]);
});
it("points at what Maya mentions as her speech arrives", () => {
  expect(spokenVisual("Which digit is in the ones place")).toBe("ones");
  expect(spokenVisual("Use a number line")).toBe("jumps");
  expect(spokenVisual("Try the counters")).toBe("objects");
  expect(spokenVisual("How do you know?")).toBeUndefined();
});
it("bridges ten with valid jumps on every practice question", () => {
  for (const id of ["subtract-52-28", "subtract-83-46", "add-27-39"] as const)
    for (let i = 0; i < 4; i++) {
      const s = createLesson(id, i);
      const { start, first, second, finish } = bridge(s);
      expect(start + first).toBe(10);
      expect(first + second).toBe((s.right % 10) * (s.add ? 1 : -1));
      expect(finish).toBe(10 + second);
    }
});
it("shares bounded drawing observations without accepting raw ink, text or answers as commands", () => {
  expect(readObservation({ kind: "ink", count: 4, zone: "left", text: "guess" })).toEqual({
    kind: "ink",
    count: 4,
    zone: "left",
  });
  expect(readObservation({ kind: "ink", count: 2, zone: "pretend" })).toBeNull();
  expect(readObservation({ kind: "jump", value: -3 })).toBeNull();
});

import { LessonRoom } from "./lesson-room";

it("follows partial Maya speech with one illustration, then gives control to the learner", () => {
  const room = new LessonRoom("subtract-52-28", () => {});
  const gestures: string[] = [];
  room.onVisual = (a) => gestures.push(a);
  room.said("Let's draw a number ");
  room.said("line to see those ");
  room.said("ones.");
  expect(gestures).toEqual(["jumps", "ones"]);
  room.receive({ kind: "move", revision: 0, action: { kind: "quiet" } });
  room.said("Try dots.");
  expect(gestures).toEqual(["jumps", "ones"]);
  room.receive({ kind: "move", revision: 1, action: { kind: "quiet" } });
  room.style = "objects";
  room.said("Try a number line.");
  expect(gestures).toEqual(["jumps", "ones"]);
});
it("never treats marks or an intermediate jump as an answer", () => {
  const notes: string[] = [];
  const room = new LessonRoom("subtract-52-28", () => {});
  room.voice = { think: (text) => notes.push(text), reply: () => {} };
  room.receive({ kind: "observe", revision: 0, event: { kind: "ink", count: 3, zone: "left" } });
  room.receive({ kind: "observe", revision: 0, event: { kind: "jump", value: 4 } });
  expect(notes[0]).toContain("cannot read");
  expect(notes[1]).toContain("Correct landing is 4");
  expect(room.state.attemptCount).toBe(0);
  expect(room.state.solved).toBe(false);
});

it("brings up the requested visual and points to the digit even in a single transcript packet", () => {
  for (const chunks of [
    ["Look at the blocks. Where are the ones?"],
    ["Look at the blo", "cks. Where are the o", "nes?"],
  ]) {
    const room = new LessonRoom("subtract-52-28", () => {});
    const drawings: string[] = [];
    room.onVisual = (gesture) => drawings.push(gesture);
    for (const chunk of chunks) room.said(chunk);
    expect(drawings).toEqual(["objects", "ones"]);
  }
});

it("labels projected exchanges before using their regrouped quantities", () => {
  const s = createLesson("subtract-52-28");
  expect(mathSketch(s, "equation")).toContain("Ones after trading");
  expect(mathSketch(s, "equation")).toBe(mathSketch(move(s, { kind: "trade" }), "equation"));
  expect(mathSketch({ ...s, focus: "tens" }, "equation")).toContain("Tens after trading");
  const add = createLesson("add-27-39");
  expect(mathSketch({ ...add, focus: "tens" }, "equation")).toContain("Tens after bundling");
});
