import { expect, it } from "vitest";
import { boardMessage, LessonRoom } from "./lesson-room";
import { context, type Move } from "./lesson";

function session() {
  let time = 0;
  const notes: string[] = [],
    requests: string[] = [];
  const room = new LessonRoom(
    "subtract-52-28",
    () => {},
    () => time,
  );
  room.voice = { think: (text) => notes.push(text), reply: (text) => requests.push(text) };
  function act(action: Move) {
    room.receive({ kind: "move", action, revision: room.state.revision });
    time += 900;
    room.tick();
  }
  return {
    room,
    act,
    notes,
    requests,
    wait() {
      time += 30000;
      room.tick();
    },
  };
}
it("treats a result alone as a hypothesis about reasoning", () => {
  const { room, act } = session();
  act({ kind: "answer", value: 34 });
  expect(JSON.parse(context(room.state))).toMatchObject({ attempts: [34], possibleError: "forgot traded ten" });
});
it("keeps the learner's problem in view after the same mistake, leaving example choice open", () => {
  const { room, act } = session();
  act({ kind: "answer", value: 36 });
  act({ kind: "answer", value: 36 });
  expect(room.state.focus).not.toBe("example");
  act({ kind: "example" });
  expect(room.state.focus).toBe("example");
});
it("allows explanation instead of mandatory questioning after a failed attempt", () => {
  const { act, requests } = session();
  act({ kind: "answer", value: 34 });
  expect(requests).toHaveLength(1);
  expect(requests[0]).not.toMatch(/never reveal|with one small question/i);
});
it("does not equate silence with a request for a hint", () => {
  const { room, requests, wait } = session();
  wait();
  wait();
  expect(requests).toHaveLength(1);
  expect(room.state.hints).toBe(0);
});
it("protects a keyboard view choice against a late visual", () => {
  const { room } = session();
  const pending = room.beginVisual();
  room.receive({ kind: "display", revision: 0, mode: "jumps" });
  expect(pending.aborted).toBe(true);
});
it("does not award credit to a guess or to a correct number embedded in faulty reasoning", () => {
  const { room } = session();
  for (const text of ["Maybe twenty-four?", "I got 24 because eight minus two is four."]) {
    room.heard(text);
    expect(room.state.spoken).toBeUndefined();
    expect(room.state.solved).toBe(false);
  }
});
it("respects a refusal after a correct result", () => {
  const { room, requests, wait } = session();
  room.heard("24");
  room.heard("No thanks");
  wait();
  expect(room.state.round).toBe(0);
  expect(requests).toEqual([]);
});
it("keeps the next problem independent until the learner asks", () => {
  const { room, act, wait } = session();
  act({ kind: "answer", value: 24 });
  act({ kind: "next" });
  wait();
  expect(room.state).toMatchObject({ left: 63, right: 37, hints: 0, focus: "none" });
});

it("lets the current visual through but cancels queued work on a learner view change or new speech", async () => {
  const { room } = session();
  const seen: string[] = [];
  room.chooseVisual = (text) => seen.push(text);
  room.heard("I am stuck");
  await Promise.resolve();
  room.heard("Try a line");
  room.receive({ kind: "display", revision: room.state.revision, mode: "objects" });
  await Promise.resolve();
  room.heard("Show me");
  room.speech(true);
  await Promise.resolve();
  expect(seen).toEqual(["I am stuck"]);
});
it("blocks speech and pictures for the entire pen or drag hold, then grants fresh thinking time", () => {
  const { room, requests, wait } = session();
  const pictures: string[] = [];
  room.onVisual = (v) => pictures.push(v);
  expect(boardMessage({ kind: "gesture", active: "true" })).toBeNull();
  room.receive({ kind: "gesture", active: true });
  wait();
  wait();
  room.draw("dots");
  expect(pictures).toEqual([]);
  room.receive({ kind: "gesture", active: false });
  room.tick();
  expect(requests).toHaveLength(0);
  wait();
  expect(requests).toHaveLength(1);
});
it("interprets four in the context of the last step", () => {
  const { room, act, notes } = session();
  act({ kind: "trade" });
  room.heard("I see twelve ones");
  room.heard("four");
  expect(room.state.focus).toBe("remaining");
  expect(notes.at(-1)).toContain("what stays");
  room.heard("four");
  expect(room.state.focus).toBe("tens");
  expect(room.state.spoken).toBeUndefined();
});
it("withdraws confirmation on a later uncertain correction", () => {
  const { room } = session();
  room.heard("24");
  room.heard("Wait, maybe I meant 34");
  room.heard("Next problem");
  expect(room.state.round).toBe(0);
  expect(room.state.spoken).toBeUndefined();
});
it("preserves recent attempts without retaining past dialogue on transfer", () => {
  const { room, act } = session();
  for (let i = 0; i < 12; i++) {
    room.heard("a".repeat(600) + i);
    room.said("x".repeat(600));
  }
  room.heard("I used a shortcut");
  const snapshot = room.history.evidence("I used a shortcut");
  expect(snapshot.recent).toHaveLength(5);
  expect(snapshot.recent.every((t) => t.words.length <= 480)).toBe(true);
  act({ kind: "hint" });
  act({ kind: "answer", value: 24 });
  act({ kind: "next" });
  expect(room.history.evidence("")).toMatchObject({
    previousProblem: { question: "52 − 28", result: "checked", boardHints: 1 },
    recent: [],
    tentativeReadings: [],
  });
});

it("leaves an independent trade alone until help is requested", () => {
  const { room, act, requests } = session();
  act({ kind: "answer", value: 24 });
  act({ kind: "next" });
  requests.length = 0;
  const gestures: string[] = [];
  room.onVisual = (g) => gestures.push(g);
  act({ kind: "trade" });
  room.said("Look at the ones.");
  expect(gestures).toEqual([]);
  expect(requests).toEqual([]);
  act({ kind: "hint" });
  expect(requests).toHaveLength(1);
});

it("keeps a matching in-flight interpretation and invalidates it when the learner corrects a partial", () => {
  const { room } = session();
  room.speech(true);
  room.preview("I took away");
  const early = room.adviceSignal;
  room.preview("I took away thirty");
  expect(early.aborted).toBe(true);
  const same = room.adviceSignal;
  room.said("A response in progress");
  room.heard("I took away thirty");
  room.speech(false);
  expect(same.aborted).toBe(false);
  expect(room.history.evidence("What next?").recent).toContainEqual({
    who: "overlapping Maya speech",
    words: "A response in progress",
  });
  room.speech(true);
  expect(same.aborted).toBe(true);
});

it("does not let an early suggestion invalidate the learner's final correction", () => {
  const { room } = session();
  room.speech(true);
  room.preview("I took away");
  room.tool({ action: "trade", revision: 0 });
  room.heard("Twenty-four");
  expect(room.state.spoken).toBe(24);
  expect(room.state.hints).toBe(0);
});
