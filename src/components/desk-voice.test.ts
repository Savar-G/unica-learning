// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createBoardSender } from "@/lib/board-protocol";
import { BOARD_RPC, boardRpcTransport } from "@/lib/board-rpc";
import { voiceStartMarks, voiceStartTrace } from "@/lib/maya-voice-start-trace";
import { newLines, type SpokenLine } from "@/lib/maya-voice-lines";
import { useDeskVoice, VoiceBoard, VoiceControls, VoiceLimit, VoiceTranscript } from "./desk-voice";
import type { DeskVoiceCall, DeskVoiceReply, VoiceUsage } from "@/lib/maya-voice-desk";

type Participant = { identity: string; kind: number; attributes: Record<string, string> };
type BoardHandler = (data: { callerIdentity: string; payload: string }) => Promise<string>;
interface TestRoom { board?: BoardHandler; remoteParticipants: Map<string, Participant>; emit(event: string, ...args: unknown[]): void; disconnect: ReturnType<typeof vi.fn>; localParticipant: { performRpc: ReturnType<typeof vi.fn> } }
const rooms = vi.hoisted(() => [] as TestRoom[]);
vi.mock("livekit-client", () => {
  class Room {
    remoteParticipants = new Map<string, Participant>();
    handlers = new Map<string, Array<(...args: unknown[]) => void>>();
    board?: BoardHandler;
    localParticipant = {
      registerRpcMethod: (name: string, handle: BoardHandler) => { if (name === BOARD_RPC) this.board = handle; },
      setMicrophoneEnabled: vi.fn(async () => {}), performRpc: vi.fn(async () => {}),
    };
    connected: unknown[] = [];
    registerTextStreamHandler() {}
    constructor() { rooms.push(this as never); }
    on(event: string, fn: (...args: unknown[]) => void) { this.handlers.set(event, [...this.handlers.get(event) ?? [], fn]); }
    emit(event: string, ...args: unknown[]) { for (const fn of this.handlers.get(event) ?? []) fn(...args); }
    async connect(url: string, token: string) { this.connected = [url, token]; }
    async startAudio() {}
    disconnect = vi.fn(async () => { this.emit("Disconnected"); });
  }
  return { Room, RoomEvent: new Proxy({}, { get: (_, key) => key }), Track: { Kind: { Audio: "audio" } }, ParticipantKind: { AGENT: 4 } };
});

const USAGE: VoiceUsage = { usedSeconds: 600, leftSeconds: 1200, limitSeconds: 1800, resetsAt: "2026-11-17T03:00:00.000Z", zone: "America/Vancouver" };
let lastId = "c1";
const call = (over: Partial<DeskVoiceCall> = {}): DeskVoiceCall => ({ id: lastId, revision: 1, ended: false, transcript: [], batches: [], hint: 0, safetyMessage: null, mode: "voice", started: false, status: over.ended ? "ended" : "live", ...over });

let root: Root | undefined;
let host: HTMLDivElement;
const sent: Array<Record<string, unknown>> = [];
let answer: (body: Record<string, unknown>) => DeskVoiceReply;
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; host?.remove(); rooms.length = 0; sent.length = 0; vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function Harness({ voice, question = 2 }: { voice: { usage: VoiceUsage } | null; question?: number | null }) {
  const state = useDeskVoice(voice, { book: "wb1", page: 3, question });
  return createElement("div", { "data-shown": state.shown },
    createElement("dl", null, createElement(VoiceLimit, { state })),
    createElement(VoiceTranscript, { state }),
    state.showBoard ? createElement(VoiceBoard, { state, still: true }) : null,
    createElement("footer", { className: state.engaged ? "is-calling" : "" }, createElement(VoiceControls, { state })));
}

