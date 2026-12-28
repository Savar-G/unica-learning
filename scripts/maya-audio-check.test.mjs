import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { judge, readNumbers, snippet } from "./maya-audio-check.mjs";

const start = () => ({
  at: 0,
  routeChanges: 0,
  stats: {
    "media-source": { track: 1, totalAudioEnergy: 1, totalSamplesDuration: 10 },
    "outbound-rtp": { track: 2, packetsSent: 500 },
    "remote-inbound-rtp": { track: 3, packetsLost: 4, roundTripTimeMeasurements: 10 },
    "inbound-rtp": { track: 4, packetsReceived: 500, concealedSamples: 200, silentConcealedSamples: 100, totalSamplesReceived: 480_000, jitterBufferDelay: 24_000, jitterBufferEmittedCount: 480_000 },
    "media-playout": { track: 5, totalPlayoutDelay: 9600, totalSamplesCount: 480_000, synthesizedSamplesDuration: 0, totalSamplesDuration: 10 },
  },
});

const FIVE_GOOD_SECONDS = {
  "media-source": { totalAudioEnergy: 0.05, totalSamplesDuration: 5 },
  "outbound-rtp": { packetsSent: 250 },
  "remote-inbound-rtp": { packetsLost: 0, roundTripTimeMeasurements: 5 },
  "inbound-rtp": { packetsReceived: 250, concealedSamples: 0, silentConcealedSamples: 0, totalSamplesReceived: 240_000, jitterBufferDelay: 14_400, jitterBufferEmittedCount: 240_000 },
  "media-playout": { totalPlayoutDelay: 4800, totalSamplesCount: 240_000, synthesizedSamplesDuration: 0, totalSamplesDuration: 5 },
};

function after(changes = {}) {
  const next = start();
  next.at = 5000;
  for (const [type, good] of Object.entries(FIVE_GOOD_SECONDS)) {
    for (const [name, added] of Object.entries({ ...good, ...changes[type] })) next.stats[type][name] += added;
  }
  return next;
}

const states = (next, talker = "me", before = start()) => Object.fromEntries(Object.entries(judge(before, next, talker)).map(([name, line]) => [name, line.state]));
const GOOD = { microphone: "ok", sending: "ok", receiving: "ok", playback: "ok" };

test("each fault shows on its own line and leaves the others alone", () => {
  assert.deepEqual(states(after()), GOOD);
  const faults = [
    [{ "media-source": { totalAudioEnergy: 0 } }, { microphone: "dropped" }],
    [{ "media-source": { totalSamplesDuration: 1 } }, { microphone: "dropped" }],
    [{ "remote-inbound-rtp": { packetsLost: 25 } }, { sending: "choppy" }],
    [{ "outbound-rtp": { packetsSent: 0 } }, { sending: "stopped" }],
    [{ "inbound-rtp": { concealedSamples: 24_000 } }, { receiving: "choppy" }],
    [{ "inbound-rtp": { jitterBufferDelay: 72_000 } }, { playback: "delayed" }],
    [{ "media-playout": { totalPlayoutDelay: 60_000 } }, { playback: "delayed" }],
    [{ "media-playout": { synthesizedSamplesDuration: 0.5 } }, { playback: "gaps" }],
  ];
  for (const [change, expected] of faults) assert.deepEqual(states(after(change)), { ...GOOD, ...expected });
});

test("soft speech is not a dropped microphone, and silence counts only while the operator talks", () => {
  assert.equal(states(after({ "media-source": { totalAudioEnergy: 5 * 0.003 ** 2 } })).microphone, "soft");
  const silent = after({ "media-source": { totalAudioEnergy: 0 } });
  assert.equal(states(silent, "maya").microphone, "unknown");
  assert.equal(states(after({ "media-source": { totalSamplesDuration: 0, totalAudioEnergy: 0 } }), "maya").microphone, "dropped");
});

test("Maya's natural silence is not a choppy line, and too little sound is unknown", () => {
  const pause = after({ "inbound-rtp": { concealedSamples: 100_000, silentConcealedSamples: 100_000 } });
  assert.equal(states(pause).receiving, "ok");
  const quiet = states(after({ "inbound-rtp": { packetsReceived: 12 }, "outbound-rtp": { packetsSent: 12 } }));
  assert.deepEqual(quiet, { microphone: "ok", sending: "unknown", receiving: "unknown", playback: "unknown" });
});

