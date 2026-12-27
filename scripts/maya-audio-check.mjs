#!/usr/bin/env node
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

function readNumbers(reports, seen) {
  const wanted = {
    "media-source": ["totalAudioEnergy", "totalSamplesDuration"],
    "outbound-rtp": ["packetsSent"],
    "remote-inbound-rtp": ["packetsLost", "roundTripTimeMeasurements"],
    "inbound-rtp": ["packetsReceived", "concealedSamples", "silentConcealedSamples", "totalSamplesReceived", "jitterBufferDelay", "jitterBufferEmittedCount"],
    "media-playout": ["totalPlayoutDelay", "totalSamplesCount", "synthesizedSamplesDuration", "totalSamplesDuration"],
  };
  const newest = {};
  reports.forEach((report, line) => report?.forEach((stat) => {
    if (!wanted[stat.type] || stat.kind !== "audio") return;
    const key = `${line}:${stat.id}`;
    if (!seen.has(key)) seen.set(key, seen.size + 1);
    const track = seen.get(key);
    if (newest[stat.type]?.track > track) return;
    newest[stat.type] = { track };
    for (const name of wanted[stat.type]) if (Number.isFinite(stat[name])) newest[stat.type][name] = stat[name];
  }));
  return newest;
}

export function judge(before, after, talker) {
  const mayFall = ["packetsLost", "concealedSamples", "silentConcealedSamples"];
  const between = (type) => {
    const [a, b] = [before.stats[type], after.stats[type]];
    if (!a && !b) return { problem: "this browser did not report it" };
    if (!a || !b) return { problem: "the track started or went away" };
    const change = {};
    for (const name of Object.keys(a)) if (name in b) change[name] = b[name] - a[name];
    if (change.track || Object.entries(change).some(([name, value]) => value < 0 && !mayFall.includes(name))) return { problem: "the track restarted" };
    for (const name of mayFall) if (name in change) change[name] = Math.max(0, change[name]);
    return change;
  };
  const say = (state, detail) => ({ state, detail });
  const known = (...values) => values.every(Number.isFinite);
  const percent = (part) => `${(part * 100).toFixed(1)}%`;
  const seconds = (after.at - before.at) / 1000;
  const moved = before.routeChanges !== after.routeChanges;
  const changedRoute = say("unknown", "a device was added or removed");

  const microphone = (() => {
    if (moved) return changedRoute;
    const mic = between("media-source");
    if (mic.problem) return say("unknown", mic.problem);
    if (!known(mic.totalSamplesDuration)) return say("unknown", "this browser did not report it");
    if (mic.totalSamplesDuration < seconds * 0.8) return say("dropped", `sound for ${mic.totalSamplesDuration.toFixed(1)} of ${seconds.toFixed(1)} seconds`);
    if (talker !== "me") return say("unknown", "you were not talking");
    if (!known(mic.totalAudioEnergy)) return say("unknown", "this browser did not report it");
    const level = Math.sqrt(mic.totalAudioEnergy / mic.totalSamplesDuration);
    if (level < 0.0001) return say("dropped", "pure silence while you talked");
    return say(level < 0.01 ? "soft" : "ok", `level ${level.toFixed(4)}`);
  })();

  const sending = (() => {
    const out = between("outbound-rtp");
    const back = between("remote-inbound-rtp");
    if (out.problem || !known(out.packetsSent)) return say("unknown", out.problem ?? "this browser did not report it");
    if (out.packetsSent === 0 && ["ok", "soft"].includes(microphone.state)) return say("stopped", "the microphone works but no sound was sent");
    if (out.packetsSent < 50) return say("unknown", "too little sound was sent");
    if (back.problem) return say("unknown", back.problem);
    if (!known(back.packetsLost, back.roundTripTimeMeasurements)) return say("unknown", "this browser did not report it");
    if (back.roundTripTimeMeasurements === 0) return say("unknown", "no report came back in this part");
    const lost = back.packetsLost / out.packetsSent;
    return say(lost >= 0.05 ? "choppy" : "ok", `${percent(lost)} lost`);
  })();

  const maya = between("inbound-rtp");
  const quiet = maya.problem ?? (!known(maya.packetsReceived) ? "this browser did not report it" : maya.packetsReceived < 50 ? "too little sound came, so Maya was quiet or the line stopped" : null);

  const receiving = (() => {
    if (quiet) return say("unknown", quiet);
    if (!known(maya.concealedSamples, maya.silentConcealedSamples, maya.totalSamplesReceived) || !maya.totalSamplesReceived) return say("unknown", "this browser did not report it");
    const patched = Math.max(0, maya.concealedSamples - maya.silentConcealedSamples) / maya.totalSamplesReceived;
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
    if (gaps >= 0.03) return say("gaps", `the device missed ${percent(gaps)}`);
    if ((waiting || 0) + (device || 0) >= 300) return say("delayed", detail);
    if (!known(waiting, device, gaps)) return say("unknown", detail);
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
    if (!lines.some((line) => line.connectionState !== "closed")) return "No call found. Reload, paste this again, then start the call.";
    const rows = [`${route}, ${talker} talking`];
    let before = await sample();
    for (let part = 1; part <= 4; part++) {
      await new Promise((done) => setTimeout(done, 5000));
      const after = await sample();
      rows.push(`${part * 5 - 5}-${part * 5} s`);
      for (const [name, { state, detail }] of Object.entries(judge(before, after, talker))) rows.push(`  ${name}: ${state} (${detail})`);
      before = after;
    }
    return rows.join("\n");
  };
  return `Ready. Start the call. ${help}`;
}

export const snippet = `(${install})(${readNumbers}, ${judge})`;

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) console.log(snippet);
