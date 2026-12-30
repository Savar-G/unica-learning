import { afterEach, describe, expect, it } from "vitest";
import { clip, DEVICE_CASES, FAR, SOFT, TALKING } from "../device/cases";
import { deviceRoom, losing, type RoomOptions, speak, uneven } from "../device/room";
import { atLevel, joined, silence, television } from "../device/sound";

const QUESTION = "What did you get for 27 plus 39?";
const STORY = "Okay so first we look at the ones and then we add the tens together.";
const ANSWER = "it's sixty six";

let leave: (() => Promise<void>) | null = null;
afterEach(async () => { await leave?.(); leave = null; });

async function call(options: RoomOptions = {}) {
  const room = await deviceRoom(options);
  leave = room.leave;
  await room.join();
  await room.asks(QUESTION);
  return room;
}
type Room = Awaited<ReturnType<typeof call>>;
const plain = (line: string) => line.replaceAll("-", " ");
const pick = (id: string) => clip(DEVICE_CASES.find((x) => x.id === id)!, speak);
function expectAnswer(room: Room) {
  expect(room.answered.map(plain)).toEqual([ANSWER]);
  expect(room.solved).toBe("child");
  expect(room.events("wrong_answer")).toEqual([]);
}

describe("an answer said into a phone or tablet", () => {
  it.each(DEVICE_CASES.filter((x) => !x.cutIn && !x.sibling).map((x) => [x.id, x] as const))("counts the child's 66 once: %s", async (_id, plan) => {
    const room = await call();
    room.plays(clip(plan, speak));
    await room.pass(9000);
    expectAnswer(room);
    expect(room.line.asked).toHaveLength(1);
  });

  it("does not let a sibling's wrong number replace the child's own answer after it", async () => {
    const room = await call();
    room.plays(pick("sibling"));
    await room.pass(9000);
    expect(room.answered.at(-1)).toBe(ANSWER);
    expect(room.solved).toBe("child");
  });
});

describe("pauses and interruptions", () => {
  it("keeps Maya silent in a short pause inside a number, though the voice service starts to talk", async () => {
    const room = await call();
    const from = Date.now();
    room.line.says("Sixty is close.", 1500);
    await room.pass(200);
    const began = Date.now();
    const done = room.child(["it's sixty", 350, "six"]);
    await room.pass(8000);
    expect(room.audible(from, began + 1000)).toBeLessThanOrEqual(200);
    expect(room.audible(began + 1000, done + 400)).toBe(0);
    expectAnswer(room);
  });

  it("does not judge the first half when the child thinks for 1.2 seconds and Maya talks into it", async () => {
    const room = await call();
    room.line.says("Sixty is close.", 1500);
    await room.pass(200);
    room.child(["it's sixty", 1200, "six"]);
    await room.pass(8000);
    expectAnswer(room);
  });

  it.each([["an even line", {}, 200], ["sound that comes in bursts", { network: uneven(200) }, 400]])("stops Maya within %i ms when the child cuts in on %s, and marks the cut", async (_name, options, limitMs) => {
    const room = await call(options);
    room.line.says(STORY, 4000);
    await room.pass(2500);
    const from = Date.now();
    expect(room.audible(from - 1000, from)).toBe(1000);
    room.plays(pick("cut-in"));
    await room.pass(5000);
    expect(room.audible(from + limitMs, from + 800)).toBe(0);
    expect(room.audible(from + 1000, from + 5000)).toBeGreaterThan(0);
    expect(room.answered).toEqual(["wait"]);
    const stops = room.events("stop");
    expect(stops).toHaveLength(1);
    expect(stops[0].ms).toBeLessThanOrEqual(limitMs);
  });

  it("pauses briefly on a soft voice near the voice floor, and ignores a far voice below it while still transcribing", async () => {
    const softRoom = await call();
    softRoom.line.says(STORY, 4000);
    await softRoom.pass(2500);
    const softFrom = Date.now();
    softRoom.child(["wait"], SOFT);
    await softRoom.pass(5000);
    expect(softRoom.audible(softFrom + 200, softFrom + 500)).toBeLessThan(300);
    expect(softRoom.audible(softFrom + 1000, softFrom + 5000)).toBeGreaterThan(0);
    expect(softRoom.answered).toEqual(["wait"]);
    await softRoom.leave();
    leave = null;

    const farRoom = await call();
    const farFrom = Date.now();
    farRoom.line.says(STORY, 4000);
    await farRoom.pass(2500);
    farRoom.child(["wait"], FAR);
    await farRoom.pass(5000);
    expect(farRoom.audible(farFrom, Date.now())).toBe(4000);
    expect(farRoom.answered).toEqual(["wait"]);
  });

  it("lets a fast reply just after the 500 ms pause floor play without clipping", async () => {
    const room = await call();
    const done = room.child([ANSWER]);
    await room.pass(done - Date.now() - 350);
    const replyFrom = done + 550;
    room.line.says("Yes, sixty-six is right.", 800);
    await room.pass(3000);
    expect(room.audible(replyFrom, replyFrom + 1000)).toBe(800);
    expectAnswer(room);
  });

  it("talks on through a knock on the table", async () => {
    const room = await call();
    const from = Date.now();
    room.line.says(STORY, 4000);
    await room.pass(2500);
    room.plays(atLevel(speak("wait", "child").slice(0, 80 * 24), 6000));
    await room.pass(4000);
    expect(room.audible(from, Date.now())).toBe(4000);
    expect(room.told.at(-1)).toBe(STORY);
  });
});