test("a missing number is unknown, never zero", () => {
  const lines = { "media-source": ["microphone"], "outbound-rtp": ["sending"], "remote-inbound-rtp": ["sending"], "inbound-rtp": ["receiving", "playback"], "media-playout": ["playback"] };
  for (const [type, affected] of Object.entries(lines)) {
    const [before, next] = [start(), after()];
    delete before.stats[type];
    delete next.stats[type];
    const expected = { ...GOOD, ...Object.fromEntries(affected.map((name) => [name, "unknown"])) };
    for (const pair of [[next, start()], [after(), before], [next, before]]) assert.deepEqual(states(pair[0], "me", pair[1]), expected);
  }
  for (const [type, fields] of Object.entries(FIVE_GOOD_SECONDS)) for (const name of Object.keys(fields)) {
    const next = after();
    delete next.stats[type][name];
    const found = states(next);
    assert.ok(lines[type].some((line) => found[line] === "unknown"), `${type} ${name}`);
  }
  const late = after({ "inbound-rtp": { jitterBufferDelay: 96_000 } });
  delete late.stats["media-playout"];
  assert.equal(states(late).playback, "delayed");
  assert.equal(states(after({ "remote-inbound-rtp": { roundTripTimeMeasurements: 0 } })).sending, "unknown");
});

test("a restarted track or a changed device is unknown, but a corrected loss count is not a restart", () => {
  const replaced = after();
  replaced.stats["media-source"].track = 9;
  assert.deepEqual(states(replaced), { ...GOOD, microphone: "unknown" });
  const restarted = after();
  restarted.stats["inbound-rtp"].packetsReceived = 60;
  assert.deepEqual(states(restarted), { ...GOOD, receiving: "unknown", playback: "unknown" });
  assert.deepEqual(states({ ...after(), routeChanges: 1 }), { ...GOOD, microphone: "unknown", playback: "unknown" });
  assert.deepEqual(states(after({ "remote-inbound-rtp": { packetsLost: -2 } })), GOOD);
});

test("numbers that cannot be true are unknown, never a fault or a broken number", () => {
  const maya = { receiving: "unknown", playback: "unknown" };
  const playback = { playback: "unknown" };
  const cases = [
    ["inbound-rtp", { packetsReceived: 100, jitterBufferEmittedCount: 0, jitterBufferDelay: 1 }, maya],
    ["inbound-rtp", { jitterBufferEmittedCount: 0, jitterBufferDelay: 0 }, playback],
    ["inbound-rtp", { jitterBufferDelay: 3e6 }, maya],
    ["inbound-rtp", { jitterBufferDelay: Infinity }, playback],
    ["inbound-rtp", { concealedSamples: 240_001 }, maya],
    ["inbound-rtp", { silentConcealedSamples: 10 }, maya],
    ["inbound-rtp", { concealedSamples: -100, silentConcealedSamples: -100 }, maya],
    ["media-playout", { synthesizedSamplesDuration: 1, totalSamplesDuration: 0 }, playback],
    ["media-playout", { totalSamplesDuration: 0 }, playback],
    ["media-playout", { synthesizedSamplesDuration: 6 }, playback],
    ["media-playout", { synthesizedSamplesDuration: NaN }, playback],
    ["media-playout", { totalSamplesCount: 0 }, playback],
    ["media-playout", { totalPlayoutDelay: 3e6 }, playback],
    ["media-source", { totalAudioEnergy: 6 }, { microphone: "unknown" }],
    ["media-source", { totalSamplesDuration: 50 }, { microphone: "unknown" }],
    ["remote-inbound-rtp", { packetsLost: 251 }, { sending: "unknown" }],
    ["remote-inbound-rtp", { packetsLost: -100 }, { sending: "unknown" }],
  ];
  for (const [type, change, expected] of cases) {
    const next = after({ [type]: change });
    const name = `${type} ${Object.entries(change)}`;
    assert.deepEqual(states(next), { ...GOOD, ...expected }, name);
    assert.doesNotMatch(JSON.stringify(judge(start(), next, "me")), /Infinity|NaN|undefined/, name);
  }
  const below = start();
  below.stats["media-source"].totalAudioEnergy = -0.05;
  assert.deepEqual(states(after(), "me", below), { ...GOOD, microphone: "unknown" });
  for (const at of [0, -5000, NaN, Infinity]) assert.deepEqual(new Set(Object.values(states({ ...after(), at }))), new Set(["unknown"]));
});

