import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { WebSocket } from "ws";
import { scenarios } from "./scenarios";
import { problems, type Notice, type Problem } from "./shared";
import { distribution, LessonPlayout, LessonTiming, SpeechPriority } from "./timing";

const rate = 24000;
const frameSize = 480;
const settleMs = 1000;
const run = promisify(execFile);
export type Scenario = (typeof scenarios)[number];
type Speak = (line: string) => Promise<Int16Array>;
type Turn = { line: string; criterion: string; heard: string; reply: string; firstSoundMs?: number; choseMs?: number; mixed?: true };
export type CallResult = {
  scenario: string;
  turns: Turn[];
  openingMs?: number;
  stops: number[];
  gaps: number[];
  sol: number[];
  notes: string[];
  log: [number, string, string][];
  error?: string;
};
export const listening: Scenario = { name: "Listen first", setup: "52 − 28 · Stay silent", turns: [] };

export async function sayLine(line: string, voice = "Samantha") {
  const dir = await mkdtemp(join(tmpdir(), "maya-bench-"));
  try {
    const file = join(dir, "line.wav");
    await run("say", ["-v", voice, "-o", file, "--data-format=LEI16@" + rate, line.replace("…", " [[slnc 900]] ")]);
    const wav = await readFile(file);
    const at = wav.indexOf("data");
    if (at < 0) throw Error("say did not write audio");
    const bytes = wav.subarray(at + 8, at + 8 + wav.readUInt32LE(at + 4));
    return new Int16Array(new Uint8Array(bytes.subarray(0, bytes.length & ~1)).buffer);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function trimEnd(pcm: Int16Array) {
  let end = pcm.length;
  while (end > 0 && Math.abs(pcm[end - 1]) <= 450) end--;
  return pcm.subarray(0, end);
}

export async function runCall(port: number, scenario: Scenario, speak: Speak, patienceMs = 8000): Promise<CallResult> {
  const lines = (await Promise.all(scenario.turns.map((turn) => speak(turn.line)))).map(trimEnd);
  const problem = (Object.keys(problems) as Problem[]).find((p) => scenario.setup.startsWith(problems[p].label));
  if (!problem) throw Error("Unknown question in " + scenario.name);
  const origin = "http://127.0.0.1:" + port;
  const socket = new WebSocket(origin.replace("http", "ws") + "/call", { origin });
  const result: CallResult = { scenario: scenario.name, turns: [], stops: [], gaps: [], sol: [], notes: [], log: [] };
  const timing = new LessonTiming();
  const priority = new SpeechPriority();
  let playout = new LessonPlayout();
  let next = 0;
  let lastSound = -Infinity;
  let firstSound: number | undefined;
  let ready = false;
  let revision = 0;
  let spoken: Int16Array | undefined;
  let offset = 0;
  let turn: Turn | undefined;
  let previous: Turn | undefined;
  let lineEnd = 0;
  const overlap = () => {
    if (turn) turn.mixed = true;
    if (previous) previous.mixed = true;
  };
  const pace: { timer?: ReturnType<typeof setInterval> } = {};
  const began = performance.now();
  const now = () => performance.now() - began;
  const loud = (pcm: Int16Array) => pcm.some((v) => Math.abs(v) > 300);
  const until = async (test: () => boolean, ms: number) => {
    const deadline = now() + ms;
    while (!test() && now() < deadline && !result.error) await new Promise((done) => setTimeout(done, 10));
    return test();
  };
  socket.on("error", (e) => (result.error ??= e.message));
  socket.on("close", () => (result.error ??= "The lab closed the call"));
  socket.on("message", (raw: Buffer, binary) => {
    if (binary) {
      const pcm = new Int16Array(new Uint8Array(raw.subarray(4)).buffer);
      if (spoken && loud(pcm)) overlap();
      if (priority.yielding) return;
      const frame = playout.schedule(pcm, raw.readUInt32LE(0), now() / 1000, next);
      if (!frame) return;
      const start = frame.start * 1000;
      timing.audio("maya", frame.pcm, raw.readUInt32LE(0), start, start - now());
      if (frame.gapMs) result.gaps.push(frame.gapMs);
      next = frame.start + frame.pcm.length / raw.readUInt32LE(0);
      if (loud(frame.pcm)) {
        if (!spoken) firstSound ??= start;
        lastSound = next * 1000;
      }
      return;
    }
    const { type, text } = JSON.parse(raw.toString()) as Notice;
    if (type !== "ready" && type !== "board") result.log.push([Math.round(now()), type, text]);
    if (type === "ready") {
      revision = JSON.parse(text).revision ?? 0;
      ready = true;
    } else if (type === "board") revision = JSON.parse(text).revision;
    else if (type === "error") result.error ??= text;
    else if (type === "reasoned") result.sol.push(Number(text));
    else if (type === "reasoningFailed") result.notes.push("Sol unfinished");
    else if (type === "timing" || type === "visual") {
      result.notes.push(text);
      const chose = text.match(/^Maya chose to speak after (-?\d+) ms$/);
      if (chose && turn) turn.choseMs = Number(chose[1]);
    }
    else if (type === "you" && turn) turn.heard = (turn.heard + " " + text).trim();
    else if ((type === "delta" || type === "maya") && turn) {
      if (spoken) overlap();
      turn.reply += text;
    }
  });
  const finished = () => now() - lastSound > 2500;
  try {
    if (!(await until(() => socket.readyState === WebSocket.OPEN, 5000))) throw Error(result.error ?? "No connection");
    socket.send(JSON.stringify({ lesson: true, trial: "sol", style: "adaptive", problem, creditsChecked: true }));
    if (!(await until(() => ready, 20000))) throw Error(result.error ?? "The call never became ready");
    const opened = now();
    let sent = 0;
    let beat = now();
    pace.timer = setInterval(() => {
      const paused = now() - beat;
      beat = now();
      if (paused > 400) result.error ??= "The computer paused for " + Math.round(paused) + " ms, so this call is void";
      while (opened + sent * 20 <= now() && socket.readyState === WebSocket.OPEN) {
        const frame = new Int16Array(frameSize);
        if (spoken) {
          frame.set(spoken.subarray(offset, offset + frameSize));
          offset += frameSize;
          if (offset >= spoken.length) {
            result.log.push([Math.round(now()), "line", turn?.line ?? ""]);
            lineEnd = opened + sent * 20 + (spoken.length % frameSize || frameSize) / 24;
            spoken = undefined;
          }
        }
        timing.audio("mic", frame, rate, opened + sent * 20);
        if (priority.frame(frame, rate) === 0 && next * 1000 > now()) {
          timing.cut(now());
          playout = new LessonPlayout();
          next = 0;
          lastSound = Math.min(lastSound, now());
        }
        socket.send(frame);
        sent++;
      }
    }, 5);
    if (!lines.length) {
      await until(() => firstSound !== undefined, patienceMs);
      if (firstSound !== undefined) result.openingMs = Math.round(firstSound - opened);
      await until(finished, 6000);
    }
    if (scenario.trade) {
      socket.send(JSON.stringify({ kind: "move", revision, action: { kind: "trade" } }));
      await until(() => now() - opened > 1500 && finished(), 10000);
    }
    await until(() => now() - opened > settleMs, settleMs + 1000);
    for (const [i, pcm] of lines.entries()) {
      previous = turn;
      turn = { line: scenario.turns[i].line, criterion: scenario.turns[i].criterion, heard: "", reply: "" };
      result.turns.push(turn);
      if (previous && (scenario.interrupt || next * 1000 > now() || (previous.reply && !previous.heard))) overlap();
      firstSound = undefined;
      offset = 0;
      spoken = pcm;
      await until(() => !spoken, pcm.length / (rate / 1000) + 2000);
      const answered = await until(() => firstSound !== undefined && now() > firstSound, patienceMs);
      if (answered && !turn.mixed) turn.firstSoundMs = Math.round(firstSound! - lineEnd);
      if (scenario.interrupt && i + 1 < lines.length && answered)
        await until(() => now() > firstSound! + 700 && next * 1000 > now(), 8000);
      else if (answered) await until(finished, 25000);
    }
  } catch (e) {
    result.error ??= e instanceof Error ? e.message : String(e);
  } finally {
    clearInterval(pace.timer);
    socket.removeAllListeners("close");
    if (socket.readyState === WebSocket.OPEN) {
      const closed = once(socket, "close");
      socket.close();
      await closed;
    }
  }
  const report = timing.report(now());
  result.stops = report.interruptions.map((i) => i.stopMs);
  return result;
}

const opener = /^\W*(?:'?kay|okay|ok|great question|good job|nice job|awesome)\b/i;
export function summarizeCalls(calls: CallResult[]) {
  const turns = calls.flatMap((call) => call.turns);
  const sentences = (text: string) =>
    text
      .toLowerCase()
      .split(/[.!?]+/)
      .map((s) => s.trim())
      .filter((s) => s.split(" ").length > 3);
  const repeated = calls.flatMap((call) =>
    call.turns.filter((turn, i) => {
      const earlier = new Set(call.turns.slice(0, i).flatMap((t) => sentences(t.reply)));
      return sentences(turn.reply).some((s) => earlier.has(s));
    }),
  );
  return {
    calls: calls.length,
    failed: calls.filter((call) => call.error).map((call) => call.scenario + ": " + call.error),
    turns: turns.length,
    unanswered: turns.filter((turn) => !turn.reply.trim()).length,
    firstSound: distribution(turns.flatMap((t) => (t.firstSoundMs === undefined ? [] : [t.firstSoundMs]))),
    choseToSpeak: distribution(turns.flatMap((t) => (t.choseMs === undefined || t.mixed ? [] : [t.choseMs]))),
    stop: distribution(calls.flatMap((call) => call.stops)),
    sol: distribution(calls.flatMap((call) => call.sol)),
    mixed: turns.filter((turn) => turn.mixed).length,
    stockOpeners: turns.filter((turn) => opener.test(turn.reply)).length,
    repeatedSentences: repeated.length,
    solVisuals: calls.flatMap((call) => call.notes).filter((note) => note.startsWith("Sol visual ·")).length,
    solMissed: calls.flatMap((call) => call.notes).filter((note) => /^Sol (?:visual )?un/.test(note)).length,
    gaps: distribution(calls.flatMap((call) => call.gaps)),
  };
}

export function sheet(label: string, calls: CallResult[]) {
  return [
    "# Maya benchmark · " + label,
    "",
    "Synthetic adult speech over loopback. First sound includes acknowledgments, excludes the speaker and room, and does not prove a useful reply. Grade teaching separately.",
    "",
    "```json",
    JSON.stringify(summarizeCalls(calls), null, 2),
    "```",
    ...calls.flatMap((call) => [
      "",
      "## " + call.scenario + (call.error ? " · " + call.error : ""),
      ...(call.openingMs === undefined ? [] : ["", "Spoke after " + call.openingMs + " ms of silence."]),
      ...call.turns.flatMap((turn) => [
        "",
        "- Learner: " + turn.line,
        "- Heard: " + (turn.heard || "nothing"),
        "- Maya (" + (turn.firstSoundMs ?? "no matched") + " ms): " + (turn.reply.trim() || "no reply"),
        ...(turn.mixed ? ["- Check by ear: speech overlapped here, so words may sit under the wrong line."] : []),
        "- Look for: " + turn.criterion,
      ]),
    ]),
    "",
  ].join("\n");
}

export async function bench(ports: number[], label: string, out: string, only?: string, speak: Speak = sayLine) {
  const queue = [listening, ...scenarios].filter((s) => !only || s.name.toLowerCase().includes(only.toLowerCase()));
  const calls: CallResult[] = [];
  const audio = new Map<string, Int16Array>();
  for (const { line } of queue.flatMap((s) => s.turns)) if (!audio.has(line)) audio.set(line, await speak(line));
  await Promise.all(
    ports.map(async (port) => {
      for (let scenario = queue.shift(); scenario; scenario = queue.shift())
        calls.push(await runCall(port, scenario, async (line) => audio.get(line)!));
    }),
  );
  await mkdir(out, { recursive: true });
  await writeFile(join(out, label + ".json"), JSON.stringify(calls, null, 2));
  await writeFile(join(out, label + ".md"), sheet(label, calls));
  return summarizeCalls(calls);
}
