// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Desk } from "./desk";
import type { ChatUsage } from "@/lib/maya-chat";
import type { DeskVoiceCall, DeskVoiceReply, VoiceUsage } from "@/lib/maya-voice-desk";
import { newLines, type SpokenLine } from "@/lib/maya-voice-lines";
import { RECONNECT_SLOW_MS } from "./maya-voice-room";

type Participant = { identity: string; kind: number; attributes: Record<string, string> };
interface TestRoom {
  remoteParticipants: Map<string, Participant>;
  state?: string;
  emit(event: string, ...args: unknown[]): void;
  disconnect: ReturnType<typeof vi.fn>;
  localParticipant: { setMicrophoneEnabled: ReturnType<typeof vi.fn>; performRpc: ReturnType<typeof vi.fn> };
}
const lk = vi.hoisted(() => ({ rooms: [] as TestRoom[], hold: false, held: [] as Array<() => void> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("livekit-client", () => {
  class Room {
    remoteParticipants = new Map<string, Participant>();
    handlers = new Map<string, Array<(...args: unknown[]) => void>>();
    localParticipant = { registerRpcMethod: vi.fn(), setMicrophoneEnabled: vi.fn(async () => {}), performRpc: vi.fn(async () => {}), getTrackPublication: () => undefined, identity: "child" };
    constructor() { lk.rooms.push(this as never); }
    registerTextStreamHandler() {}
    on(event: string, fn: (...args: unknown[]) => void) { this.handlers.set(event, [...this.handlers.get(event) ?? [], fn]); }
    emit(event: string, ...args: unknown[]) { for (const fn of this.handlers.get(event) ?? []) fn(...args); }
    async connect() { if (lk.hold) await new Promise<void>((resolve) => lk.held.push(resolve)); }
    async startAudio() {}
    disconnect = vi.fn(async () => { this.emit("Disconnected"); });
  }
  return { Room, RoomEvent: new Proxy({}, { get: (_, key) => key }), Track: { Kind: { Audio: "audio" }, Source: { Microphone: "microphone" } }, ParticipantKind: { AGENT: 4 } };
});

const BOOK = "45100000-0000-4000-8000-000000000031";
const QUESTION = { source: "workbook", workbookId: BOOK, page: 3, question: 2 };
const VOICE: VoiceUsage = { usedSeconds: 1200, leftSeconds: 600, limitSeconds: 600, resetsAt: "2099-11-17T03:00:00.000Z", zone: "America/Vancouver" };
const chatUsage = (): ChatUsage => ({ used: 1, left: 59, resetsAt: Date.now() + 86_400_000, backAt: "tomorrow" });
const SPOKEN: SpokenLine[] = [{ speaker: "maya", text: "What is seven plus nine?", second: 1 }];
const MAYA: Participant = { identity: "maya-1", kind: 4, attributes: { "maya.segment": "1", "lk.agent.state": "listening" } };

type Body = { type: string; id: string; question?: unknown };
const voice: Body[] = [];
const chats: Body[] = [];
const server = { started: false, down: false, hang: [] as string[], held: [] as Array<() => void>, call: {} as Partial<DeskVoiceCall> };
let root: Root;
let host: HTMLDivElement;

function voiceReply(body: Body): DeskVoiceReply {
  const call: DeskVoiceCall = { id: body.id, revision: 1, ended: false, transcript: [], batches: [], hint: 0, safetyMessage: null, mode: "voice", started: server.started, status: "live", ...server.call };
  if (server.down) return { call: null, usage: null, error: "unavailable" };
  if (body.type === "cancel" && !server.started) Object.assign(call, { ended: true, status: "ended" });
  const usage = call.status === "live" ? { ...VOICE, usedSeconds: 1800, leftSeconds: 0, limitSeconds: 0 } : VOICE;
  if (body.type === "cancel") return { call, usage, ...(server.started ? { error: "already_started" } : {}) };
  return { call, usage, ...(body.type === "read" ? {} : { ticket: { url: "ws://fake", token: "t", room: "r", identity: "child", expiresAt: "x" } }) };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  localStorage.clear(); sessionStorage.clear();
  voice.length = chats.length = lk.rooms.length = lk.held.length = 0;
  lk.hold = false;
  Object.assign(server, { started: false, down: false, hang: [], held: [], call: {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("AudioContext", class {
    createAnalyser() { return { fftSize: 512, getByteTimeDomainData: (a: Uint8Array) => a.fill(128) }; }
    createMediaStreamSource() { return { connect() {} }; }
    async close() {}
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
    const body = JSON.parse(init?.body ?? "{}") as Body;
    if (url === "/api/desk/voice") {
      voice.push(body);
      if (server.hang.includes(body.type)) await new Promise<void>((resolve) => server.held.push(resolve));
      return Response.json(voiceReply(body));
    }
    if (url === "/api/desk/chat") {
      chats.push(body);
      return Response.json({ usage: chatUsage(), chat: { id: body.id, revision: 1, ended: false, transcript: [], batches: [], hint: 0, safetyMessage: null, question: body.question } });
    }
    return Response.json({});
  }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers(); vi.unstubAllGlobals();
});

const pass = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label);
const click = async (label: string) => {
  const b = button(label);
  expect(b, label).toBeDefined();
  expect(b!.disabled, label).toBe(false);
  await act(async () => b!.click());
  await pass();
};
const footer = () => host.querySelector("footer.desk-say")!;
const sent = (type: string) => voice.filter((b) => b.type === type);

async function desk(mic: "ok" | "none" = "ok") {
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => {
    if (mic === "none") throw new DOMException("no", "NotFoundError");
    return { getTracks: () => [{ stop() {} }] };
  } } });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(createElement(Desk, {
    name: "Leah", childId: "45100000-0000-4000-8000-000000000041", chatUsage: chatUsage(), voice: { usage: VOICE },
    books: [{ id: BOOK, number: 1, sent: null }], book: { id: BOOK, number: 1, sent: null },
    page: { number: 3, dayLabel: null, pages: [3] }, image: null, areas: [],
    questions: [{ number: 2, text: "47 + 19", crop: null, board: null }], picked: 2, openPicker: false, fromQr: false,
  })));
  await pass();
}
async function onCall() {
  await desk();
  return nextCall();
}
async function nextCall() {
  await click("Call Maya");
  await click("Start the call");
  const room = lk.rooms.at(-1)!;
  room.remoteParticipants.set(MAYA.identity, MAYA);
  await act(async () => room.emit("ParticipantConnected", MAYA));
  server.started = true;
  await act(async () => room.emit("DataReceived", new TextEncoder().encode(JSON.stringify({ segment: 1, revision: 2, more: newLines([], SPOKEN) })), MAYA, undefined, "maya.call"));
  expect(host.textContent).toContain("On the call");
  expect(host.textContent).toContain(SPOKEN[0].text);
  return room;
}
async function typesOnTheSameQuestion() {
  expect(footer().className).not.toContain("is-calling");
  expect(chats).toEqual([]);
  expect(host.textContent).not.toContain("Used this week");
  expect(button("Call Maya")).toBeDefined();
  await click("Chat with Maya");
  expect(chats).toEqual([{ type: "start", id: expect.any(String), question: QUESTION }]);
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Write to Maya"]')?.disabled).toBe(false);
}

it("lets a child leave a started call that cannot reconnect and type about the same question", async () => {
  const room = await onCall();
  server.down = true;
  await act(async () => room.emit("Disconnected"));
  await pass(5000);
  for (let i = 0; i < 3; i++) {
    await click("Try again");
    expect(button("Try again")).toBeDefined();
  }
  expect(footer().className).toContain("is-calling");

  await click("Stop the call");
  expect(host.textContent).toContain("The call is over.");
  expect(host.textContent).toContain(SPOKEN[0].text);
  expect(host.querySelector("#voice-board")).not.toBeNull();
  await click("Back to my page");
  await typesOnTheSameQuestion();
  expect(sent("start")).toHaveLength(1);
  expect(sent("cancel")).toHaveLength(0);
  expect(host.textContent).not.toContain(SPOKEN[0].text);
});

it.each([false, true])("closes every open room once when Maya has left, retry stuck=%s, and still shows a safety message saved late", async (stuck) => {
  const room = await onCall();
  room.remoteParticipants.clear();
  await act(async () => room.emit("ParticipantDisconnected", MAYA));
  await pass();
  expect(room.disconnect).not.toHaveBeenCalled();
  if (stuck) {
    lk.hold = true;
    await click("Try again");
    expect(host.textContent).toContain("Connecting…");
  }
  await click("Stop the call");
  expect(lk.rooms).toHaveLength(stuck ? 2 : 1);
  for (const r of lk.rooms) expect(r.disconnect).toHaveBeenCalledOnce();
  server.call = { revision: 3, ended: true, status: "ended", safetyMessage: "Talk to a grown-up you trust." };
  await pass(5000);
  expect(host.textContent).toContain("Talk to a grown-up you trust.");
  expect(sent("cancel")).toHaveLength(0);
});

it.each(["started", "started late", "offline"])("stops a call that dropped before its first words, server %s", async (answer) => {
  await desk();
  await click("Call Maya");
  await click("Start the call");
  server.hang = ["read"];
  await act(async () => lk.rooms[0].emit("Disconnected"));
  server.started = true;
  server.down = answer === "offline";
  if (answer === "started late") server.hang.push("cancel");
  await click("Stop the call");
  if (answer === "started") {
    expect(host.textContent).toContain("The call is over.");
    server.hang = [];
    server.call = { revision: 3, safetyMessage: "Talk to a grown-up you trust." };
    await pass(5000);
    expect(host.textContent).toContain("Talk to a grown-up you trust.");
    await click("Back to my page");
  } else if (answer === "started late") {
    expect(host.textContent).toContain("Hanging up…");
    await pass(5000);
    await click("Call Maya");
    await act(async () => server.held.forEach((go) => go()));
    await pass();
    expect(host.textContent).toContain("Your microphone works.");
    expect(host.textContent).not.toContain("The call is over.");
    await click("Not now");
  }
  await typesOnTheSameQuestion();
});

it("keeps the reads and the seconds of an ended call out of the next call", async () => {
  await onCall();
  await pass(590_000);
  await click("Hang up");
  server.call = { revision: 3, ended: true, status: "ended" };
  await pass(300);
  await click("Back to my page");
  server.call = {};
  await nextCall();
  expect(host.textContent).toContain("10 minutes left this week");
  server.hang = ["read"];
  await click("Hang up");
  await pass(9_800);
  expect(host.textContent).toContain("Hanging up…");
  expect(new Set(sent("read").map((b) => b.id)).size).toBe(2);
});

it("lets a child stop a call that is stuck connecting, and never opens the microphone when it connects late", async () => {
  lk.hold = true;
  await desk();
  await click("Call Maya");
  await click("Start the call");
  await pass(11_000);
  expect(host.textContent).toContain("Connecting…");
  await click("Stop the call");
  expect(sent("cancel")).toEqual([{ type: "cancel", id: sent("start")[0].id }]);
  await act(async () => lk.held.forEach((go) => go()));
  await pass();
  for (const room of lk.rooms) {
    expect(room.disconnect).toHaveBeenCalled();
    expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
  }
  await typesOnTheSameQuestion();
});

it("lets a child stop a call whose start gets no answer, and cancels the call when the answer comes late", async () => {
  server.hang = ["start"];
  await desk();
  await click("Call Maya");
  await click("Start the call");
  await pass(30_000);
  expect(host.textContent).toContain("Starting the call…");
  await click("Stop the call");
  const before = sent("cancel").length;
  await act(async () => server.held.forEach((go) => go()));
  await pass();
  expect(sent("cancel").length).toBeGreaterThan(before);
  expect(sent("start")).toHaveLength(1);
  expect(lk.rooms).toHaveLength(0);
  await typesOnTheSameQuestion();
});

it("leaves Hanging up when the saved call never answers", async () => {
  await onCall();
  server.hang = ["read"];
  await click("Hang up");
  expect(host.textContent).toContain("Hanging up…");
  await pass(10_000);
  await click("Back to my page");
  await typesOnTheSameQuestion();
});

it("goes back to typing about the same question when there is no microphone", async () => {
  await desk("none");
  await click("Call Maya");
  expect(host.textContent).toContain("We cannot find a microphone.");
  await click("Not now");
  await typesOnTheSameQuestion();
});

const status = () => host.querySelector('.desk-live-row [role="status"]')?.textContent ?? null;
const link = (room: TestRoom, state: string, event: string) => act(async () => { room.state = state; room.emit(event); });

it.each([
  ["signalReconnecting", "SignalReconnecting"],
  ["reconnecting", "Reconnecting"],
])("says a call is connecting again only once %s has lasted, then what Maya does now", async (state, event) => {
  const room = await onCall();
  await pass(60_000);
  expect(status()).toBe("Maya is listening");
  await link(room, state, event);
  await pass(RECONNECT_SLOW_MS - 1);
  expect(status()).toBe("Maya is listening");
  await pass(1);
  expect(status()).toBe("Connecting again…");
  room.remoteParticipants.set(MAYA.identity, { ...MAYA, attributes: { ...MAYA.attributes, "lk.agent.state": "speaking" } });
  await act(async () => room.emit("ParticipantAttributesChanged"));
  expect(status()).toBe("Connecting again…");
  await link(room, "connected", "Reconnected");
  expect(status()).toBe("Maya is speaking");
  await pass(RECONNECT_SLOW_MS * 2);
  expect(status()).toBe("Maya is speaking");
});

it("says nothing about quick reconnects, and does not add them up", async () => {
  const room = await onCall();
  for (let i = 0; i < 3; i++) {
    await link(room, "signalReconnecting", "SignalReconnecting");
    await pass(RECONNECT_SLOW_MS - 1);
    expect(status()).toBe("Maya is listening");
    await link(room, "connected", "Reconnected");
    await pass(100);
  }
  await pass(RECONNECT_SLOW_MS * 2);
  expect(status()).toBe("Maya is listening");
});

it("counts one long reconnect from its start when it turns into a full reconnect that takes Maya away", async () => {
  const room = await onCall();
  await link(room, "signalReconnecting", "SignalReconnecting");
  await pass(RECONNECT_SLOW_MS - 1000);
  await act(async () => {
    room.remoteParticipants.clear();
    room.emit("ParticipantDisconnected", MAYA);
    room.state = "reconnecting";
    room.emit("Reconnecting");
  });
  expect(status()).toBeNull();
  await pass(1000);
  expect(status()).toBe("Connecting again…");
  await link(room, "signalReconnecting", "SignalReconnecting");
  expect(status()).toBe("Connecting again…");
  room.remoteParticipants.set(MAYA.identity, MAYA);
  await link(room, "connected", "Reconnected");
  expect(status()).toBe("Maya is listening");
});

it.each([true, false])("drops the reconnect words when the connection closes, already shown=%s", async (shown) => {
  const room = await onCall();
  await link(room, "reconnecting", "Reconnecting");
  await pass(shown ? RECONNECT_SLOW_MS : 1000);
  await act(async () => { room.state = "disconnected"; room.emit("Disconnected"); });
  expect(host.textContent).toContain("The call was cut off. Tap Try again.");
  expect(host.textContent).not.toContain("Connecting again…");
  await click("Try again");
  const next = lk.rooms.at(-1)!;
  next.remoteParticipants.set(MAYA.identity, MAYA);
  await act(async () => next.emit("ParticipantConnected", MAYA));
  await pass(RECONNECT_SLOW_MS * 2);
  expect(status()).toBe("Maya is listening");
});

it("drops the reconnect words on Hang up, and an old room cannot bring them into the next call", async () => {
  const old = await onCall();
  await link(old, "reconnecting", "Reconnecting");
  await pass(RECONNECT_SLOW_MS);
  expect(status()).toBe("Connecting again…");
  await click("Hang up");
  expect(host.textContent).not.toContain("Connecting again…");
  await pass(5000);
  server.call = { ended: true, status: "ended" };
  await pass(10_000);
  await click("Back to my page");
  server.call = {};
  server.started = false;
  const room = await nextCall();
  expect(room).not.toBe(old);
  await link(old, "reconnecting", "Reconnecting");
  await pass(RECONNECT_SLOW_MS * 2);
  expect(status()).toBe("Maya is listening");
  await link(room, "reconnecting", "Reconnecting");
  await pass(RECONNECT_SLOW_MS);
  await link(old, "connected", "Reconnected");
  expect(status()).toBe("Connecting again…");
});