let heldMic: ((stream: unknown) => void) | null = null;
let audioContexts = 0;
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); heldMic = null; audioContexts = 0; lastId = "c1";
  answer = body => ({ call: call({ ended: body.type === "cancel" }), usage: USAGE,
    ...(body.type === "start" ? { ticket: { url: "ws://fake", token: "t-start", room: "r", identity: "child", expiresAt: "x" } } : {}) });
});
async function mount(opts: { voice?: { usage: VoiceUsage } | null; mic?: "ok" | "blocked" | "none" | "held"; question?: number | null } = {}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    sent.push(body);
    if (typeof body.id === "string") lastId = body.id;
    return { json: async () => answer(body) };
  }));
  vi.stubGlobal("AudioContext", class {
    constructor() { audioContexts++; }
    createAnalyser() { return { fftSize: 512, getByteTimeDomainData: (a: Uint8Array) => a.fill(128) }; }
    createMediaStreamSource() { return { connect() {} }; }
    async close() {}
  });
  const mic = opts.mic ?? "ok";
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
    getUserMedia: async () => {
      if (mic === "blocked") throw new DOMException("no", "NotAllowedError");
      if (mic === "none") throw new DOMException("no", "NotFoundError");
      if (mic === "held") return new Promise((resolve) => { heldMic = resolve; });
      return { getTracks: () => [{ stop() {} }] };
    },
  } });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(createElement(Harness, { voice: opts.voice === undefined ? { usage: USAGE } : opts.voice, question: opts.question === undefined ? 2 : opts.question })));
  const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label);
  const click = async (label: string) => { const b = button(label); expect(b, label).toBeDefined(); await act(async () => b!.click()); };
  return { click, button };
}
const worker = (segment = 1): Participant => ({ identity: "maya-1", kind: 4, attributes: { "maya.segment": String(segment), "lk.agent.state": "listening" } });
const join = (room: TestRoom, p = worker()) => act(async () => { room.remoteParticipants.set(p.identity, p); room.emit("ParticipantConnected", p); });

it("shows no call control at all when voice is closed for this child", async () => {
  await mount({ voice: null });
  expect(host.textContent).toBe("");
});

it("shows the minutes left this week and the Call Maya control; the control waits for a picked question", async () => {
  const f = await mount();
  expect(host.textContent).toContain("Calls20 minutes left this week");
  expect(f.button("Call Maya")?.hasAttribute("disabled")).toBe(false);
  await act(async () => root!.unmount());
  const g = await mount({ question: null });
  expect(g.button("Call Maya")?.hasAttribute("disabled")).toBe(true);
});

it("says the week is used, with the day it starts again, and offers no call", async () => {
  const f = await mount({ voice: { usage: { ...USAGE, usedSeconds: 1790, leftSeconds: 10 } } });
  expect(host.textContent).toContain("Used this week");
  expect(host.textContent).toContain("You've used Maya's call time for this week. She'll be back on Monday.");
  expect(f.button("Call Maya")).toBeUndefined();
});

it("does not say the call is live before Maya can hear", async () => {
  const f = await mount();
  await f.click("Call Maya");
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await f.click("Start the call");
  const maya = worker();
  await join(rooms[0], { ...maya, attributes: {} });
  expect(host.textContent).not.toContain("On the call");
  rooms[0].remoteParticipants.set(maya.identity, maya);
  await act(async () => { rooms[0].emit("ParticipantAttributesChanged", {}, maya); });
  expect(host.textContent).toContain("On the call");
});

it("counts the live call once: the week before the call minus the call's own time, not the server's reserved count", async () => {
  answer = (body) => body.type === "start"
    ? { call: call(), ticket: { url: "ws://fake", token: "t-start", room: "r", identity: "child", expiresAt: "x" }, usage: { ...USAGE, usedSeconds: 1200, leftSeconds: 600 } }
    : { call: call({ started: true }), usage: { ...USAGE, usedSeconds: 1200, leftSeconds: 600 } };
  const f = await mount();
  await f.click("Call Maya");
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await f.click("Start the call");
  await join(rooms[0]);
  expect(host.textContent).toContain("On the call");
  expect(host.textContent).toContain("20 minutes left this week");
  expect(host.textContent).not.toContain("10 minutes left this week");

  await f.click("Hang up");
  await act(async () => { await new Promise((r) => setTimeout(r, 4700)); });
  expect(host.textContent).toContain("The call is over.");
  expect(host.textContent).toContain("20 minutes left this week");
  await f.click("Back to my page");
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(host.textContent).toContain("Calls20 minutes left this week");
  expect(host.textContent).not.toContain("10 minutes left this week");
});

