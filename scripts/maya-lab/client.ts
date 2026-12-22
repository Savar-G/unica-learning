import { scorecard } from "./scorecard";
import { playbackReview } from "./playback-review";
import { profiles } from "./profiles";
import { setupBoard } from "./board";
import { LessonPlayout, LessonTiming, SpeechPriority } from "./timing";
import { backends, voices, isBackend, limit, problems, trials, type Notice, type Problem, type Trial } from "./shared";

const el = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const offline = document.documentElement.dataset.mode === "offline";
const start = el<HTMLButtonElement>("#start");
const mute = el<HTMLButtonElement>("#mute");
const end = el<HTMLButtonElement>("#end");
const credits = el<HTMLInputElement>("#credits");
const choices = el<HTMLFieldSetElement>("#choices");
const problem = el<HTMLSelectElement>("#problem");
const messages = el("#messages");
const state = el("#state");
const error = el("#error");
const partial = el("#partial");
const lessonMode = location.pathname === "/lesson";
const review = lessonMode ? scorecard(el("#scorecard")) : undefined;
const comparing = location.pathname === "/";
document.body.classList.toggle("lesson", lessonMode);
const versions = (lessonMode ? ["sol"] : Object.keys(comparing ? backends : voices)) as Trial[];
const selected = () => el<HTMLInputElement>("input[name=version]:checked").value as Trial;
const monitor = el("#monitor");
const timing = el<HTMLDetailsElement>("#timing");
function clearTiming() {
  review?.();
  timing.hidden = true;
  timing.open = false;
  el("#metrics").textContent = "";
  el("#playback-review").replaceChildren();
  el("#timing pre").textContent = "";
}
const switchLab = el<HTMLAnchorElement>("#switch");
const results = new Map<string, { count: number; times: number[]; failures: number }>();
const resultKey = (version: Trial) => problem.value + "." + version;
const shortName = (key: Trial) => (isBackend(key) ? backends[key].label.replace("GPT-", "") : key.toUpperCase());
document.body.classList.toggle("compare", comparing);
el("#timing-note").hidden = !comparing;
monitor.hidden = !comparing;
el("#selected").hidden = !comparing;
if (lessonMode) {
  el("label[for=problem]").textContent = "Starting problem";
  switchLab.href = "/";
  switchLab.textContent = "Compare models";
  el("h1").textContent = "Work with Maya";
  el("#subtitle").textContent =
    "Try the board on your own or start a voice lesson. Maya, your AI tutor, listens first.";
  start.textContent = offline ? "Start demo lesson" : "Start voice lesson";
  el("#demo").textContent = "Offline demo · Board and hints only. No voice or model calls.";
  el("#lesson-link").hidden = true;
  el("#board").hidden = false;
  el(".ratings").hidden = true;
  choices.hidden = true;
  el("#selected").hidden = false;
} else if (!comparing) {
  switchLab.href = "/";
  switchLab.textContent = "Compare B models";
  el("#subtitle").textContent = "Try the same problem three ways. Which feels most like learning with a person?";
}
const exercises = Object.keys(problems) as Problem[];
el("#mode").textContent = offline ? "Offline demo" : "LiveKit Inference only";
el("#demo").hidden = !offline;
if (offline && comparing) {
  el("#timing-note").textContent = "Simulated requests and timings for testing controls only. Reload to clear them.";
  el("#mode").textContent = "Offline · simulated";
}
el("#billing").hidden = offline;
for (const key of versions) {
  const { label, detail } = trials[key];
  const card = document.createElement("label");
  const title = isBackend(key)
    ? `<strong>${label}</strong><span>${detail}</span>`
    : `<strong><b>${key.toUpperCase()}</b>${label}</strong><span>${detail}</span><small>${voices[key].model} · ${voices[key].voice}</small>`;
  card.innerHTML = `<input type="radio" name="version" value="${key}">${title}`;
  card.querySelector("input")!.checked = key === (comparing || lessonMode ? "sol" : "a");
  const th = document.createElement("th");
  th.scope = "col";
  th.textContent = shortName(key);
  th.dataset.trial = key;
  el("thead tr").append(th);
  choices.append(card);
}
for (const key of exercises) problem.add(new Option(problems[key].label, key));
function hint() {
  const version = selected();
  if (lessonMode) {
    el("#selected").textContent = "Maya · Sol + Marin";
    messages.innerHTML =
      "<p>Maya listens first. Ask for a picture or work out loud. Drawings stay here. Maya notices pen activity and which dots you touch. She can’t read handwriting.</p>";
    return;
  }
  el("#selected").textContent = trials[version].label;
  for (const header of document.querySelectorAll("thead [data-trial]"))
    header.classList.toggle("chosen", header.getAttribute("data-trial") === version);
  monitor.textContent = "Ask for math help to test the selected model.";

  messages.innerHTML = `<div class="idea"><strong>Try a common mistake</strong>“${problems[problem.value as Problem].tip}”</div>
    <p>${comparing ? "Then ask Maya to explain why your method went wrong and show another way. Use the same request each time." : "Pause mid-thought, interrupt a hint or change your mind. Does Maya give you space and pick up where you left off?"}</p>`;
}
const criteria = [
  "Sound like a human tutor?",
  "Listen and wait?",
  "Explain the idea?",
  "Adapt when you got stuck?",
  "Make you want to continue?",
];
function medianMs(times: number[]) {
  if (!times.length) return "n/a";
  const sorted = [...times].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round((sorted[mid] + sorted[sorted.length - 1 - mid]) / 2) + " ms";
}
function updateResults() {
  if (!comparing) return;
  const version = selected();
  const result = results.get(resultKey(version));
  if (result) {
    const detail = result.count
      ? result.count + " completed · median " + medianMs(result.times)
      : "No completed reasoning requests";
    monitor.textContent =
      trials[version].label + " · " + detail + (result.failures ? " · " + result.failures + " unfinished" : "");
  }
  for (const key of versions) {
    const stats = results.get(resultKey(key));
    el("#calls-" + key).textContent = stats ? String(stats.count) : "·";
    el("#time-" + key).textContent = stats ? medianMs(stats.times) : "·";
  }
}
function ratings(reset = false) {
  const body = el<HTMLTableSectionElement>("tbody");
  body.replaceChildren();
  if (comparing) {
    for (const [id, title] of [
      ["calls", "Completed requests"],
      ["time", "Median time"],
    ]) {
      const row = body.insertRow();
      const th = document.createElement("th");
      th.scope = "row";
      th.textContent = title;
      row.append(th);
      for (const key of versions) row.insertCell().id = id + "-" + key;
    }
    updateResults();
  }
  criteria.forEach((question, i) => {
    const row = body.insertRow();
    const title = document.createElement("th");
    title.scope = "row";
    title.textContent = question;
    row.append(title);
    for (const key of versions) {
      const storage = (comparing ? "maya-lab.duplex.1." : "maya-lab.1.") + resultKey(key) + "." + i;
      const score = document.createElement("select");
      score.setAttribute("aria-label", shortName(key) + " · " + question);
      score.add(new Option("·", ""));
      for (let n = 1; n <= 5; n++) score.add(new Option(String(n)));
      const warn = () => {
        error.textContent = "Browser storage unavailable. Scores won’t be saved.";
      };
      try {
        if (reset) localStorage.removeItem(storage);
        score.value = localStorage.getItem(storage) ?? "";
      } catch {
        warn();
      }
      score.onchange = () => {
        try {
          localStorage.setItem(storage, score.value);
        } catch {
          warn();
        }
      };
      row.insertCell().append(score);
    }
  });
}
el("#reset").onclick = () => {
  if (confirm("Clear all scores for this problem?")) ratings(true);
};
el("#clear").onclick = () => {
  clearTiming();
  if (active?.timing) {
    active.timing = new LessonTiming();
    active.reviewQuestion = undefined;
  }
  if (active) active.learnerLine = undefined;
  messages.replaceChildren();
  partial.textContent = "";
  if (!active) {
    hint();
    updateResults();
  }
};
function resetSelection() {
  clearTiming();
  hint();
  state.textContent = "Ready";
  error.textContent = "";
  clock(limit);
}
problem.onchange = () => {
  board?.reset();
  resetSelection();
  ratings();
};
choices.onchange = () => {
  resetSelection();
  updateResults();
};
ratings();
hint();