describe("Maya's own voice and other voices in the room", () => {
  it("does not cut herself off on the faint echo a phone leaves", async () => {
    const room = await call({ echo: { share: 0.05, afterMs: 180 } });
    const from = Date.now();
    room.line.says(STORY, 8000);
    await room.pass(11_000);
    expect(room.audible(from, Date.now())).toBe(8000);
    room.child([ANSWER]);
    await room.pass(6000);
    expectAnswer(room);
  });

  it("still takes the child's answer after a loud echo has cut Maya up", async () => {
    const room = await call({ echo: { share: 0.4, afterMs: 180 } });
    room.line.says(STORY, 8000);
    await room.pass(11_000);
    expect(room.answered).toEqual([]);
    expect(room.solved).toBeNull();
    room.child([ANSWER]);
    await room.pass(6000);
    expectAnswer(room);
  });

  it("is heard again within 4 seconds of a loud TV starting, and takes an answer over it", async () => {
    const room = await call();
    const from = Date.now();
    room.plays(television(25_000, 900));
    room.line.says(STORY, 10_000);
    await room.pass(12_000);
    expect(room.audible(from + 4000, from + 10_000)).toBe(6000);
    room.child([ANSWER]);
    await room.pass(9000);
    expectAnswer(room);
  });
});

describe("a bad connection", () => {
  it.each([100, 200, 400])("keeps the number whole when sound comes in bursts up to %i ms late", async (most) => {
    const room = await call({ network: uneven(most) });
    room.child(["it's sixty", 350, "six"]);
    await room.pass(8000);
    expectAnswer(room);
  });

  it("takes the answer when 15 of 100 packets never arrive", async () => {
    const room = await call({ network: losing(0.15) });
    room.child([ANSWER]);
    await room.pass(8000);
    expectAnswer(room);
  });

  it("gives no credit for a number with a lost half, and takes it when the child says it again", async () => {
    const room = await call();
    room.plays(joined(speak("it's", "child"), silence(380), speak("six", "child")));
    await room.pass(5000);
    expect(room.solved).toBeNull();
    room.child([ANSWER]);
    await room.pass(5000);
    expect(room.answered.at(-1)).toBe(ANSWER);
    expect(room.solved).toBe("child");
  });

  it.each([[TALKING, 500, 1500], [TALKING, 900, 9000], [SOFT, 900, 1500], [FAR, 900, 1500]])("sends the answer again when a voice at level %i is cut off after %i ms and the line is down for %i ms", async (level, after, reopenMs) => {
    const room = await call({ reopenMs });
    room.child([ANSWER], level);
    await room.pass(after);
    room.line.breaks();
    await room.pass(reopenMs + 6000);
    expect(room.line.sessions).toBe(2);
    expectAnswer(room);
  });

  it("opens a frozen line again and sends the answer again", async () => {
    const room = await call();
    room.line.freezes();
    room.child([ANSWER]);
    await room.pass(12_000);
    expect(room.line.sessions).toBe(2);
    expectAnswer(room);
  });

  it("asks once to hear it again when the sound came but no words did", async () => {
    const room = await call();
    room.line.deaf = true;
    room.child([ANSWER]);
    await room.pass(9000);
    expect(room.line.asked.slice(1)).toEqual([expect.stringMatching(/words didn't reach you/)]);
    expect(room.solved).toBeNull();
    room.line.deaf = false;
    room.child([ANSWER]);
    await room.pass(5000);
    expectAnswer(room);
  });
});
