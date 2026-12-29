import { describe, expect, it } from "vitest";
import { snapshotFates } from "@/lib/board-fate";
import { createBoardReceiver, createBoardSender, type BoardRequest } from "@/lib/board-protocol";
import { createMemoryTransport } from "@/lib/board-protocol-memory";
import { createBoardSpeech } from "@/lib/board-speech";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { memoryWordingHistoryStore } from "@/lib/maya";
import { mayaCalls } from "@/lib/maya-call";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import { ruleMayaModel } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { voiceProviders } from "@/lib/maya-voice";
import { Drawings } from "./live-screen";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const SAID = "In the ones, seven plus nine is sixteen.";
const NOTE = "7 + 9 = 16";
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r)); };

async function boardCall() {
  let now = Date.UTC(2026, 10, 1, 16, 0, 0), n = 0;
  const clock = () => (now += 100);
  const store = memoryCallStore({ testFamilies: [PARENT] });
  const calls = mayaCalls({
    store, connections: memoryConnectionLog(store, clock), clock, seed: () => 42,
    alerts: { send: async () => {}, list: async () => [] }, history: memoryWordingHistoryStore(),
    events: learningEvents(memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }], tests: [] })),
    rebuild: async () => true, isTestFamily: async () => true,
    model: () => ({ ...ruleMayaModel(), output: 3 as const }),
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  });
  const started = await calls.startVoice({ kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: SAMPLE_PACKAGES["add-27-39"], confirmWorkbook: false, startedBy: "admin-1" });
  const config = voiceProviders({});
  if (!started.ok || !config.ok) throw new Error("the call did not start");
  const opened = await calls.openVoice(started.view.id, config.ids, "Leah", { voice: "live/marin", checker: null });
  if (!opened.ok) throw new Error(opened.error);
  const { call } = opened, live = call.live!;
  let page = createBoardReceiver({ sessionId: call.id });
  const line = createMemoryTransport({ handle: (request) => page.handle(request) });
  let reloads = false;
  let afterRelease: BoardRequest["type"] | null = null;
  let late: { type: BoardRequest["type"]; answer: Promise<void> } | null = null;
  const sender = createBoardSender({ sessionId: call.id, senderId: "worker", retries: 0, transport: { call: async (request) => {
    if (request.type === "release" && afterRelease) { line.delayNext(afterRelease); afterRelease = null; }
    if (request.type === "release" && reloads) { page = createBoardReceiver({ sessionId: call.id, snapshot: page.snapshot() }); reloads = false; }
    const slow = late?.type === request.type ? late.answer : null;
    const answer = await line.call(request);
    await slow;
    return answer;
  } } });
  const board = createBoardSpeech({ sender, now: clock, observe: (snapshot, redrawing) => call.observeBoard(snapshot, redrawing) });
  const drawings = new Drawings({ callId: call.id, segment: 1, board, over: () => false, refused: (ids) => call.boardRefused?.(ids) });
  drawings.show((await live.start()).board);
  await drawings.connect();
  live.hear("Can you show me?");
  await settle();
  return {
    line,
    failsAfterRelease(type: BoardRequest["type"]) { afterRelease = type; },
    reloadsBeforeRelease() { reloads = true; },
    async says() { drawings.show(live.say(SAID).board); await settle(); },
    async asksAgain() { live.replied(); live.hear("Can you show me again?"); },
    async reconnect() { drawings.off(); const back = drawings.connect(); await settle(); return back; },
    answersLate(type: BoardRequest["type"]) {
      let arrive = () => {};
      late = { type, answer: new Promise<void>((resolve) => { arrive = resolve; }) };
      return async () => { late = null; arrive(); await settle(); };
    },
    notes: () => page.snapshot().events.flatMap((e) => (e.kind === "batch" ? (e.commands as { text?: string }[]).flatMap((c) => c.text ?? []) : [])),
    staged: () => page.staged().length,
    knows: () => live.peek.tutor!.drawn.includes(`note:${NOTE}`),
    fate: () => snapshotFates(page.snapshot()).at(-1)?.fate,
  };
}

