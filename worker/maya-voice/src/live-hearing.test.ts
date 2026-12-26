import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { initializeLogger, type tts } from "@livekit/agents";
import { AudioFrame } from "@livekit/rtc-node";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { ChildTranscript, LineWatch, Microphone, SpokenTimes, WATCH_MS } from "./live-hearing";
import { liveVoice, type LiveEars } from "./live-mouth";
import { livekitService } from "./live-service";

const RATE = 24_000;
const LOUD = 4000;
const frame = (level: number, ms = 20) => new AudioFrame(new Int16Array((RATE * ms) / 1000).fill(level), RATE, 1, (RATE * ms) / 1000);

function microphone(heardTo = -Infinity) {
  let now = 0;
  let open = false;
  const due: { at: number; run: () => void }[] = [];
  const sent: { level: number; at: number; wall: number }[] = [];
  const mic = new Microphone<AudioFrame>({
    open: () => open, send: (f) => void sent.push({ level: f.data[0], at: 0, wall: now }), sent: (at) => { sent.push({ level: -1, at, wall: now }); }, now: () => now, heardTo: () => heardTo,
    set: (ms, run) => due.push({ at: now + ms, run }),
  });
  const pass = (ms: number) => {
    for (const end = now + ms; now < end;) {
      now += 10;
      for (const x of due.splice(0)) if (x.at <= now) x.run(); else due.push(x);
    }
  };
  return {
    mic, pass, set open(on: boolean) { open = on; },
    speak: (level: number, ms: number) => { for (let i = 0; i < ms / 20; i++) { mic.push(frame(level)); pass(20); } },
    get frames() { return sent.filter((x) => x.level >= 0); },
    get times() { return sent.filter((x) => x.level < 0).map((x) => x.at); },
  };
}