test("totals that cannot be true are unknown even when the change between them looks fine", () => {
  const maya = { receiving: "unknown", playback: "unknown" };
  const cases = [
    ["media-source", "totalAudioEnergy", 20, { microphone: "unknown" }],
    ["inbound-rtp", "concealedSamples", 800_000, maya],
    ["inbound-rtp", "silentConcealedSamples", 205, maya],
    ["inbound-rtp", "jitterBufferDelay", 8e6, maya],
    ["media-playout", "synthesizedSamplesDuration", 20, { playback: "unknown" }],
    ["media-playout", "totalPlayoutDelay", 8e6, { playback: "unknown" }],
    ["remote-inbound-rtp", "packetsLost", 800, { sending: "unknown" }],
  ];
  for (const [type, name, total, expected] of cases) {
    const [before, next] = [start(), after()];
    before.stats[type][name] = total;
    next.stats[type][name] = total + FIVE_GOOD_SECONDS[type][name];
    assert.deepEqual(states(next, "me", before), { ...GOOD, ...expected }, name);
  }
  const [before, next] = [start(), after()];
  for (const sample of [before, next]) sample.stats["media-playout"].totalSamplesCount = null;
  assert.match(judge(before, next, "me").playback.detail, /not known in the device/);
  const corrected = start();
  corrected.stats["remote-inbound-rtp"].packetsLost = -3;
  assert.deepEqual(states(after({ "remote-inbound-rtp": { packetsLost: -9 } }), "me", corrected), GOOD);
});

test("two tracks active at once are unknown, but an idle old track or a line that only sends is ignored", () => {
  const every = Object.keys(FIVE_GOOD_SECONDS);
  const line = (from, types = every) => new Map(types.map((type) => [type, { id: type, type, kind: "audio", ...from.stats[type] }]));
  const run = (first, second) => {
    const seen = new Map();
    const before = { at: 0, routeChanges: 0, stats: readNumbers(first, seen) };
    return new Set(Object.values(states({ at: 5000, routeChanges: 0, stats: readNumbers(second, seen) }, "me", before)));
  };
  const both = [line(start()), line(start())];
  assert.deepEqual(run(both, [line(start()), line(after())]), new Set(["ok"]));
  assert.deepEqual(run(both, [line(after()), line(after())]), new Set(["unknown"]));
  assert.deepEqual(run(both, [line(after()), line(start())]), new Set(["unknown"]));
  assert.deepEqual(run(both, [null, line(after())]), new Set(["unknown"]));
  const split = (from) => [line(from, every.filter((type) => type !== "inbound-rtp")), line(from, ["inbound-rtp", "media-playout"])];
  assert.deepEqual(run(split(start()), split(after())), new Set(["ok"]));
});

function openPage(numbersAt, onTime = () => {}, waits = []) {
  let now = 0;
  let deviceChange;
  class FakeLine {
    connectionState = "connected";
    setLocalDescription(value) { return value; }
    async getStats() {
      const stats = Object.entries(numbersAt(now)).map(([type, numbers]) => ({ type, kind: "audio", id: `PRIVATE-${type}`, trackIdentifier: "PRIVATE-track", ssrc: 987654321, ...numbers }));
      stats.push({ type: "remote-candidate", id: "PRIVATE-candidate", address: "192.0.2.7" });
      return new Map(stats.map((stat) => [stat.id, stat]));
    }
  }
  const page = vm.createContext({
    RTCPeerConnection: FakeLine,
    navigator: { mediaDevices: { addEventListener: (_name, listener) => { deviceChange = listener; } } },
    console: new Proxy({}, { get() { throw new Error("the check used the console"); } }),
    performance: { now: () => 70_000 + now },
    setTimeout: (done, ms) => { now += waits.shift() ?? ms; onTime(now, deviceChange); done(); },
  }, { codeGeneration: { strings: false, wasm: false } });
  return { FakeLine, run: (code) => vm.runInContext(code, page) };
}

const goodAt = (now) => Object.fromEntries(Object.entries(FIVE_GOOD_SECONDS).map(([type, good]) =>
  [type, Object.fromEntries(Object.entries(good).map(([name, added]) => [name, start().stats[type][name] + added * now / 5000]))]));

