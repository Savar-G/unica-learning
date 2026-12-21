import { expect, it, vi } from "vitest";
import {
  answer,
  context,
  point,
  counts,
  createLesson,
  diagnose,
  move,
  readMove,
  resumeLesson,
  type Lesson,
} from "./lesson";
import { boardMessage, LessonRoom } from "./lesson-room";

const first = createLesson("subtract-52-28");
const check = (s: Lesson, value: number) => move(s, { kind: "answer", value });

it("resumes work in each practice round, deriving the math from the selected lesson", () => {
  for (const problem of ["add-27-39", "subtract-83-46", "subtract-52-28"] as const) {
    for (let round = 0; round < 4; round++) {
      const s = createLesson(problem, round);
      const attempt = check(s, 0);
      for (const work of [
        s,
        attempt,
        move(attempt, { kind: "quiet" }),
        check(attempt, answer(s)),
        { ...s, spoken: answer(s) },
      ]) {
        expect(resumeLesson(problem, JSON.parse(JSON.stringify(work)))).toEqual(work);
      }
      expect(resumeLesson(problem, { ...s, round: 4 })).toBeNull();
      expect(resumeLesson(problem, { ...s, spoken: 0 })).toBeNull();
      expect(resumeLesson(problem, { ...s, solved: true, focus: "unknown" })).toBeNull();
    }
  }
});

it("diagnoses different paths to wrong answers and changes approach on a repeated mistake", () => {
  expect(diagnose(first, 36)).toBe("reversed ones");
  expect(diagnose(first, 34)).toBe("forgot traded ten");
  expect(check(first, 36).focus).toBe("ones");
  expect(check(first, 34).focus).toBe("tens");
  expect(check(check(first, 36), 36).focus).toBe("example");
  expect(diagnose(createLesson("add-27-39"), 56)).toBe("missed carry");
  expect(check(first, 24).solved).toBe(true);
});
it("conserves the value of blocks through exchanges and only advances after a checked answer", () => {
  for (const [id, expected] of [
    ["subtract-52-28", [24, 26, 25, 27]],
    ["subtract-83-46", [37, 36, 25, 16]],
    ["add-27-39", [66, 74, 85, 81]],
  ] as const) {
    let s = createLesson(id);
    for (const [index, result] of expected.entries()) {
      expect(s.round).toBe(index);
      expect(s.attempts).toEqual([]);
      expect(move(s, { kind: "next" })).toBe(s);
      expect(answer(s)).toBe(result);
      const traded = move(s, { kind: "trade" });
      const n = counts(traded);
      expect(n.tens * 10 + n.ones).toBe(s.add ? result : s.left);
      expect(counts(move(traded, { kind: "undo" }))).toEqual(counts(s));
      const done = check(traded, result);
      expect(done.solved).toBe(true);
      expect(move(done, { kind: "hint" })).toBe(done);
      s = move(done, { kind: "next" });
    }
    expect(s.solved).toBe(true);
  }
});
it("preserves already crossed blocks, refuses impossible trades, and lets the learner correct them", () => {
  let s = move(first, { kind: "tile", place: "tens", index: 4 });
  s = move(s, { kind: "trade" });
  expect(s.tens).toHaveLength(1);
  expect(s.tens[0]).toBeLessThan(4);
  expect(counts(s)).toEqual({ tens: 4, ones: 12 });
  for (let i = 0; i < 8; i++) s = move(s, { kind: "tile", place: "ones", index: i });
  expect(move(s, { kind: "undo" }).traded).toBe(true);
  for (let i = 0; i < 8; i++) s = move(s, { kind: "tile", place: "ones", index: i });
  expect(move(s, { kind: "undo" }).traded).toBe(false);
  expect(readMove({ kind: "tile", place: "ones", index: -1 })).toBeNull();
  expect(boardMessage({ kind: "move", revision: 1, action: { kind: "answer", value: "24" } })).toBeNull();
  expect(readMove({ kind: "answer", value: 999 })).toBeNull();
});
function roomFixture() {
  let time = 0;
  const show = vi.fn();
  const room = new LessonRoom(first.problem, show, () => time);
  const voice = (room.voice = { think: vi.fn(), reply: vi.fn() });
  return {
    room,
    voice,
    show,
    tick: (ms: number) => {
      time += ms;
      room.tick();
    },
  };
}
it("waits while work, speech, reasoning or mute is active and prompts once per pause", () => {
  const { room, tick, voice } = roomFixture();
  tick(14000);
  room.receive({ kind: "activity" });
  tick(14000);
  room.audio(new Int16Array(480).fill(900), true);
  tick(14000);
  room.speech(true);
  tick(21000);
  room.speech(false);
  room.reasoning("r1", true);
  tick(16000);
  room.reasoning("r1", false);
  room.audio(new Int16Array(480).fill(500), false);
  tick(14000);
  room.receive({ kind: "availability", enabled: false });
  tick(30000);
  room.receive({ kind: "availability", enabled: true });
  tick(14000);
  expect(voice.reply).not.toHaveBeenCalled();
  tick(1001);
  tick(60000);
  expect(voice.reply).toHaveBeenCalledTimes(1);
  expect(room.state.focus).toBe("ones");
});
it("keeps the learner's revision authoritative and cancels pending feedback on correction", () => {
  const { room, tick, voice } = roomFixture();
  room.receive({ kind: "move", revision: 0, action: { kind: "answer", value: 36 } });
  tick(250);
  room.receive({ kind: "move", revision: 0, action: { kind: "trade" } });
  expect(room.state.traded).toBe(false);
  expect(room.tool({ action: "example", revision: 0 })).toContain("Board changed");
  room.receive({ kind: "activity" });
  tick(1000);
  expect(voice.reply).not.toHaveBeenCalled();
  expect(room.tool({ action: "check", revision: 1, answer: 24 })).toContain("correct");
  expect(room.state.solved).toBe(false);
  room.receive({ kind: "move", revision: 1, action: { kind: "answer", value: 24 } });
  tick(750);
  expect(voice.reply).toHaveBeenCalledTimes(1);
  room.receive({ kind: "move", revision: 2, action: { kind: "next" } });
  tick(750);
  tick(30000);
  expect(room.state).toMatchObject({ left: 63, right: 37, hints: 0, solved: false, focus: "none" });
});
it("respects explicit thinking time and resumes on a requested hint", () => {
  const { room, voice, tick } = roomFixture();
  room.receive({ kind: "move", revision: 0, action: { kind: "quiet" } });
  room.tool({ action: "tens", revision: 1 });
  tick(50000);
  expect(room.state.hints).toBe(0);
  expect(voice.reply).not.toHaveBeenCalled();
  room.receive({ kind: "move", revision: 1, action: { kind: "hint" } });
  tick(701);
  expect(voice.reply).toHaveBeenCalledOnce();
  expect(room.state.quiet).toBe(false);
});