it("stops a microphone that is granted after the child tapped Not now, and starts no level reader", async () => {
  audioContexts = 0;
  const f = await mount({ mic: "held" });
  await f.click("Call Maya");
  expect(heldMic).not.toBeNull();
  await f.click("Not now");
  expect(host.textContent).toContain("Call Maya");
  const stopTrack = vi.fn();
  await act(async () => { heldMic!({ getTracks: () => [{ stop: stopTrack }] }); await new Promise((r) => setTimeout(r, 0)); });
  expect(stopTrack).toHaveBeenCalledTimes(1);
  expect(audioContexts).toBe(0);
  expect(host.textContent).not.toContain("Your microphone works.");
});

it("goes from the microphone check to a live call and back to the page", async () => {
  answer = (body) => body.type === "start"
    ? { call: call(), ticket: { url: "ws://fake", token: "t-start", room: "r", identity: "child", expiresAt: "x" }, usage: USAGE }
    : { call: call({ ended: true, started: true, transcript: [{ speaker: "maya", text: "Hi! Let us start.", second: 1 }] }), usage: { ...USAGE, usedSeconds: 700, leftSeconds: 1100 } };
  const f = await mount();
  await f.click("Call Maya");
  expect(host.textContent).toContain("Your microphone works.");
  expect(host.querySelector('[role="meter"]')).not.toBeNull();
  expect(f.button("Start the call")?.hasAttribute("disabled")).toBe(false);
  expect(host.querySelector("footer")?.className).toBe("is-calling");

  await f.click("Start the call");
  expect(sent[0]).toMatchObject({ type: "start", question: { source: "workbook", workbookId: "wb1", page: 3, question: 2 } });
  expect(String(sent[0].id)).toMatch(/^[0-9a-f-]{36}$/);
  expect((rooms[0] as unknown as { connected: unknown[] }).connected).toEqual(["ws://fake", "t-start"]);
  expect(host.textContent).toContain("Maya is joining…");

  await join(rooms[0]);
  expect(host.textContent).toContain("On the call");
  expect(host.textContent).toContain("Maya is listening");
  expect(host.textContent).toContain("Hang up");
  expect(host.querySelector("#voice-board")).not.toBeNull();

  await act(async () => rooms[0].emit("DataReceived", new TextEncoder().encode(JSON.stringify({ segment: 1, ended: true })), worker(), undefined, "maya.call"));
  expect(host.textContent).toContain("The call is over. Look at our board.");
  await act(async () => { await new Promise((r) => setTimeout(r, 450)); });
  expect(sent.some((b) => b.type === "read" && b.id === sent[0].id)).toBe(true);
  expect(host.textContent).toContain("Hi! Let us start.");
  expect(host.textContent).toContain("20 minutes left this week");

  await f.click("Back to my page");
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(host.textContent).toContain("Calls18 minutes left this week");
  expect(host.textContent).toContain("Call Maya");
  expect(host.textContent).not.toContain("Hi! Let us start.");
  expect(host.querySelector("#voice-board")).toBeNull();
  expect(host.querySelector("footer")?.className).toBe("");
});