describe("the child's sound while the line is not open", () => {
  it("keeps everything said while the line opens, in order, with the long silence cut", () => {
    const m = microphone();
    m.speak(LOUD, 800);
    m.speak(0, 2000);
    m.speak(LOUD + 1, 400);
    expect(m.frames).toEqual([]);
    m.open = true;
    m.pass(700);
    const levels = m.frames.map((x) => x.level);
    expect(levels.filter((x) => x === LOUD)).toHaveLength(40);
    expect(levels.filter((x) => x === 0)).toHaveLength(15);
    expect(levels.filter((x) => x === LOUD + 1)).toHaveLength(20);
    expect(levels.toSorted((a, b) => levels.indexOf(a) - levels.indexOf(b))).toEqual(levels);
  });

  it("keeps what was said just before a 20 second outage with a noisy room", () => {
    const m = microphone();
    m.open = true;
    m.speak(LOUD, 1200);
    m.speak(110, 400);
    m.open = false;
    m.speak(110, 19_600);
    const before = m.frames.length;
    m.mic.reopened(-1);
    m.open = true;
    m.pass(12_000);
    expect(m.frames.slice(before).filter((x) => x.level === LOUD)).toHaveLength(60);
  });

  it("replays exactly the last 30 seconds of loud frames and respects words heard before a second break", () => {
    const m = microphone();
    m.open = true;
    m.speak(LOUD, 20);
    m.mic.push(frame(LOUD + 1, 40));
    m.pass(40);
    m.open = false;
    m.speak(LOUD + 2, 29_960);
    m.open = true;
    m.mic.reopened(-Infinity);
    m.pass(20);
    expect(m.times.slice(2)).toEqual([20, 60]);
    expect(m.frames.slice(2).map((x) => x.level)).toEqual([LOUD + 1, LOUD + 2]);

    m.open = false;
    m.pass(20);
    m.open = true;
    m.mic.reopened(20);
    m.pass(20);
    expect(m.times.slice(4)).toEqual([60, 80, 100]);
    m.pass(10_000);
    expect(m.times.slice(4)).toEqual(Array.from({ length: 1498 }, (_, i) => 60 + i * 20));
  });

  it("sends the waiting sound at three times normal speed, then goes back to live", () => {
    const m = microphone();
    m.speak(LOUD, 3000);
    m.open = true;
    m.pass(500);
    expect(m.frames.length * 20).toBeGreaterThanOrEqual(1400);
    expect(m.frames.length * 20).toBeLessThanOrEqual(1500);
    m.pass(700);
    const before = m.frames.length;
    m.mic.push(frame(LOUD));
    expect(m.frames).toHaveLength(before + 1);
  });

  it("sends again what was said just before the line broke and never became words", () => {
    const m = microphone();
    m.open = true;
    m.speak(LOUD, 1000);
    m.speak(LOUD + 1, 1000);
    m.open = false;
    m.speak(LOUD + 2, 400);
    m.open = true;
    const before = m.frames.length;
    m.mic.reopened(1000);
    m.pass(1000);
    const again = m.frames.slice(before).map((x) => x.level);
    expect(again.filter((x) => x === LOUD)).toHaveLength(0);
    expect(again.filter((x) => x === LOUD + 1)).toHaveLength(49);
    expect(again.filter((x) => x === LOUD + 2)).toHaveLength(20);
  });

  it("keeps the last words said before a break, however long the line takes to come back", () => {
    const m = microphone();
    m.open = true;
    m.speak(LOUD, 800);
    m.open = false;
    m.pass(12_000);
    m.open = true;
    const before = m.frames.length;
    m.mic.reopened(-Infinity);
    m.pass(1000);
    expect(m.frames.slice(before)).toHaveLength(40);
  });

  it("sends the whole next sentence again when it came right after words marked late", () => {
    const m = microphone();
    m.open = true;
    m.speak(LOUD, 580);
    m.speak(0, 120);
    m.speak(LOUD + 1, 820);
    const before = m.frames.length;
    m.open = false;
    m.pass(1000);
    m.open = true;
    m.mic.reopened(1200 - 600);
    m.pass(1000);
    expect(m.frames.slice(before).filter((x) => x.level === LOUD + 1)).toHaveLength(41);
  });

  it.each([
    ["all its times", [{ delta: "Hi Maya", start_ms: 600, end_ms: 1200 }]],
    ["no start", [{ delta: "Hi Maya", end_ms: 1200 }]],
    ["no times", [{ delta: "Hi Maya" }]],
    ["a full stop with no times", [{ delta: "Hi Maya", start_ms: 600, end_ms: 1200 }, { delta: "." }]],
  ])("sends the next words again after a break when the first words came with %s", (_what, deltas) => {
    const m = microphone();
    m.open = true;
    m.speak(LOUD, 600);
    m.speak(0, 400);
    m.speak(LOUD + 1, 1000);
    let now = 0;
    const child = new ChildTranscript(new SpokenTimes(() => now), { partial: () => {}, final: () => {} });
    now = 2600;
    for (const x of deltas) child.delta(x);
    m.open = false;
    const before = m.frames.length;
    m.mic.reopened(child.heardTo);
    m.open = true;
    m.pass(2000);
    expect(m.frames.slice(before).filter((x) => x.level === LOUD + 1)).toHaveLength(50);
  });

  it("never throws away a very quiet voice as silence", () => {
    const m = microphone();
    m.speak(0, 500);
    m.speak(184, 800);
    m.open = true;
    m.pass(1000);
    expect(m.frames.filter((x) => x.level === 184)).toHaveLength(40);
  });

  it("holds at most 30 seconds and lets go of silence first", () => {
    const m = microphone();
    m.speak(LOUD, 18_000);
    m.speak(0, 300);
    m.speak(LOUD, 14_000);
    m.open = true;
    m.pass(12_000);
    expect(m.frames).toHaveLength(1500);
    expect(m.frames.every((x) => x.level === LOUD)).toBe(true);
  });
});

