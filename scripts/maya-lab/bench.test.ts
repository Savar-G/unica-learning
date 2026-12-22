import { once } from "node:events";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { bench, listening, runCall, sheet, summarizeCalls, type Scenario } from "./bench";
import { start } from "./server";

const endpoint = vi.hoisted(() => ({ baseURL: "http://127.0.0.1:0" }));
vi.mock("./endpoint", () => endpoint);

const tone = (ms: number) => Int16Array.from({ length: 24 * ms }, (_, i) => 6000 * Math.sin(i / 8));
const speak = async () => tone(400);
const replies: (string | undefined)[] = [];
let rambleMs = 0;
const gateway = createServer((_, res) => res.writeHead(503).end());
const hub = new WebSocketServer({ server: gateway });
let lab: ReturnType<typeof start>;
let port = 0;

hub.on("connection", (ws) => {
  let loud = false;
  let quiet = 0;
  const send = (value: unknown) => ws.send(JSON.stringify(value));
  ws.on("message", (raw) => {
    const event = JSON.parse(raw.toString());
    if (event.type === "session.start") send({ type: "session.started", session: { id: "local" } });
    if (event.type !== "session.input_audio.append") return;
    const bytes = Buffer.from(event.audio, "base64");
    const active = new Int16Array(new Uint8Array(bytes).buffer).some((v) => Math.abs(v) > 1000);
    if (active) {
      loud = true;
      quiet = 0;
    } else if (loud && (quiet += bytes.length / 48) >= 400) {
      loud = false;
      send({ type: "session.input_transcript.delta", delta: "I took thirty away" });
      const reply = replies.shift();
      if (!reply) return;
      send({ type: "session.output_transcript.delta", delta: reply });
      const say = (ms: number) =>
        send({ type: "session.output_audio.delta", delta: Buffer.from(tone(ms).buffer).toString("base64") });
      if (!rambleMs) return say(1200);
      let left = rambleMs / 100;
      rambleMs = 0;
      const timer = setInterval(() => (left-- > 0 ? say(100) : clearInterval(timer)), 100);
    }
  });
});
beforeAll(async () => {
  gateway.listen(0, "127.0.0.1");
  await once(gateway, "listening");
  const address = gateway.address();
  if (!address || typeof address === "string") throw Error("No gateway");
  endpoint.baseURL = "http://127.0.0.1:" + address.port + "/v1";
  vi.stubEnv("LIVEKIT_API_KEY", "fixture");
  vi.stubEnv("LIVEKIT_API_SECRET", "fixture-only-not-a-live-key-1234567890");
  lab = start(false, "", 0);
  vi.unstubAllEnvs();
  await once(lab, "listening");
  const bound = lab.address();
  if (!bound || typeof bound === "string") throw Error("No lab");
  port = bound.port;
});
afterAll(() => {
  for (const ws of hub.clients) ws.terminate();
  hub.close();
  gateway.close();
  lab.close();
});
const scenario = (turns: number, extra: Partial<Scenario> = {}): Scenario => ({
  name: "Fixture",
  setup: "52 − 28",
  turns: Array.from({ length: turns }, () => ({ line: "Line", criterion: "Look", target: "judgment" as const })),
  ...extra,
});

it("times each reply from the end of learner speech and reports silence as unanswered", async () => {
  replies.push("Okay, thirty is a friendly number to use.", "Okay, thirty is a friendly number to use.", undefined);
  const call = await runCall(port, scenario(3), speak, 1500);
  expect(call.error).toBeUndefined();
  expect(call.turns.map((t) => t.reply)).toEqual([
    "Okay, thirty is a friendly number to use.",
    "Okay, thirty is a friendly number to use.",
    "",
  ]);
  expect(call.turns[0].heard).toBe("I took thirty away");
  for (const turn of call.turns.slice(0, 2)) {
    expect(turn.firstSoundMs).toBeGreaterThan(380);
    expect(turn.firstSoundMs).toBeLessThan(900);
  }
  expect(call.turns[2].firstSoundMs).toBeUndefined();
  expect(call.turns.some((t) => t.mixed)).toBe(false);
  expect(summarizeCalls([call])).toMatchObject({ turns: 3, unanswered: 1, stockOpeners: 2, repeatedSentences: 1 });
  expect(sheet("fixture", [call])).toContain("no reply");
}, 20000);

it("measures how fast playback stops when the learner interrupts", async () => {
  replies.push("Let me show you how trading works.", "Go ahead.");
  const call = await runCall(port, scenario(2, { interrupt: true }), speak, 1500);
  expect(call.error).toBeUndefined();
  expect(call.stops).toHaveLength(1);
  expect(call.stops[0]).toBeGreaterThanOrEqual(100);
  expect(call.stops[0]).toBeLessThan(250);
}, 20000);

it("records a silent opening and surfaces a refused call", async () => {
  const silent = await runCall(port, listening, speak, 300);
  expect(silent.turns).toEqual([]);
  expect(silent.error).toBeUndefined();
  expect((await runCall(1, scenario(1), speak, 300)).error).toBeTruthy();
}, 20000);

it("times a reply to a line the learner paused inside", async () => {
  replies.push(undefined, "Follow that correction.");
  const paused = async () => Int16Array.from([...tone(300), ...new Int16Array(24 * 600), ...tone(300)]);
  const call = await runCall(port, scenario(1), paused, 1500);
  expect(call.turns[0]).toMatchObject({ reply: "Follow that correction." });
  expect(call.turns[0].firstSoundMs).toBeGreaterThan(380);
}, 20000);

it("does not mistake an interrupted explanation that carries on for a new reply", async () => {
  rambleMs = 1500;
  replies.push("A long explanation.", undefined);
  const call = await runCall(port, scenario(2, { interrupt: true }), speak, 1500);
  expect(call.turns[0]).toMatchObject({ reply: "A long explanation.", mixed: true });
  expect(call.turns[1].firstSoundMs).toBeUndefined();
  expect(call.turns[1].mixed).toBe(true);
  expect(summarizeCalls([call])).toMatchObject({ mixed: 2, firstSound: { count: 1 } });
  expect(sheet("fixture", [call])).toContain("Check by ear");
}, 20000);

it("prepares every line before opening a call", async () => {
  const seen = hub.clients.size;
  let lines = 0;
  const flaky = async () => {
    if (++lines === 3) throw Error("No voice installed");
    return tone(100);
  };
  await expect(bench([port], "fixture", "unused", undefined, flaky)).rejects.toThrow("No voice installed");
  expect(hub.clients.size).toBe(seen);
});

it("voids a call when the computer pauses instead of blaming Maya", async () => {
  const call = runCall(port, scenario(1), speak, 1500);
  await new Promise((done) => setTimeout(done, 700));
  const until = performance.now() + 600;
  while (performance.now() < until);
  expect((await call).error).toContain("computer paused");
}, 20000);