it("hangs up through Maya's worker and shows Hanging up, never a failed connection", async () => {
  answer = (body) => body.type === "start"
    ? { call: call(), ticket: { url: "ws://fake", token: "t", room: "r", identity: "child", expiresAt: "x" }, usage: USAGE }
    : { call: call({ ended: true, started: true }), usage: USAGE };
  const f = await mount();
  await f.click("Call Maya"); await f.click("Start the call"); await join(rooms[0]);
  voiceStartTrace().clear();
  await f.click("Hang up");
  expect(voiceStartMarks().filter(m => m.event === "hang_up_button")).toHaveLength(1);
  expect(voiceStartMarks().filter(m => m.event === "hang_up_rpc_end")).toMatchObject([{ ok: true }]);
  expect(rooms[0].localParticipant.performRpc).toHaveBeenCalledWith(expect.objectContaining({ method: "maya.hang_up", destinationIdentity: "maya-1" }));
  expect(rooms[0].disconnect).toHaveBeenCalledOnce();
  expect(host.textContent).not.toContain("cut off");
  await act(async () => { await new Promise((r) => setTimeout(r, 450)); });
  expect(host.textContent).toContain("Back to my page");
});

it("lets the child try again after a drop with a new ticket, and stop a call Maya never joined", async () => {
  answer = (body) => body.type === "token"
    ? { call: null, ticket: { url: "ws://fake", token: "t-new", room: "r", identity: "child", expiresAt: "x" }, usage: USAGE }
    : body.type === "start" ? { call: call(), ticket: { url: "ws://fake", token: "t0", room: "r", identity: "child", expiresAt: "x" }, usage: USAGE }
    : { call: call(), usage: USAGE };
  const f = await mount();
  await f.click("Call Maya"); await f.click("Start the call");
  await act(async () => rooms[0].emit("Disconnected"));
  expect(host.textContent).toContain("The call was cut off. Tap Try again.");
  expect(f.button("Stop the call")).toBeDefined();
  await f.click("Try again");
  expect(sent.some((b) => b.type === "token")).toBe(true);
  expect((rooms[1] as unknown as { connected: unknown[] }).connected).toEqual(["ws://fake", "t-new"]);
  await act(async () => rooms[1].emit("Disconnected"));
  await f.click("Stop the call");
  expect(sent.some((b) => b.type === "cancel" && b.id === sent[0].id)).toBe(true);
  expect(host.textContent).toContain("Call Maya");
});

it("tells a child whose microphone is blocked how to allow it, and leaves no live call", async () => {
  answer = (body) => ({ call: call({ ended: body.type === "cancel" }), ...(body.type === "start" ? { ticket: { url: "ws://fake", token: "t", room: "r", identity: "child", expiresAt: "x" } } : {}), usage: USAGE });
  const f = await mount({ mic: "blocked" });
  await f.click("Call Maya");
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(host.textContent).toContain("The microphone is turned off for this page.");
  expect(host.textContent).toContain("Then tap Check again.");
  expect(f.button("Start the call")?.hasAttribute("disabled")).toBe(true);
  expect(sent.map((b) => b.type)).toEqual(["start", "cancel"]);
  expect(sent[1].id).toBe(sent[0].id);
  for (const r of rooms) expect(r.disconnect).toHaveBeenCalled();
  for (const r of rooms) expect((r.localParticipant as unknown as { setMicrophoneEnabled: ReturnType<typeof vi.fn> }).setMicrophoneEnabled).not.toHaveBeenCalled();
  await f.click("Not now");
  expect(host.textContent).toContain("Call Maya");
  expect(sent.map((b) => b.type)).toEqual(["start", "cancel"]);
});

it("shows the busy refusal of the weekly check after the insert in today's words", async () => {
  answer = () => ({ call: call({ ended: true }), usage: USAGE, error: "busy" });
  const f = await mount();
  await f.click("Call Maya");
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(host.textContent).toContain("Maya cannot take a call right now. Try again later.");
  expect(f.button("Call Maya")).toBeDefined();
  expect(rooms).toHaveLength(0);
  expect(sent.map((b) => b.type)).toEqual(["start"]);
});