function clock(left: number) {
  el("time").textContent = Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
}
function line(role: "you" | "maya", text: string, append = false) {
  const tail = messages.lastElementChild;
  if (append && tail?.className === role) tail.lastElementChild!.textContent += text;
  else {
    const div = document.createElement("div");
    div.className = role;
    const name = document.createElement("strong");
    name.textContent = role === "you" ? "You" : "Maya";
    const words = document.createElement("span");
    words.textContent = text;
    div.append(name, words);
    messages.append(div);
  }
  messages.scrollTop = messages.scrollHeight;
}
type Active = {
  reviewQuestion?: string;
  ctx: AudioContext;
  playback?: { gain: GainNode; priority: SpeechPriority; playout: LessonPlayout };
  learnerLine?: Element;
  openingAudio: ArrayBuffer[];
  timing?: LessonTiming;
  mic?: MediaStream;
  socket?: WebSocket;
  worklet?: AudioWorkletNode;
  muted: boolean;
  sources: Set<AudioBufferSourceNode>;
  next: number;
  timer?: number;
  timeout?: number;
  ready: boolean;
  status: string;
  finishing: boolean;
};
let active: Active | undefined;
if (lessonMode) {
  const clearReview = () => el("#erase-reviews").click();
  el("#profile").addEventListener("change", clearReview);
  el("#forget").addEventListener("click", clearReview);
}
const memory = lessonMode
  ? profiles(el("#practice"), (question) => {
      if (active) return;
      if (question) problem.value = question.problem;
      board?.reset(question);
      resetSelection();
    })
  : null;