test("the pasted check runs with no console, network or storage and shows no private details", async () => {
  const { FakeLine, run } = openPage(goodAt, (now, deviceChange) => { if (now === 10_000) deviceChange(); });
  assert.throws(() => run('console.log("anything")'), /used the console/);
  assert.match(run(snippet), /^Ready\. This only means the check is on\. Now press Call Maya/);
  assert.match(run(snippet), /^Already on/);
  assert.match(await run('audioCheck("bluetooth", "me")'), /^No call found.*reload and paste this again before you press it/);
  assert.match(await run('audioCheck("My headset", "me")'), /^Use audioCheck/);
  assert.equal(new FakeLine().setLocalDescription("same"), "same");
  const text = await run('audioCheck("bluetooth", "me")');
  assert.equal(text.match(/microphone: ok/g).length, 3);
  assert.equal(text.match(/microphone: unknown \(a device was added or removed\)/g).length, 1);
  assert.equal(text.match(/sending: ok/g).length, 4);
  assert.doesNotMatch(text, /PRIVATE|987654321|192\.0/);
});

test("each part shows and is judged by the time that really passed", async () => {
  const partsAfter = async (waits) => {
    const { FakeLine, run } = openPage(goodAt, undefined, waits);
    run(snippet);
    new FakeLine().setLocalDescription();
    const text = await run('audioCheck("speakers", "me")');
    assert.equal(text.match(/: ok/g).length, 16);
    return text.match(/^\d.*/gm);
  };
  assert.deepEqual(await partsAfter([]), ["0-5 s", "5-10 s", "10-15 s", "15-20 s"]);
  assert.deepEqual(await partsAfter([13_000]), ["0-13 s", "13-18 s", "18-23 s", "23-28 s"]);
  assert.deepEqual(await partsAfter([5004, 5400]), ["0-5 s", "5-10.4 s", "10.4-15.4 s", "15.4-20.4 s"]);
});

test("the part after a missed report is unknown, because its loss covers both parts, and then readings resume", async () => {
  const sendingLines = async (sent, lost, reports, mute = false) => {
    const { FakeLine, run } = openPage((now) => {
      const part = now / 5000;
      const numbers = goodAt(now);
      numbers["outbound-rtp"].packetsSent = sent[part];
      numbers["remote-inbound-rtp"] = { packetsLost: lost[part], roundTripTimeMeasurements: reports[part] };
      if (mute) numbers["media-source"].totalSamplesDuration = 10;
      return numbers;
    });
    run(snippet);
    new FakeLine().setLocalDescription();
    const text = await run('audioCheck("wired", "me")');
    assert.equal(text.match(/(receiving|playback): ok/g).length, 8);
    assert.equal(text.match(/microphone: ok/g)?.length ?? 0, mute ? 0 : 4);
    return text.match(/(?<=sending: ).*/g);
  };
  const missed = "unknown (no report came back in this part)";
  const mixed = "unknown (the part before had no report, so the loss covers more than this part)";
  const steady = [1000, 1250, 1500, 1750, 2000];
  assert.deepEqual(await sendingLines(steady, [0, 0, 15, 15, 40], [10, 10, 14, 18, 22]), [missed, mixed, "ok (0.0% lost)", "choppy (10.0% lost)"]);
  assert.deepEqual(await sendingLines(steady, [0, 0, 0, 30, 30], [10, 10, 10, 14, 18]), [missed, missed, mixed, "ok (0.0% lost)"]);
  assert.deepEqual(await sendingLines(steady, [0, 15, 15, 15, 15], [10, 14, 18, 22, 26]), ["choppy (6.0% lost)", ...Array(3).fill("ok (0.0% lost)")]);
  const cut = [1000, 1250, 1250, 1500, 1750];
  assert.deepEqual(await sendingLines(cut, [0, 0, 0, 0, 0], [10, 10, 14, 18, 22]), [missed, "stopped (the browser has microphone sound but sent none)", "ok (0.0% lost)", "ok (0.0% lost)"]);
  assert.equal((await sendingLines(cut, [0, 0, 0, 0, 0], [10, 10, 14, 18, 22], true))[1], "unknown (too little sound was sent)");
});

test("missing filler numbers are named, and the known waits still show", () => {
  const next = after();
  delete next.stats["media-playout"].synthesizedSamplesDuration;
  assert.deepEqual(judge(start(), next, "me").playback, { state: "unknown", detail: "60 ms waiting for the line, 20 ms in the device, filler not known" });
});