it("asks the server to end a call whose start got no answer, then lets the child try again", async () => {
  let calls = 0;
  const f = await mount();
  answer = () => { calls++; throw new Error("offline"); };
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => { sent.push(JSON.parse(init.body)); throw new Error("offline"); }));
  await f.click("Call Maya");
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(sent.map((b) => b.type)).toEqual(["start", "cancel"]);
  expect(sent[1].id).toBe(sent[0].id);
  expect(host.textContent).toContain("Your microphone works.");
  await f.click("Start the call");
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(sent.map((b) => b.type)).toEqual(["start", "cancel", "start", "cancel"]);
  expect(sent[2].id).not.toBe(sent[0].id);
  expect(sent[3].id).toBe(sent[2].id);
  expect(host.textContent).toContain("The call did not start. Try again in a moment.");
  expect(f.button("Call Maya")).toBeDefined();
  expect(calls).toBe(0);
});

const said = (text: string, second = 1, speaker: SpokenLine["speaker"] = "maya"): SpokenLine => ({ speaker, text, second });
const reads = () => sent.filter((b) => b.type === "read").length;
const tell = (update: object, from = worker()) => act(async () => { rooms[0].emit("DataReceived", new TextEncoder().encode(JSON.stringify({ segment: 1, ended: false, ...update })), from, undefined, "maya.call"); await new Promise((r) => setTimeout(r, 0)); });
async function onCall() {
  const f = await mount();
  await f.click("Call Maya");
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await f.click("Start the call");
  await join(rooms[0]);
  expect(host.textContent).toContain("On the call");
  sent.length = 0;
  return f;
}

it("shows only released drawings, restores the saved board on retry and starts the next call empty", async () => {
  const f = await onCall();
  const board = () => host.querySelector(".maya-board")?.outerHTML;
  const shown = () => host.firstElementChild?.getAttribute("data-shown");
  const draw = async (room: TestRoom) => {
    const transport = boardRpcTransport({ performRpc: ({ payload }) => room.board!({ callerIdentity: worker().identity, payload }) }, "child", () => crypto.randomUUID());
    const sender = createBoardSender({ sessionId: lastId, senderId: worker().identity, transport });
    const batch = { transactionId: "first", commands: [{ op: "write", id: "sum", text: "27", place: { region: "main" } }] };
    const scope = { utteranceId: "question", generation: 1 };
    await act(async () => {
      expect(await sender.connect()).toEqual({ ok: true });
      expect(await sender.send({ transactionId: "invalid", commands: [] }, { scope })).toMatchObject({ ok: false, code: "refused" });
      expect(await sender.send({ ...batch, transactionId: "skip" }, { scope })).toMatchObject({ state: "accepted" });
      await sender.interrupt(scope);
      expect(await sender.sync()).toBe(true);
      expect(await sender.send(batch, { scope: { ...scope, generation: 2 } })).toMatchObject({ state: "accepted" });
    });
    expect(board()).toBeUndefined();
    await act(async () => {
      expect(await sender.release("first", { ...scope, generation: 2 })).toMatchObject({ state: "shown" });
      await sender.sync();
    });
    expect(shown()).toBe("0");
    expect(board()).toContain("<path");
    return sender;
  };
  const sender = await draw(rooms[0]);
  const first = board();
  await act(async () => { expect(await sender.connect()).toEqual({ ok: true }); });
  expect(shown()).toBe("1");
  expect(board()).toEqual(first);
  await act(async () => rooms[0].emit("Disconnected"));
  const key = `unica-voice-board:${lastId}`;
  sessionStorage.setItem(key, sessionStorage.getItem(key)!.replace('"text":"27"', '"text":"82"'));
  answer = () => ({ call: call(), usage: USAGE, ticket: { url: "ws://fake", token: "t", room: "r", identity: "child", expiresAt: "x" } });
  await f.click("Try again");
  await join(rooms[1]);
  expect(shown()).toBe("1");
  expect(board()).toContain("<path");
  expect(board()).not.toEqual(first);
  await act(async () => rooms[1].emit("Disconnected"));
  await f.click("Stop the call");
  await f.click("Call Maya");
  await f.click("Start the call");
  await join(rooms[2]);
  await draw(rooms[2]);
  expect(board()).toEqual(first);
});

