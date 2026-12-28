#!/usr/bin/env node
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function readNumbers(reports, seen) {
  const wanted = {
    "media-source": ["totalAudioEnergy", "totalSamplesDuration"],
    "outbound-rtp": ["packetsSent"],
    "remote-inbound-rtp": ["packetsLost", "roundTripTimeMeasurements"],
    "inbound-rtp": ["packetsReceived", "concealedSamples", "silentConcealedSamples", "totalSamplesReceived", "jitterBufferDelay", "jitterBufferEmittedCount"],
    "media-playout": ["totalPlayoutDelay", "totalSamplesCount", "synthesizedSamplesDuration", "totalSamplesDuration"],
  };
  const tracks = {};
  reports.forEach((report, line) => {
    const stats = report ? [...report.values()] : [];
    const receives = stats.some((stat) => stat.type === "inbound-rtp" && stat.kind === "audio");
    for (const stat of stats) {
      if (!wanted[stat.type] || stat.kind !== "audio" || (stat.type === "media-playout" && !receives)) continue;
      const key = `${line}:${stat.id}`;
      if (!seen.has(key)) seen.set(key, seen.size + 1);
      const numbers = wanted[stat.type].map((name) => [name, Number.isFinite(stat[name]) ? stat[name] : null]);
      (tracks[stat.type] ??= {})[seen.get(key)] = Object.fromEntries(numbers);
    }
  });
  return Object.fromEntries(Object.entries(tracks).map(([type, found]) => {
    const track = Math.max(...Object.keys(found));
    const { [track]: numbers, ...others } = found;
    return [type, { track, others: JSON.stringify(others), ...numbers }];
  }));
}

export function judge(before, after, talker, earlier) {
  const seconds = (after.at - before.at) / 1000;
  const known = (...values) => values.every(Number.isFinite);
  const falls = ([name, value]) => value < 0 && name !== "packetsLost";
  const most = {
    "media-source": [["totalAudioEnergy", "totalSamplesDuration", 1]],
    "inbound-rtp": [["concealedSamples", "totalSamplesReceived", 1], ["silentConcealedSamples", "concealedSamples", 1], ["jitterBufferDelay", "jitterBufferEmittedCount", 10]],
    "media-playout": [["synthesizedSamplesDuration", "totalSamplesDuration", 1], ["totalPlayoutDelay", "totalSamplesCount", 10]],
  };
  const between = (type) => {
    const [a, b] = [before.stats[type], after.stats[type]];
    if (!a && !b) return { problem: "this browser did not report it" };
    if (!a || !b) return { problem: "the track started or went away" };
    if (!known(seconds) || seconds <= 0) return { problem: "the clock did not move forward" };
    const change = {};
    for (const name of Object.keys(a)) if (known(a[name], b[name])) change[name] = b[name] - a[name];
    if (change.track || Object.entries(change).some(falls)) return { problem: "the track restarted" };
    if (a.others !== b.others || b.others?.includes("null")) return { problem: "more than one track may be active" };
    const tooMuch = (numbers) => most[type]?.some(([part, whole, limit]) => known(numbers[part], numbers[whole]) && numbers[part] > numbers[whole] * limit * 1.000001);
    if ([a, b, change].some(tooMuch) || change.totalSamplesDuration > seconds * 1.2 || Object.entries(a).some(falls)) return { problem: "the numbers do not add up" };
    return change;
  };
  const say = (state, detail) => ({ state, detail });
  const percent = (part) => `${(part * 100).toFixed(1)}%`;
  const moved = before.routeChanges !== after.routeChanges;
  const changedRoute = say("unknown", "a device was added or removed");

  const microphone = (() => {
    if (moved) return changedRoute;
    const mic = between("media-source");
    if (mic.problem) return say("unknown", mic.problem);
    if (!known(mic.totalSamplesDuration)) return say("unknown", "this browser did not report it");
    if (mic.totalSamplesDuration < seconds * 0.8) return say("dropped", `sound for ${mic.totalSamplesDuration.toFixed(1)} of ${seconds.toFixed(1)} seconds, or it is muted`);
    if (talker !== "me") return say("unknown", "you were not talking");
    if (!known(mic.totalAudioEnergy)) return say("unknown", "this browser did not report it");
    const level = Math.sqrt(mic.totalAudioEnergy / mic.totalSamplesDuration);
    if (level < 0.0001) return say("dropped", "pure silence while you talked, or it is muted");
    return say(level < 0.01 ? "soft" : "ok", `level ${level.toFixed(4)}`);
  })();

  const sending = (() => {
    const out = between("outbound-rtp");
    const back = between("remote-inbound-rtp");
    const [older, old] = [earlier, before].map((sample) => sample?.stats["remote-inbound-rtp"]);
    const missedBefore = older && older.track === old?.track && older.roundTripTimeMeasurements === old.roundTripTimeMeasurements;
    if (out.problem || !known(out.packetsSent)) return say("unknown", out.problem ?? "this browser did not report it");
    if (out.packetsSent === 0 && ["ok", "soft"].includes(microphone.state)) return say("stopped", "the browser has microphone sound but sent none");
    if (out.packetsSent < 50) return say("unknown", "too little sound was sent");
    if (back.problem) return say("unknown", back.problem);
    if (!known(back.packetsLost, back.roundTripTimeMeasurements)) return say("unknown", "this browser did not report it");
    if (back.roundTripTimeMeasurements === 0) return say("unknown", "no report came back in this part");
    if (missedBefore) return say("unknown", "the part before had no report, so the loss covers more than this part");
    const lost = back.packetsLost / out.packetsSent;
    const lostMoreThanSent = [before, after].some(({ stats }) => stats["remote-inbound-rtp"].packetsLost > stats["outbound-rtp"].packetsSent);
    if (lostMoreThanSent || Math.abs(lost) > 1 || lost <= -0.05) return say("unknown", "the numbers do not add up");
    return say(lost >= 0.05 ? "choppy" : "ok", `${percent(Math.max(0, lost))} lost`);
  })();

  const maya = between("inbound-rtp");
  const quiet = maya.problem ?? (!known(maya.packetsReceived) ? "this browser did not report it" : maya.packetsReceived < 50 ? "too little sound came, so Maya was quiet or the line stopped" : null);

  const receiving = (() => {
    if (quiet) return say("unknown", quiet);
    if (!known(maya.concealedSamples, maya.silentConcealedSamples, maya.totalSamplesReceived) || !maya.totalSamplesReceived) return say("unknown", "this browser did not report it");
    const patched = (maya.concealedSamples - maya.silentConcealedSamples) / maya.totalSamplesReceived;
    return say(patched >= 0.03 ? "choppy" : "ok", `${percent(patched)} filled in`);
  })();

  const playback = (() => {
    if (moved) return changedRoute;
    if (quiet) return say("unknown", quiet);
    const out = between("media-playout");
    const waiting = maya.jitterBufferDelay / maya.jitterBufferEmittedCount * 1000;
    const device = out.totalPlayoutDelay / out.totalSamplesCount * 1000;
    const gaps = out.synthesizedSamplesDuration / out.totalSamplesDuration;
    const ms = (value) => known(value) ? `${Math.round(value)} ms` : "not known";
    const detail = `${ms(waiting)} waiting for the line, ${ms(device)} in the device`;
    if (gaps >= 0.03) return say("gaps", `${percent(gaps)} of playback was filler`);
    if ((waiting || 0) + (device || 0) >= 300) return say("delayed", detail);
    if (!known(waiting, device, gaps)) return say("unknown", out.problem ?? (known(gaps) ? detail : `${detail}, filler not known`));
    return say("ok", detail);
  })();

  return { microphone, sending, receiving, playback };
}