describe("when each word was said", () => {
  it("puts words from held sound at the time the child said them", () => {
    let now = 5000;
    const times = new SpokenTimes(() => now);
    times.open();
    for (let i = 0; i < 100; i++) { if (i % 3 === 0) now += 20; times.sent(3000 + i * 20, 20); }
    for (let i = 0; i < 50; i++) { now += 20; times.sent(now, 20); }
    expect(times.at(1000)).toBeGreaterThanOrEqual(3950);
    expect(times.at(1000)).toBeLessThanOrEqual(4050);
    expect(Math.abs(times.at(2500) - (now - 500))).toBeLessThanOrEqual(60);
  });

  it("keeps one clock for both speakers, across a reopened line and words with no time", () => {
    let now = 5000;
    const times = new SpokenTimes(() => now);
    times.open();
    expect(times.at(1200)).toBe(6200);
    now += 1500;
    times.open();
    now += 300;
    expect(times.at(null)).toBe(6800);
    expect(times.at(500)).toBe(7000);
  });

  function sentAgain() {
    let now = 0;
    const times = new SpokenTimes(() => now);
    times.open();
    now = 10_200;
    times.open();
    for (let at = 6000; at < 6600; at += 20) { if (at % 60 === 0) now += 20; times.sent(at, 20); }
    for (let i = 0; i < 200; i++) { now += 20; times.sent(now, 20); }
    return times;
  }

  it.each([420, 500, 600, 620])("keeps the time of words that were sent again after a break, marked %i ms after they ended", (lag) => {
    const partial: number[][] = [];
    const child = new ChildTranscript(sentAgain(), { partial: (_text, _id, from, to) => void partial.push([from, to]), final: () => {} });
    child.delta({ delta: "No,", start_ms: 200 + lag, end_ms: 400 + lag });
    child.delta({ delta: " 66", start_ms: 400 + lag, end_ms: 600 + lag });
    const [from, to] = partial.at(-1)!;
    expect(from).toBeGreaterThanOrEqual(5600);
    expect(from).toBeLessThanOrEqual(6400);
    expect(to).toBeGreaterThanOrEqual(6400);
    expect(to).toBeLessThanOrEqual(6620);
  });

  it("keeps things said 9 seconds apart as two lines when they are sent again without the silence", () => {
    let now = 0;
    const times = new SpokenTimes(() => now);
    now = 20_000;
    times.open();
    const kept = [...Array.from({ length: 45 }, (_, i) => 6000 + i * 20), ...Array.from({ length: 30 }, (_, i) => 15_600 + i * 20)];
    for (const [i, at] of kept.entries()) { if (i % 3 === 0) now += 20; times.sent(at, 20); }
    const lines: [string, number, number][] = [];
    const child = new ChildTranscript(times, { partial: () => {}, final: (text, _id, from, to) => void lines.push([text.trim(), from, to]) });
    child.delta({ delta: " No,", start_ms: 700, end_ms: 900 });
    child.delta({ delta: " 66.", start_ms: 900, end_ms: 1100 });
    child.delta({ delta: " Bye", start_ms: 1600, end_ms: 1800 });
    child.delta({ delta: " Maya!", start_ms: 1800, end_ms: 2000 });
    child.finish();
    expect(lines.map(([text]) => text)).toEqual(["No, 66.", "Bye Maya!"]);
    expect(lines[1][1] - lines[0][2]).toBeGreaterThan(8000);
  });

  it("puts words with no times that were sent again no later than the sound they came from", () => {
    const early: (number | undefined)[] = [];
    const child = new ChildTranscript(sentAgain(), { partial: (_text, _id, _from, _to, _piece, first) => void early.push(first), final: () => {} });
    child.delta({ delta: "No, 66" });
    expect(early).toEqual([expect.any(Number)]);
    expect(early[0]).toBeLessThanOrEqual(6600);
  });

  it.each([0, 400, 2200, 45_000])("starts the clock at the first sound when the microphone comes on %i ms after the line opens", (late) => {
    let now = 1_000_000;
    const times = new SpokenTimes(() => now);
    times.open();
    now += late;
    const first = now;
    for (let i = 0; i < 100; i++) { times.sent(now, 20); now += 20; }
    expect(Math.abs(times.at(1500) - (first + 1500))).toBeLessThanOrEqual(60);
    expect(Math.abs(times.heard(1500) - (first + 1500))).toBeLessThanOrEqual(60);
    const lines: number[][] = [];
    const child = new ChildTranscript(times, { partial: () => {}, final: (_text, _id, from, to) => void lines.push([from, to]) });
    child.delta({ delta: " Hi", start_ms: 1000, end_ms: 1200 });
    child.delta({ delta: " Maya!", start_ms: 1200, end_ms: 1400 });
    child.finish();
    expect(lines[0][0]).toBeGreaterThanOrEqual(first + 300);
    expect(lines[0][1]).toBeLessThanOrEqual(first + 1000);
    expect(child.heardTo).toBeGreaterThanOrEqual(first + 700);
  });

  it("knows how far it has heard the child when the microphone came on late, so those words are not sent again", () => {
    let now = 0;
    const times = new SpokenTimes(() => now);
    times.open();
    now = 3000;
    times.sent(3000, 1200);
    const child = new ChildTranscript(times, { partial: () => {}, final: () => {} });
    child.delta({ delta: " I got 56.", start_ms: 1100, end_ms: 1700 });
    expect(child.heardTo).toBeGreaterThan(3900);
  });

  it("puts what Maya says while words are sent again at the time she says it", () => {
    const times = sentAgain();
    expect(Math.abs(times.heard(300) - 10_300)).toBeLessThanOrEqual(60);
    expect(Math.abs(times.heard(600) - 10_400)).toBeLessThanOrEqual(60);
    expect(Math.abs(times.heard(1600) - 11_400)).toBeLessThanOrEqual(60);
  });

  it.each([["silence", 0, 18_600], ["more speech", LOUD + 1, 7200]])("still has the first words after a line ignored them and %s", (_what, level, ms) => {
    const m = microphone();
    m.open = true;
    m.speak(LOUD, 1400);
    m.speak(level, ms);
    m.speak(0, 20_000);
    const before = m.frames.length;
    m.mic.reopened(-Infinity);
    m.pass(10_000);
    expect(m.frames.slice(before).filter((x) => x.level === LOUD)).toHaveLength(70);
  });

  it("still has quiet words after a minute of silence with small noises", () => {
    const m = microphone();
    m.open = true;
    m.speak(200, 1400);
    for (let i = 0; i < 96; i++) { m.speak(60, 20); m.speak(0, 500); }
    const before = m.frames.length;
    m.mic.reopened(-Infinity);
    m.pass(12_000);
    expect(m.frames.slice(before).filter((x) => x.level === 200)).toHaveLength(70);
  });

  it("drops sound the line already heard before anything it did not", () => {
    const m = microphone(19_990);
    m.open = true;
    m.speak(LOUD, 20_000);
    m.speak(LOUD + 1, 9000);
    m.speak(0, 300);
    m.speak(LOUD + 2, 9000);
    const before = m.frames.length;
    m.mic.reopened(19_990);
    m.pass(12_000);
    const levels = m.frames.slice(before).map((x) => x.level);
    expect(levels.filter((x) => x === LOUD + 1)).toHaveLength(450);
    expect(levels.filter((x) => x === 0)).toHaveLength(15);
    expect(levels.filter((x) => x === LOUD + 2)).toHaveLength(450);
  });

  it("drops a line only when it stays silent for 4 seconds, also with no microphone", () => {
    let open = true, dropped = 0;
    const watch = new LineWatch({ open: () => open, drop: () => { dropped++; } });
    const wait = (ms: number) => { for (let i = 0; i < ms / WATCH_MS; i++) watch.tick(); };
    wait(3500);
    watch.heard();
    wait(3500);
    expect(dropped).toBe(0);
    open = false;
    wait(10_000);
    open = true;
    wait(3500);
    expect(dropped).toBe(0);
    wait(500);
    expect(dropped).toBe(1);
  });

  it("gives each thing the child said its own end, even when both come late together", () => {
    const heard: unknown[][] = [];
    const child = new ChildTranscript(new SpokenTimes(() => 0), { partial: () => {}, final: (text, _id, from, to) => void heard.push([text, from, to]) });
    child.delta({ delta: "I got 56.", start_ms: 200, end_ms: 600 });
    child.delta({ delta: "No, 66.", start_ms: 2600, end_ms: 3200 });
    child.quiet(800);
    expect(heard).toEqual([["I got 56.", -400, 0], ["No, 66.", 2000, 2600]]);
  });
});