it("keeps the hint on the new step after a trade, even when Maya already gave help", () => {
  const s = move(point(first, "ones"), { kind: "trade" });
  expect(move(s, { kind: "hint" }).focus).toBe("ones");
  expect(JSON.parse(context(s)).privateSteps).toMatchObject({ regroupedOnes: 12, regroupedTens: 4, remainingOnes: 4 });
  const group = move(createLesson("add-27-39"), { kind: "trade" });
  expect(move(group, { kind: "hint" }).focus).toBe("tens");
  expect(JSON.parse(context(group)).privateSteps).toMatchObject({ regroupedOnes: 6, regroupedTens: 6 });
});
it("starts requested help promptly, but yields to speech and lets a trade settle", () => {
  const { room, voice, tick } = roomFixture();
  room.receive({ kind: "move", revision: 0, action: { kind: "hint" } });
  tick(220);
  expect(voice.reply).toHaveBeenCalledOnce();
  room.receive({ kind: "move", revision: 1, action: { kind: "trade" } });
  tick(300);
  expect(voice.reply).toHaveBeenCalledOnce();
  room.speech(true);
  tick(1000);
  expect(voice.reply).toHaveBeenCalledOnce();
});

it("offers one brief opening only after five available seconds without input", () => {
  const { room, voice, tick } = roomFixture();
  room.listenFirst();
  tick(4900);
  room.receive({ kind: "availability", enabled: false });
  tick(30000);
  room.receive({ kind: "availability", enabled: true });
  tick(4999);
  expect(voice.reply).not.toHaveBeenCalled();
  tick(1);
  tick(30000);
  expect(voice.reply).toHaveBeenCalledOnce();
  expect(room.state.hints).toBe(0);
});
it.each(["speech", "early audio", "board", "typing"])("lets %s take the first turn", (kind) => {
  const { room, voice, tick } = roomFixture();
  room.listenFirst();
  tick(4900);
  if (kind === "speech") {
    room.speech(true);
    room.speech(false);
  } else if (kind === "early audio") room.audio(new Int16Array(480).fill(900), true);
  else if (kind === "typing") room.receive({ kind: "activity" });
  else room.receive({ kind: "move", revision: 0, action: { kind: "tile", place: "ones", index: 0 } });
  tick(5200);
  expect(voice.reply).not.toHaveBeenCalled();
});