function install(readNumbers, judge) {
  const help = 'Use audioCheck("speakers", "me"). First: speakers, wired or bluetooth. Second: who talks, me or maya.';
  if (globalThis.audioCheck) return `Already on. ${help}`;
  const lines = [];
  const seen = new Map();
  let routeChanges = 0;
  const original = RTCPeerConnection.prototype.setLocalDescription;
  RTCPeerConnection.prototype.setLocalDescription = function (...args) {
    if (!lines.includes(this)) lines.push(this);
    return original.apply(this, args);
  };
  navigator.mediaDevices?.addEventListener("devicechange", () => { routeChanges++; });
  const sample = async () => {
    const reports = await Promise.all(lines.map((line) => line.connectionState === "closed" ? null : line.getStats().catch(() => null)));
    return { at: performance.now(), routeChanges, stats: readNumbers(reports, seen) };
  };
  globalThis.audioCheck = async (route, talker) => {
    if (!["speakers", "wired", "bluetooth"].includes(route) || !["me", "maya"].includes(talker)) return help;
    if (!lines.some((line) => line.connectionState !== "closed")) return "No call found. If Call Maya was pressed before this was pasted, end that try, reload and paste this again before you press it.";
    const rows = [`${route}, ${talker} talking`];
    let earlier;
    let before = await sample();
    const first = before.at;
    const time = ({ at }) => Number(((at - first) / 1000).toFixed(1));
    for (let part = 1; part <= 4; part++) {
      await new Promise((done) => setTimeout(done, 5000));
      const after = await sample();
      rows.push(`${time(before)}-${time(after)} s`);
      for (const [name, { state, detail }] of Object.entries(judge(before, after, talker, earlier))) rows.push(`  ${name}: ${state} (${detail})`);
      earlier = before;
      before = after;
    }
    return rows.join("\n");
  };
  return `Ready. This only means the check is on. Now press Call Maya, then Start the call. ${help}`;
}

export const snippet = `(${install})(${readNumbers}, ${judge})`;

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) console.log(snippet);
