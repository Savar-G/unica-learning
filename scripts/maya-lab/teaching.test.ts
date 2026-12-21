import { expect, it, vi } from "vitest";
import { boardMessage, LessonRoom } from "./lesson-room";
import { context, createLesson, type Move } from "./lesson";
import { brief } from "./teaching";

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

const natural = (reply: string, offer = "Nice. Want to try 63 − 37 on your own?") => {
  const s = session();
  s.room.heard("Twenty-four");
  s.room.said(offer);
  s.room.heard(reply);
  s.wait();
  return s;
};
it.each(["Yes", "Yeah!", "Sure.", "Yes please", "Okay", "Yeah, let's do it", "I'm ready", "Next problem"])(
  "moves on once when the learner accepts Maya's offer with %s",
  (reply) => {
    expect(natural(reply).room.state).toMatchObject({
      round: 1,
      left: 63,
      hints: 0,
    });
  },
);
it.each(["No", "No thank you", "Nah", "I'm done", "Not right now", "No, I'm good", "Actually, no, I'm good, thanks", "No. I'm done.", "Maybe later"])(
  "leaves a finished answer alone after %s",
  (reply) => {
    const { room, requests } = natural(reply);
    expect(room.state).toMatchObject({ round: 0, spoken: 24 });
    expect(requests).toEqual([]);
  },
);
it.each(["Thanks", "Actually, thanks", "Wait, can you show me why it is 24?", "Cool", "Because twelve minus eight is four", "Twelve"])(
  "keeps a correct result when the learner only adds %s",
  (reply) => {
    const { room, requests } = natural(reply);
    expect(room.state).toMatchObject({ round: 0, spoken: 24 });
    expect(requests).toEqual([]);
  },
);
it.each(["Want one more?", "Try another?", "Ready for a fresh problem?", "Would you like another subtraction question?", "Want to try sixty-three minus thirty-seven?", "Here's a new one: 63 − 37. Ready?", "How about 63 − 37?", "Want to try another? Take your time."])(
  "takes a yes to %s as permission to move on",
  (question) => {
    expect(natural("Yes", question).room.state).toMatchObject({ round: 1, left: 63 });
  },
);
it.each([
  "Does taking away thirty first make sense?",
  "Does the next step make sense?",
  "Want to see another way to check it?",
  "Shall we look at it one more way?",
  "Could you explain that on your own?",
  "Can you explain how you solved that one on your own?",
  "That is another one done. Does it make sense?",
  "Do you see why sixty-three minus thirty-seven uses a trade?",
  "Do you think 63 − 37 needs a trade?",
  "Do you see how the next problem is different?",
])(
  "does not take a yes to %s as permission to move on",
  (question) => {
    expect(natural("Yes", question).room.state).toMatchObject({ round: 0, spoken: 24 });
  },
);
it.each(["Wait, maybe I meant 34", "No, it's 34", "Actually I'm not sure", "Actually, I got twelve", "My answer is twelve", "No, I got four", "I think I made a mistake"])(
  "withdraws the result after %s",
  (reply) => {
    expect(natural(reply).room.state).toMatchObject({
      round: 0,
      spoken: undefined,
    });
  },
);
it.each([
  "I took away thirty and added two back. I got twenty-four.",
  "I got thirty-six… wait, I meant twenty-four",
  "I got 36. Wait, no, it's 24.",
  "I got thirty-six, I mean twenty-four",
])("recognizes the answer the learner settles on in: %s", (line) => {
  const { room } = session();
  room.heard(line);
  expect(room.state.spoken).toBe(24);
});
it.each(["Eight minus two is four. I got 24.", "Twelve minus eight gives five. I got twenty-four.", "12 - 8 = 5. I got 24.", "I'm guessing. I got twenty-four.", "I subtracted eight from twelve and got five. I got twenty-four.", "I took away 28, I mean 24", "I took thirty away. Maybe I got 24?", "I got 24. Wait, it's 34"])(
  "does not credit an unsupported or abandoned answer in: %s",
  (line) => {
    const { room } = session();
    room.heard(line);
    expect(room.state.spoken).toBeUndefined();
  },
);
it("accepts a clarification that four ones are left", () => {
  const { room, act } = session();
  act({ kind: "trade" });
  room.heard("I see twelve ones");
  room.heard("Four");
  room.heard("I meant there are four left");
  expect(room.state).toMatchObject({ focus: "tens", spoken: undefined });
});
it("tells Maya the question has not changed when the learner asks to move on early", () => {
  const { room, notes } = session();
  room.heard("Next problem.");
  expect(room.state.round).toBe(0);
  expect(notes.at(-1)).toMatch(/still on 52 − 28/);
});