it("shows the words Maya's worker sends at once, without asking the website for the call", async () => {
  await onCall();
  const lines = [said("Hi Leah, what have you tried?"), said("I got 56.", 4, "child"), said("How did you add the ones?", 6)];
  await tell({ revision: 5, more: newLines([], lines.slice(0, 1)) });
  await tell({ revision: 6, more: newLines(lines.slice(0, 1), lines) });
  expect(host.textContent).toContain("Hi Leah, what have you tried?");
  expect(host.textContent).toContain("I got 56.");
  expect(host.textContent).toContain("How did you add the ones?");
  await tell({ revision: 7, more: newLines(lines, [...lines.slice(0, 2), said("How did you add?", 6)]) });
  expect(host.textContent).not.toContain("the ones?");
  expect(reads()).toBe(0);
});

it("reads the call when the words do not fit what the page holds, or came without words, and keeps newer words over an older read", async () => {
  await onCall();
  const lines = [said("Hi Leah."), said("Um.", 3, "child"), said("Take your time.", 5)];
  answer = () => ({ call: call({ started: true, revision: 9, transcript: lines }), usage: USAGE });
  await tell({ revision: 9, more: newLines(lines.slice(0, 2), lines) });
  expect(reads()).toBe(1);
  expect(host.textContent).toContain("Take your time.");
  const next = [...lines, said("What is seven plus nine?", 9)];
  await tell({ revision: 10, more: newLines(lines, next) });
  expect(reads()).toBe(1);
  await tell({ revision: 11 });
  expect(reads()).toBe(2);
  expect(host.textContent).toContain("What is seven plus nine?");
  await tell({ revision: 12, more: { from: 0, lines: [{ speaker: "note", text: "secret", second: 1 }], sum: 1 } });
  expect(reads()).toBe(3);
  expect(host.textContent).not.toContain("secret");
});

it("does not go back to older words that arrive after a newer read", async () => {
  await onCall();
  const old = [said("Hi Leah.")], lines = [...old, said("I got 66.", 3, "child")];
  answer = () => ({ call: call({ started: true, revision: 9, transcript: lines }), usage: USAGE });
  await tell({ revision: 9 });
  expect(reads()).toBe(1);
  await tell({ revision: 8, more: newLines([], old) });
  expect(host.textContent).toContain("I got 66.");
  const next = [...lines, said("Yes, 66.", 6)];
  await tell({ revision: 10, more: newLines(lines, next) });
  expect(host.textContent).toContain("Yes, 66.");
  expect(reads()).toBe(1);
});

it("takes no words from a worker that no longer has the call", async () => {
  await onCall();
  await tell({ revision: 5, more: newLines([], [said("From another worker.")]) }, { ...worker(), identity: "maya-0" });
  await tell({ revision: 5, segment: 0, more: newLines([], [said("From an older worker.")]) });
  expect(host.textContent).not.toContain("From an");
});

it("stops asking the website every few seconds while words arrive, and asks again when they stop", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  try {
    await onCall();
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await pass(8_000);
    expect(reads()).toBe(1);
    let lines: SpokenLine[] = [];
    answer = () => ({ call: call({ started: true, revision: 50, transcript: lines }), usage: USAGE });
    for (let i = 0; i < 6; i++) {
      const next = [...lines, said(`Line ${i}.`, i)];
      await tell({ revision: 10 + i, more: newLines(lines, next) });
      lines = next;
      await pass(10_000);
    }
    expect(host.textContent).toContain("Line 5.");
    expect(reads()).toBe(1);
    await pass(32_000);
    expect(reads()).toBe(2);
    await pass(16_000);
    expect(reads()).toBe(2);
  } finally { vi.useRealTimers(); }
});