it("recognizes a spoken result without treating a refusal as a request to reteach or advance", () => {
  const { room, voice, tick } = roomFixture();
  room.heard("So it's 24.");
  expect(room.state).toMatchObject({ spoken: 24, solved: false, attempts: [] });
  room.heard("No.");
  tick(30000);
  expect(voice.reply).not.toHaveBeenCalled();
  expect(room.state.round).toBe(0);
  expect(voice.think.mock.calls.at(-1)?.[0]).toContain("declined");
  room.heard("Give me another one.");
  expect(room.state).toMatchObject({ left: 63, right: 37, round: 1, solved: false, hints: 0 });
  expect(room.state.spoken).toBeUndefined();
  room.heard("next question");
  expect(room.state.round).toBe(1);
});
it("protects tentative speech, corrections, board edits and intermediate steps", () => {
  const { room } = roomFixture();
  for (const text of ["is it 24?", "not 24", "12", "24 or 36", "24 ones", "next one"]) room.heard(text);
  expect(room.state.spoken).toBeUndefined();
  room.heard("Twenty-four!");
  expect(room.state.spoken).toBe(24);
  room.heard("Actually, 34.");
  expect(room.state.spoken).toBeUndefined();
  room.heard("24");
  room.receive({ kind: "move", revision: room.state.revision, action: { kind: "answer", value: 36 } });
  expect(room.state.spoken).toBeUndefined();
  expect(room.state.solved).toBe(false);
});
it("distinguishes a correct ones step from a whole answer and gives a place-value cue for carrying", () => {
  const { room, voice } = roomFixture();
  room.heard("4");
  expect(voice.think.mock.calls.at(-1)?.[0]).toContain("intermediate");
  room.heard("Isn't it 4 cause and then you just carry the one");
  expect(room.state.focus).toBe("trade");
  expect(room.state.attempts).toEqual([]);
  room.heard("I don't know");
  expect(voice.think.mock.calls.at(-1)?.[0]).toContain("demonstrate");
});

it("responds to confusion before transcription finishes, then waits on one concrete observation", () => {
  const { room, voice, tick } = roomFixture();
  room.receive({ kind: "move", revision: 0, action: { kind: "trade" } });
  room.speech(true);
  room.preview("Wait, I'm confused");
  room.preview("Wait, I'm confused. You just lost me.");
  expect(voice.think.mock.calls.filter(([v]) => v.includes("Slow down"))).toHaveLength(1);
  expect(room.state.hints).toBe(0);
  room.heard("Wait, I don't know, I'm confused. You just lost me.");
  room.speech(false);
  expect(room.state).toMatchObject({ traded: true, focus: "ones", hints: 1, ones: [], attempts: [] });
  expect(JSON.parse(context(room.state)).visibleCue).toBe("How many ones do you see now?");
  tick(32000);
  expect(voice.reply).not.toHaveBeenCalled();
  room.heard("Oh, the answer is twenty-four");
  expect(room.state).toMatchObject({ spoken: 24, solved: false, attempts: [] });
  room.heard("Yes, let's do another one!");
  expect(room.state).toMatchObject({ left: 63, right: 37, hints: 0, focus: "none" });
});
it.each([
  "Oh, the answer is twenty-four.",
  "Um... well, I got 24!",
  "So, it’s twenty‑four.",
  "Oh! It's 24.",
  "Uh, 24.",
])("accepts a clear natural answer %s", (phrase) => {
  const { room } = roomFixture();
  room.heard(phrase);
  expect(room.state.spoken).toBe(24);
  expect(room.state.solved).toBe(false);
});
it.each([
  "oh, not 24",
  "oh, I got -24",
  "I got 24 or 42",
  "Is it twenty-four?",
  "oh, 24 ones",
  "24, no, wait",
  "uh, I think maybe 24",
  "Oh, twenty four minus eight",
])("doesn't confirm ambiguous speech %s", (phrase) => {
  const { room } = roomFixture();
  room.heard(phrase);
  expect(room.state.spoken).toBeUndefined();
});