describe("the voice kit with a pretend voice service", () => {
  let server: WebSocketServer | null = null;
  beforeAll(() => initializeLogger({ pretty: false, level: "silent" }));
  afterEach(() => { for (const c of server?.clients ?? []) c.terminate(); server?.close(); server = null; });

  async function service(options: { startAfter?: number; closing?: () => Promise<void>; onClose?: (ws: WebSocket) => void } = {}) {
    server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await once(server, "listening");
    const audio: Int16Array[] = [];
    const sockets: WebSocket[] = [];
    let starts = 0;
    server.on("connection", (ws) => {
      sockets.push(ws);
      ws.on("message", (raw) => {
        const event = JSON.parse(String(raw)) as { type: string; audio?: string };
        if (event.type === "session.start") setTimeout(() => ws.send(JSON.stringify({ type: "session.started", session: { id: `s${++starts}` } })), options.startAfter ?? 0);
        if (event.type === "session.input_audio.append") { const b = Buffer.from(event.audio!, "base64"); audio.push(new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))); }
        if (event.type === "session.close") { options.onClose?.(ws); setTimeout(() => ws.send(JSON.stringify({ type: "session.closed" })), 30); }
      });
    });
    const words: string[] = [];
    const maya: number[] = [];
    let ready = 0;
    const ears: LiveEars = {
      silent: false, modelReady: () => { ready++; }, modelFailed: () => {}, childAudio: () => {}, mayaAudio: () => true, delta: (_text, from) => void maya.push(from!),
      partial: (text) => void words.push(text), heard: () => {}, closing: options.closing ?? (async () => {}),
    };
    const keys = { apiKey: "key", apiSecret: "secret", baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` };
    const parts = liveVoice({ model: livekitService(keys).voice("marin"), instructions: "Listen.", tts: {} as tts.TTS });
    parts.listen(ears);
    const duplex = (parts.model as unknown as { session(): { pushAudio(f: AudioFrame): void; close(): Promise<void>; _configured: { set(): void } } }).session();
    duplex._configured.set();
    const loud = () => audio.reduce((ms, x) => ms + (Math.abs(x[0]) > 1000 ? (x.length * 1000) / RATE : 0), 0);
    const speak = async (level: number, ms: number) => { for (let i = 0; i < ms / 20; i++) { duplex.pushAudio(frame(level)); await new Promise((r) => setTimeout(r, 5)); } };
    const until = async (yes: () => boolean) => { for (let i = 0; i < 300 && !yes(); i++) await new Promise((r) => setTimeout(r, 10)); };
    return { duplex, mouth: parts.mouth, words, maya, sockets, loud, speak, until, get ready() { return ready; } };
  }

  it("sends what a child said while the line was opening", async () => {
    const s = await service({ startAfter: 500 });
    await s.speak(LOUD, 800);
    await s.speak(0, 600);
    await s.until(() => s.loud() >= 800);
    expect(s.loud()).toBe(800);
    await s.duplex.close();
  });

  it("sends the last words again when the line breaks before they came back", async () => {
    const s = await service();
    await s.until(() => s.ready === 1);
    await s.speak(LOUD, 400);
    await s.until(() => s.loud() >= 400);
    s.sockets[0].terminate();
    await s.speak(LOUD, 200);
    await s.until(() => s.loud() >= 1000);
    expect(s.ready).toBe(2);
    expect(s.loud()).toBe(1000);
    await s.duplex.close();
  });

  it("opens a frozen line again and sends what the child said into it", async () => {
    const s = await service();
    await s.until(() => s.ready === 1);
    const beat = setInterval(() => s.sockets[0].send(JSON.stringify({ type: "session.output_audio.delta", delta: "" })), 100);
    const talk = async (ms: number, level: number) => { const start = Date.now(); for (let i = 1; i <= ms / 20; i++) { s.duplex.pushAudio(frame(level)); await new Promise((r) => setTimeout(r, Math.max(0, start + i * 20 - Date.now()))); } };
    await talk(5000, 0);
    expect(s.ready).toBe(1);
    clearInterval(beat);
    await talk(400, LOUD);
    await talk(5000, 0);
    await s.until(() => s.ready === 2 && s.loud() >= 800);
    expect(s.ready).toBe(2);
    expect(s.loud()).toBe(800);
    await s.duplex.close();
  }, 20_000);

  it("times Maya's answer to words sent again by when she gives it", async () => {
    const s = await service();
    await s.until(() => s.ready === 1);
    await s.speak(LOUD, 1000);
    await s.until(() => s.loud() >= 1000);
    s.sockets[0].terminate();
    await s.until(() => s.ready === 2);
    const opened = Date.now();
    await s.until(() => s.loud() >= 2000);
    s.sockets[1].send(JSON.stringify({ type: "session.output_transcript.delta", delta: "Yeah.", start_ms: 600, end_ms: 800 }));
    await s.until(() => s.maya.length > 0);
    expect(s.maya).toHaveLength(1);
    expect(s.maya[0]).toBeGreaterThan(opened);
    await s.duplex.close();
  });

  it("says the line is down until the sound of a break is sent again", async () => {
    const s = await service({ startAfter: 300 });
    expect(s.mouth.down!()).toBe(true);
    await s.until(() => s.ready === 1);
    await s.until(() => !s.mouth.down!());
    expect(s.mouth.down!()).toBe(false);
    await s.speak(LOUD, 600);
    await s.until(() => s.loud() >= 600);
    s.sockets[0].terminate();
    await s.until(() => s.mouth.down!());
    const steady: number[] = [];
    while (s.loud() < 1200) {
      if (!s.mouth.down!() && !s.mouth.behind!()) steady.push(s.loud());
      await new Promise((r) => setTimeout(r, 5));
    }
    await s.until(() => !s.mouth.down!() && !s.mouth.behind!());
    expect(s.ready).toBe(2);
    expect(steady.filter((ms) => ms < 1100)).toEqual([]);
    await s.duplex.close();
  }, 20_000);

  it("still hears words that arrive while the kit closes", async () => {
    let heardOut: () => void = () => {};
    const s = await service({
      closing: () => new Promise((resolve) => { heardOut = resolve; }),
      onClose: (ws) => ws.send(JSON.stringify({ type: "session.input_transcript.delta", delta: " me", start_ms: 1000, end_ms: 1200 })),
    });
    await s.until(() => s.ready === 1);
    const closed = s.duplex.close();
    s.sockets[0].send(JSON.stringify({ type: "session.input_transcript.delta", delta: "Dad hits", start_ms: 200, end_ms: 800 }));
    await s.until(() => s.words.length > 0);
    expect(s.words).toEqual(["Dad hits"]);
    heardOut();
    await closed;
    expect(s.words).toEqual(["Dad hits", "Dad hits me"]);
  });
});