it("asks again when the learner spoke but no words or reply came back", () => {
  let now = 0;
  const room = new LessonRoom(
    "subtract-52-28",
    () => {},
    () => now,
  );
  const reply = vi.fn();
  room.voice = { think: vi.fn(), reply };
  const speak = (ms: number) => {
    for (let t = 0; t < ms; t += 20) {
      now += 20;
      room.audio(new Int16Array(480).fill(900), true);
    }
  };
  speak(200);
  now += 3500;
  room.tick();
  expect(reply).not.toHaveBeenCalled();
  speak(1500);
  room.speech(true);
  room.heard("Let me think");
  room.speech(false);
  now += 3500;
  room.tick();
  expect(reply).not.toHaveBeenCalled();
  speak(1500);
  now += 2900;
  room.tick();
  expect(reply).not.toHaveBeenCalled();
  now += 200;
  room.tick();
  expect(reply).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("say it again"));
  now += 3500;
  room.tick();
  expect(reply).toHaveBeenCalledOnce();
});

it("briefs the voice in short plain sentences with checked numbers", () => {
  const start = createLesson("subtract-83-46");
  expect(brief(start)).toContain("83 (eighty three) minus 46 (forty six). The answer is 37");
  expect(brief(start)).toContain("Splitting: 83 − 40 = 43, then 6 more off");
  expect(brief(start)).toContain("Counting up: 46 to 50 is 4, then 33 more to 83");
  expect(brief(createLesson("add-27-39"))).toContain("Rounding: 27 + 40 = 67, then take 1 off");
  expect(brief({ ...start, attempts: [47] })).toContain("They checked 47, which is not right");
  expect(brief({ ...start, spoken: 37 })).toMatch(/Offer the next problem once\.\n.*61 − 25/);
  expect(brief({ ...start, round: 3, spoken: 16 })).toContain("no more problems");
  for (const problem of ["subtract-52-28", "subtract-83-46", "add-27-39"] as const)
    for (let round = 0; round < 4; round++) {
      const text = brief(createLesson(problem, round));
      expect(text).not.toMatch(/[{}"]|undefined|NaN/);
      expect(text.length).toBeLessThan(900);
      for (const [, a, op, b, c] of text.matchAll(/(\d+) ([+−]) (\d+) = (\d+)/g))
        expect(op === "+" ? Number(a) + Number(b) : Number(a) - Number(b)).toBe(Number(c));
    }
});

it.each([
  "Can we do another one?",
  "Can I try a new one",
  "Could we do a harder one please",
  "Another one please",
  "Can we do another one, like a harder one?",
  "Let's do a different problem",
  "I want to try one more",
])("moves the real board on when the learner asks with %s", (phrase) => {
  const { room } = session();
  room.heard("Oh, so it's like you borrow. So twenty-four.");
  expect(room.state.spoken).toBe(24);
  room.heard(phrase);
  expect(room.state).toMatchObject({ left: 63, right: 37, round: 1 });
});
it.each(["Can we do another way", "I want another hint", "Can you show me a different one of those pictures"])(
  "keeps the problem when the learner asks for something else with %s",
  (phrase) => {
    const { room } = session();
    room.heard("Twenty-four");
    room.heard(phrase);
    expect(room.state.round).toBe(0);
  },
);
it("always tells the voice which problem comes next so none is invented", () => {
  expect(brief(createLesson("subtract-52-28"))).toMatch(/next problem.*63 − 37.*never make one up/i);
  expect(brief(createLesson("subtract-52-28", 3))).toMatch(/no more problems.*never make one up/i);
});

it("lets the learner move on once Maya has said the answer, without crediting them for it", () => {
  const { room } = session();
  room.heard("just tell me");
  room.said("Take two tens, two stay. That's twenty");
  room.said("-four.");
  room.heard("Can we do another one, like a harder one?");
  expect(room.state).toMatchObject({ left: 63, right: 37, round: 1 });
  expect(room.history.evidence("").previousProblem).toMatchObject({ result: "shown" });
  room.heard("Next problem");
  expect(room.state.round).toBe(1);
});
it("does not treat a number inside a different amount as the answer", () => {
  const { room } = session();
  room.said("What is 240 take away 124?");
  room.heard("Next problem");
  expect(room.state.round).toBe(0);
});