it("treats a visible count as an observation and keeps the learner in control", () => {
  const { room, voice } = roomFixture();
  room.receive({ kind: "move", revision: 0, action: { kind: "trade" } });
  room.heard("I'm confused.");
  room.heard("I see twelve ones.");
  expect(room.state).toMatchObject({ slow: false, focus: "remove", solved: false, attempts: [] });
  expect(voice.think.mock.calls.at(-1)?.[0]).toContain("visible count matches");
  room.heard("You lost me.");
  room.heard("I see 24 ones.");
  expect(room.state.spoken).toBeUndefined();
  expect(room.state.slow).toBe(true);
  expect(voice.think.mock.calls.at(-1)?.[0]).toContain("recount");
});
it("adapts when the first observation is still confusing", () => {
  const { room, voice } = roomFixture();
  room.heard("I’m confused");
  room.speech(true);
  room.preview("I'm still confused");
  room.heard("I'm still confused");
  expect(voice.think.mock.calls.join(" ")).toContain("different way");
  expect(room.state.hints).toBe(2);
});

it.each(["Hey Maya", "Hi!", "Hello", "Good. What are we doing here?", "How's it going?"])(
  "opens the actual problem if Maya only exchanges pleasantries after %s",
  (phrase) => {
    const { room, voice, tick } = roomFixture();
    room.listenFirst();
    room.speech(true);
    room.heard(phrase);
    room.speech(false);
    room.said("Hi.");
    tick(2200);
    expect(voice.reply).toHaveBeenCalledWith(expect.stringContaining("52 − 28"));
    tick(18000);
    expect(voice.reply).toHaveBeenCalledOnce();
    expect(room.state.hints).toBe(0);
  },
);
it.each(["question", "speech", "work", "hide", "math", "partial"])(
  "cancels an unnecessary opening after %s",
  (kind) => {
    const { room, voice, tick } = roomFixture();
    room.listenFirst();
    room.speech(true);
    if (kind === "question") room.said("How would you start with fifty-two minus twenty-eight?");
    room.heard(kind === "math" ? "Hi, I think I have twelve ones." : "Hi Maya");
    room.speech(false);
    if (kind === "speech") room.audio(new Int16Array(480).fill(900), true);
    if (kind === "work") room.receive({ kind: "activity" });
    if (kind === "hide") room.receive({ kind: "availability", enabled: false });
    if (kind === "partial") {
      room.said("What could you ");
      room.said("try first?");
    }
    tick(3200);
    expect(voice.reply).not.toHaveBeenCalled();
  },
);
it("doesn't praise a trade that was refused", () => {
  const { room, voice, tick } = roomFixture();
  for (let index = 0; index < 5; index++)
    room.receive({ kind: "move", revision: index, action: { kind: "tile", place: "tens", index } });
  room.receive({ kind: "move", revision: 5, action: { kind: "trade" } });
  tick(1000);
  expect(room.state.traded).toBe(false);
  expect(voice.reply).toHaveBeenCalledWith(expect.stringContaining("Restore a ten"));
});

it.each(["reset", "tile", "trade", "answer"] as const)(
  "drops late transcripts after a %s in the same round",
  (kind) => {
    const { room, voice } = roomFixture();
    room.heard("24");
    room.speech(true);
    room.receive({
      kind: "move",
      revision: 1,
      action: kind === "tile" ? { kind, place: "ones", index: 0 } : kind === "answer" ? { kind, value: 36 } : { kind },
    });
    const edited = room.state;
    expect(edited.spoken).toBeUndefined();
    voice.think.mockClear();
    room.preview("I'm stuck");
    room.heard("Twenty-four");
    room.speech(false);
    expect(room.state).toBe(edited);
    expect(voice.think).not.toHaveBeenCalled();
    room.speech(true);
    room.heard("Twenty-four");
    expect(room.state.spoken).toBe(24);
  },
);