const board = lessonMode
  ? setupBoard(
      el("#board"),
      problem,
      (s, changed, connected, jumps) => memory?.update(s, changed, connected && !offline, jumps),
      (event) => {
        const ws = active?.socket;
        if (!active?.ready || ws?.readyState !== WebSocket.OPEN) return false;
        if (active.timing && event.kind === "observe")
          active.timing.mark(
            active.ctx.currentTime * 1000,
            "Learner · " +
              event.event.kind +
              (event.event.kind === "ink" ? " · dots touched " + (event.event.touched ?? "n/a") : ""),
          );
        if (active.timing && event.kind === "move") {
          active.timing.mark(active.ctx.currentTime * 1000, "Board · " + event.action.kind);
        }
        ws.send(JSON.stringify(event));
        return true;
      },
    )
  : null;
document.addEventListener("visibilitychange", () => board?.availability(!active?.muted));
function showStatus(call: Active) {
  const speaking = !lessonMode && call.sources.size > 0 && call.status !== "Full duplex";
  const status = call.muted ? "Muted" : speaking ? "Maya is speaking" : call.status;
  if (state.textContent !== status) state.textContent = status;
}
function controls() {
  memory?.start(!!active);
  switchLab.hidden = !!active;
  el("#lesson-link").hidden = lessonMode || !!active;
  choices.disabled = problem.disabled = start.hidden = !!active;
  credits.disabled = !!active;
  start.disabled = !offline && !credits.checked;
  end.hidden = mute.hidden = !active;
  mute.disabled = !active?.ready;
  mute.textContent = active?.muted ? "Unmute" : "Mute";
}
function outputDelay(ctx: AudioContext) {
  const stamp = ctx.getOutputTimestamp?.();
  if (stamp?.contextTime && stamp.performanceTime) {
    const elapsed = (performance.now() - stamp.performanceTime) / 1000;
    const lag = ctx.currentTime - stamp.contextTime - elapsed;
    if (lag >= 0 && lag < 1) return lag;
  }
  return (ctx.baseLatency || 0) + (ctx.outputLatency || 0);
}
function cut(call: Active) {
  for (const source of call.sources) source.stop();
  call.sources.clear();
  call.next = 0;
  if (call.playback) call.playback.playout = new LessonPlayout();
}
function stop(call: Active, reason = "") {
  if (call !== active) return;
  call.openingAudio.length = 0;
  if (call.timing && call.ready) {
    const { matches, interruptions, suppressedMs, gaps, arrival, playback, overlaps, requests, lines, underruns } =
      call.timing.report(call.ctx.currentTime * 1000);
    el("#metrics").textContent =
      "Median first sound " +
      medianMs(gaps) +
      " (" +
      gaps.length +
      " matched) · " +
      overlaps +
      " mic endings during Maya speech · " +
      interruptions.length +
      " overlapping starts · " +
      underruns +
      " playback underruns · Sol median " +
      medianMs(requests) +
      " (" +
      requests.length +
      " timed)";
    if (arrival.length)
      el("#metrics").textContent +=
        " · Median wait for audio packet " + medianMs(arrival) + " · Median playback delay " + medianMs(playback);
    if (suppressedMs)
      el("#metrics").textContent += " · " + suppressedMs + " ms of packets suppressed during interruption";
    playbackReview(el("#playback-review"), matches, interruptions);
    el("#timing pre").textContent = lines.join("\n");
    timing.hidden = false;
    if (!reason) review?.(call.reviewQuestion);
  }
  active = undefined;
  board?.stop();
  credits.checked = false;
  clearInterval(call.timer);
  clearTimeout(call.timeout);
  call.mic?.getTracks().forEach((track) => track.stop());
  call.worklet?.port.close();
  call.worklet?.disconnect();
  call.socket?.close();
  cut(call);
  void call.ctx.close();
  state.textContent = call.ready ? "Call ended" : "Disconnected";
  if (call.ready) updateResults();
  partial.textContent = "";
  if (reason) error.textContent = reason;
  controls();
  start.focus({ preventScroll: true });
}
function play(call: Active, packet: ArrayBuffer) {
  const ctx = call.ctx;
  const arrived = ctx.currentTime;
  const samples = new Int16Array(packet, 4);
  const rate = new DataView(packet).getUint32(0, true);
  if (board?.progress().quiet) return;
  if (call.playback?.priority.yielding) {
    call.timing?.suppress((samples.length * 1000) / rate);
    return;
  }
  const frame = call.playback
    ? call.playback.playout.schedule(samples, rate, arrived, call.next)
    : { pcm: samples, start: Math.max(call.next, arrived + 0.025), gapMs: 0 };
  if (!frame?.pcm.length) return;
  const { pcm, start, gapMs } = frame;
  if (gapMs) call.timing?.underrun(arrived * 1000, gapMs);
  const audio = ctx.createBuffer(1, pcm.length, rate);
  const buffer = audio.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) buffer[i] = pcm[i] / 32768;
  const source = ctx.createBufferSource();
  source.buffer = audio;
  source.connect(call.playback?.gain ?? ctx.destination);
  call.sources.add(source);
  source.onended = () => {
    call.sources.delete(source);
    if (call === active && call.sources.size === 0) {
      if (call.finishing) stop(call);
      else showStatus(call);
    }
  };
  source.start(start);
  const output = start + outputDelay(ctx);
  call.timing?.audio("maya", pcm, audio.sampleRate, output * 1000, (output - arrived) * 1000);
  call.next = start + audio.duration;
  showStatus(call);
}
function receive(call: Active, { type, text }: Notice, version: Trial) {
  switch (type) {
    case "timing":
      call.timing?.mark(call.ctx.currentTime * 1000, text);
      break;
    case "visual": {
      const action = board?.visual(text);
      if (action) call.timing?.mark(call.ctx.currentTime * 1000, "Maya drew · " + action);
      break;
    }
    case "ack":
      board?.ack();
      break;
    case "board":
      board?.receive(text);
      if (board?.progress().quiet && call.sources.size) {
        call.timing?.cut((call.ctx.currentTime + outputDelay(call.ctx)) * 1000, "Thinking time");
        cut(call);
      }
      break;
    case "ready":
      call.timing?.mark(call.ctx.currentTime * 1000, "Connected");
      clearTimeout(call.timeout);
      call.ready = true;
      board?.ready(text);
      if (board) call.timing?.mark(call.ctx.currentTime * 1000, "Board style · " + board.style);
      if (call.openingAudio.length) {
        call.timing?.mark(
          call.ctx.currentTime * 1000,
          "Sent " + call.openingAudio.length * 20 + " ms of opening audio",
        );
        for (const frame of call.openingAudio) call.socket!.send(frame);
        call.openingAudio.length = 0;
      }
      controls();
      call.status = !lessonMode && (version === "b" || isBackend(version)) ? "Full duplex" : "Listening";
      if (comparing) {
        results.set(resultKey(version), { count: 0, times: [], failures: 0 });
        updateResults();
      }
      showStatus(call);
      break;
    case "reasoning":
      call.timing?.mark(call.ctx.currentTime * 1000, "Sol started");
      monitor.textContent = "Consulting " + trials[version].label + "…";
      break;
    case "reasoned":
    case "reasoningFailed": {
      if (type === "reasoningFailed") call.timing?.mark(call.ctx.currentTime * 1000, "Sol unfinished");
      else if (text && Number.isFinite(Number(text))) call.timing?.reasoning(call.ctx.currentTime * 1000, Number(text));
      const stats = results.get(resultKey(version));
      if (!stats) break;
      if (type === "reasoningFailed") stats.failures++;
      else {
        stats.count++;
        if (text && Number.isFinite(Number(text))) stats.times.push(Number(text));
      }
      updateResults();
      break;
    }
    case "clear":
      cut(call);
      break;
    case "status":
      call.status = text;
      showStatus(call);
      break;
    case "partial":
      partial.textContent = text;
      call.status = "Listening";
      showStatus(call);
      break;
    case "hearing":
      if (!call.learnerLine) {
        call.timing?.mark(call.ctx.currentTime * 1000, "First learner transcript fragment");
        line("you", text);
        call.learnerLine = messages.lastElementChild!.lastElementChild!;
      } else call.learnerLine.textContent = text;
      break;
    case "you":
      call.timing?.mark(call.ctx.currentTime * 1000, "Learner transcript finalized");
      partial.textContent = "";
      if (call.learnerLine) {
        call.learnerLine.textContent = text;
        call.learnerLine = undefined;
      } else line("you", text);
      break;
    case "maya":
    case "delta":
      if (board?.progress().quiet) return;
      if (messages.lastElementChild?.className !== "maya")
        call.timing?.mark(call.ctx.currentTime * 1000, "Maya transcript started");
      line("maya", text, type === "delta");
      break;
    case "warning":
      error.textContent = text;
      break;
    case "error":
      stop(call, text);
      break;
    case "finished":
      call.finishing = true;
      if (!call.sources.size || text === "Time’s up") stop(call);
      break;
  }
}
async function begin(call: Active) {
  const version = selected();
  await call.ctx.resume();
  if (active !== call) return;
  await call.ctx.audioWorklet.addModule("/mic.js");
  if (active !== call) return;
  const input = offline
    ? call.ctx.createConstantSource()
    : await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
        video: false,
      });
  if (input instanceof MediaStream) {
    if (active !== call) return input.getTracks().forEach((track) => track.stop());
    call.mic = input;
    for (const track of input.getTracks())
      track.onended = () => stop(call, "Microphone disconnected. Reconnect it and try again.");
  } else {
    input.offset.value = 0;
    input.start();
  }
  if (active !== call) return;
  const source = input instanceof MediaStream ? call.ctx.createMediaStreamSource(input) : input;
  const worklet = (call.worklet = new AudioWorkletNode(call.ctx, "microphone", {
    processorOptions: { timed: true },
  }));
  worklet.onprocessorerror = () => stop(call, "Microphone processing stopped. Try again.");
  source.connect(worklet).connect(call.ctx.destination);
  state.textContent = lessonMode ? "Listening · connecting" : "Connecting";
  const socket = (call.socket = new WebSocket("ws://" + location.host + "/call"));
  socket.binaryType = "arraybuffer";
  worklet.port.onmessage = (event) => {
    if (active !== call || call.finishing || (!lessonMode && !call.ready)) return;
    const { start, pcm } = event.data;
    if (call.timing && call.playback) {
      const samples = call.muted ? new Int16Array(480) : new Int16Array(pcm);
      call.timing.audio("mic", samples, call.ctx.sampleRate, start * 1000);
      if (call.ready) {
        const volume = call.playback.priority.frame(samples, call.ctx.sampleRate);
        if (volume === 0 && call.sources.size) {
          call.timing.cut((call.ctx.currentTime + outputDelay(call.ctx)) * 1000);
          cut(call);
        }
      }
    }
    if (!call.ready) {
      if (call.openingAudio.length >= 1100) return stop(call, "Connection timed out. Try again.");
      call.openingAudio.push(pcm);
      return;
    }
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 960 * 50) return stop(call, "The microphone connection stalled. Try again.");
    socket.send(call.muted ? new ArrayBuffer(960) : pcm);
  };
  socket.onopen = () => {
    if (active !== call) return;
    socket.send(
      JSON.stringify({
        lesson: lessonMode,
        progress: board?.progress(),
        prior: memory?.prior(),
        style: board?.style,
        trial: version,
        problem: problem.value,
        creditsChecked: credits.checked,
      }),
    );
    const until = Date.now() + limit * 1000;
    call.timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      clock(remaining);
      if (!remaining) stop(call);
    }, 250);
  };
  socket.onmessage = (event) => {
    if (active !== call || call.finishing) return;
    try {
      if (typeof event.data === "string") receive(call, JSON.parse(event.data), version);
      else play(call, event.data);
    } catch {
      stop(call, "Couldn’t play this response. Try again.");
    }
  };
  socket.onclose = (event) => stop(call, event.reason || "Connection lost. Start a new call to reconnect.");
  call.timeout = window.setTimeout(() => stop(call, "Connection timed out. Try again."), 22000);
}
start.onclick = () => {
  if (active || start.disabled) return;
  let ctx: AudioContext;
  try {
    ctx = new AudioContext({ sampleRate: 24000 });
  } catch {
    error.textContent = "This browser doesn’t support 24 kHz audio. Try another browser.";
    return;
  }
  const call: Active = {
    ctx,
    openingAudio: [],
    sources: new Set(),
    next: 0,
    muted: false,
    ready: false,
    status: "",
    finishing: false,
  };
  clearTiming();
  if (lessonMode) {
    call.timing = new LessonTiming();
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    call.playback = { gain, priority: new SpeechPriority(), playout: new LessonPlayout() };
  }
  active = call;
  if (
    board &&
    !offline &&
    board.style === "adaptive" &&
    !memory?.prior() &&
    !board.progress().round &&
    !board.progress().revision
  )
    call.reviewQuestion = problems[board.progress().problem].label;
  board?.start();
  messages.replaceChildren();
  error.textContent = "";
  state.textContent = offline ? "Starting demo" : "Waiting for microphone";
  clock(limit);
  controls();
  end.focus({ preventScroll: true });
  void begin(call).catch((e) =>
    stop(
      call,
      e.name === "NotAllowedError"
        ? "Allow microphone access in site settings and try again."
        : "Check your microphone and browser audio support, then retry.",
    ),
  );
};
mute.onclick = () => {
  if (!active) return;
  active.muted = !active.muted;
  board?.availability(!active.muted);
  showStatus(active);
  for (const track of active.mic?.getTracks() ?? []) track.enabled = !active.muted;
  controls();
};
end.onclick = () => {
  if (active) {
    active.timing?.mark(active.ctx.currentTime * 1000, "End call pressed");
    stop(active);
  }
};
credits.onchange = controls;
window.addEventListener("pagehide", () => {
  if (active) stop(active);
});
controls();