describe("a drawing whose answer is lost or late when the child's line drops", () => {
  it.each(["apply", "release"] as const)("is on the board once after the answer to its %s was lost, also when Maya says the step again", async (type) => {
    const c = await boardCall();
    c.line.loseNextAnswer(type);
    await c.says();
    await c.reconnect();
    await settle();
    expect(c.notes()).toEqual([NOTE]);
    expect(c.staged()).toBe(0);
    expect(c.knows()).toBe(true);
    await c.asksAgain();
    await c.says();
    expect(c.notes()).toEqual([NOTE]);
  });

  it.each(["apply", "release"] as const)("is on the board once when the answer to its %s comes after the child is back", async (type) => {
    const c = await boardCall();
    const arrive = c.answersLate(type);
    await c.says();
    const back = c.reconnect();
    await settle();
    await arrive();
    await back;
    await settle();
    expect(c.notes()).toEqual([NOTE]);
    expect(c.knows()).toBe(true);
    await c.asksAgain();
    await c.says();
    expect(c.notes()).toEqual([NOTE]);
  });

  it("can be drawn again later when it was given up", async () => {
    const c = await boardCall();
    c.line.loseNextAnswer("apply");
    c.line.loseNextAnswer("apply");
    await c.says();
    await c.reconnect();
    await settle();
    expect(c.notes()).toEqual([]);
    await c.reconnect();
    await settle();
    expect(c.fate()).toBe("cancelled");
    expect(c.knows()).toBe(false);
    await c.asksAgain();
    await c.says();
    expect(c.notes()).toEqual([NOTE]);
  });

  it.each(["loseNextAnswer", "delayNext"] as const)("can be drawn again in the same connection when the second try fails before it is shown (%s)", async (fail) => {
    const c = await boardCall();
    c.line[fail]("apply");
    c.line[fail]("apply");
    await c.says();
    await c.reconnect();
    expect(c.notes()).toEqual([]);
    expect(c.knows()).toBe(false);
    await c.asksAgain();
    await c.says();
    c.line.deliverDelayed();
    expect(c.notes()).toEqual([NOTE]);
    expect(c.staged()).toBe(0);
    expect(c.knows()).toBe(true);
  });

  it("is on the board once when it was shown on the second try but that answer was lost", async () => {
    const c = await boardCall();
    c.line.loseNextAnswer("apply");
    c.line.loseNextAnswer("release");
    await c.says();
    await c.reconnect();
    expect(c.fate()).toBe("shown");
    expect(c.knows()).toBe(true);
    await c.asksAgain();
    await c.says();
    expect(c.notes()).toEqual([NOTE]);
  });

  it("can be drawn again in the same connection when the second try never reached the page to be shown", async () => {
    const c = await boardCall();
    c.line.loseNextAnswer("apply");
    c.line.delayNext("release");
    await c.says();
    await c.reconnect();
    expect(c.knows()).toBe(false);
    await c.asksAgain();
    await c.says();
    c.line.deliverDelayed();
    expect(c.notes()).toEqual([NOTE]);
    expect(c.knows()).toBe(true);
  });

  it("can be drawn again once the board can be read, when the first read after the second try fails too", async () => {
    const c = await boardCall();
    c.line.loseNextAnswer("apply");
    await c.says();
    c.line.delayNext("release");
    c.failsAfterRelease("status");
    await c.reconnect();
    expect(c.knows()).toBe(true);
    await c.asksAgain();
    await c.says();
    expect(c.knows()).toBe(false);
    await c.asksAgain();
    await c.says();
    expect(c.notes()).toEqual([NOTE]);
  });

  it.each([false, true])("can be drawn again when the page reloads before the second try is shown (first read after it also fails: %s)", async (unread) => {
    const c = await boardCall();
    c.line.delayNext("apply");
    await c.says();
    c.reloadsBeforeRelease();
    c.line.delayNext("release");
    if (unread) c.failsAfterRelease("status");
    await c.reconnect();
    if (unread) {
      expect(c.knows()).toBe(true);
      await c.reconnect();
    }
    expect(c.fate()).not.toBe("cancelled");
    expect(c.notes()).toEqual([]);
    expect(c.knows()).toBe(false);
    await c.asksAgain();
    await c.says();
    c.line.deliverDelayed();
    expect(c.notes()).toEqual([NOTE]);
    expect(c.staged()).toBe(0);
    expect(c.knows()).toBe(true);
  });
});