it("keeps confusion across an overlapping trade, builds on a count, and distinguishes taking from keeping", () => {
  const { room, voice, tick } = roomFixture();
  room.speech(true);
  room.preview(". Oh wa-");
  room.receive({ kind: "move", revision: 0, action: { kind: "trade" } });
  room.preview(". Oh wa- you lost me");
  room.heard(". Oh wa- you lost me");
  room.speech(false);
  expect(room.state.slow).toBe(true);
  tick(1500);
  expect(voice.reply).not.toHaveBeenCalled();
  room.heard("Minus them, I don't know");
  expect(JSON.parse(context(room.state)).visibleCue).toContain("28");
  room.speech(true);
  room.preview("I still see twelve. It's the same as before. What do you mean");
  expect(voice.think.mock.calls.at(-1)?.[0]).toContain("12");
  room.heard("I still see twelve. It's the same as before. What do you mean");
  room.speech(false);
  expect(JSON.parse(context(room.state)).visibleCue).toContain("28");
  room.speech(true);
  room.preview("We could take away four");
  expect(voice.think.mock.calls.at(-1)?.[0]).toContain("4");
  room.heard("We could take away four");
  room.speech(false);
  expect(JSON.parse(context(room.state)).visibleCue).toContain("12 − 8");
  expect(room.state).toMatchObject({ ones: [], attempts: [], solved: false });
  expect(room.state.spoken).toBeUndefined();
  room.heard("Four are left");
  expect(room.state.focus).toBe("tens");
});
it("uses the current subtrahend and does not treat a contradiction as a verified count", () => {
  const s = createLesson("subtract-83-46");
  const room = new LessonRoom(s.problem, () => {});
  room.receive({ kind: "move", revision: 0, action: { kind: "trade" } });
  room.heard("I'm stuck");
  room.heard("I see thirteen, no, maybe fourteen");
  expect(room.state.slow).toBe(true);
  room.heard("We can take away seven");
  expect(JSON.parse(context(room.state)).visibleCue).toContain("13 − 6");
  expect(room.state.spoken).toBeUndefined();
});

it("uses the crossed-out amounts and prompts a recount instead of repeating a completed move", () => {
  let work = move(first, { kind: "trade" });
  for (const place of ["ones", "tens"] as const) {
    for (let index = 0; index < (place === "tens" ? 2 : 8); index++) work = move(work, { kind: "tile", place, index });
  }
  const cue = (s: Lesson) => JSON.parse(context(s)).visibleCue;
  expect(cue(work)).toContain("2 tens");
  expect(cue(work)).toContain("8 ones");
  expect(cue(work)).not.toContain("24");
  expect(cue(check(work, 23))).toContain("remain");
  expect(cue(check(work, 23))).not.toContain("Cross out");
  expect(cue(move(work, { kind: "quiet" }))).toBe("");
});

it("keeps a validated undo refusal across the voice handoff", () => {
  let s = move(first, { kind: "trade" });
  for (let i = 0; i < 3; i++) s = move(s, { kind: "tile", place: "ones", index: i });
  const refused = move(s, { kind: "undo" });
  expect(resumeLesson(first.problem, refused)?.message).toMatch(/Restore enough/);
  expect(resumeLesson(first.problem, { ...s, ones: [], message: refused.message })?.message).toBe("");
});
it("bounds the handshake after repeated attempts without losing the attempt total", () => {
  let s = first;
  for (let i = 0; i < 400; i++) s = check(s, 35);
  expect(
    JSON.stringify({ lesson: true, trial: "sol", problem: s.problem, progress: s, creditsChecked: true }).length,
  ).toBeLessThan(1024);
  expect(resumeLesson(s.problem, s)?.attemptCount).toBe(400);
});

it("asks for the ones remaining after grouping instead of asking for a second ten", () => {
  for (let i = 0; i < 4; i++) {
    const bundled = move(createLesson("add-27-39", i), { kind: "trade" });
    const wrong = check(bundled, i === 0 ? 54 : 0);
    expect(wrong.focus).toBe("ones");
    expect(JSON.parse(context(wrong)).visibleCue).toMatch(/left|remain/);
  }
});
