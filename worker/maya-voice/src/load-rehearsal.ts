import { LIVE_USD_PER_MINUTE } from "@/lib/maya-live";
import type { LoadBatch, LoadCall, Skipped } from "./load-report";
import { RATE } from "./rehearsal-speech";

export const LOAD_LINES = [
  "Hi Maya, I got fifty six for this one.",
  "I did seven plus nine and that is sixteen, so I wrote down the six.",
  "Wait, I forgot to carry the ten, so it should be sixty six.",
  "I added the twenty and the thirty first, and then the extra ten.",
  "Okay thanks, now I need to go and wash my hands for dinner.",
] as const;
export const LEVELS = [1, 2, 4] as const;
export const MOST_AT_ONCE = 16;
export const MOST_ROUNDS = 10;
export const MOST_CALLS = 100;
const CALL_MINUTES = 2;
const FRAME = 480;
const FRAME_MS = (FRAME * 1000) / RATE;

export const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export interface LoadPlan { levels: number[]; rounds: number; calls: number; minutes: number; usd: number }

export function loadPlan(levels: string | undefined, rounds: string | undefined): LoadPlan {
  const whole = (text: string, most: number, name: string) => {
    if (!/^\d+$/.test(text.trim()) || Number(text) < 1 || Number(text) > most) throw new Error(`--${name} takes whole numbers from 1 to ${most}.`);
    return Number(text);
  };
  const asked = levels === undefined ? [...LEVELS] : [...new Set(levels.split(",").map((x) => whole(x, MOST_AT_ONCE, "levels")))].sort((a, b) => a - b);
  const times = rounds === undefined ? 1 : whole(rounds, MOST_ROUNDS, "rounds");
  const calls = asked.reduce((n, x) => n + x, 0) * times;
  if (calls > MOST_CALLS) throw new Error(`That is ${calls} calls. One run makes at most ${MOST_CALLS}.`);
  return { levels: asked, rounds: times, calls, minutes: calls * CALL_MINUTES, usd: calls * CALL_MINUTES * LIVE_USD_PER_MINUTE };
}

export const planText = ({ levels, rounds, calls, minutes, usd }: LoadPlan): string =>
  `${levels.join(", ")} at once, ${rounds} ${rounds === 1 ? "round" : "rounds"}: ${calls} ${calls === 1 ? "call" : "calls"}, about ${minutes} call minutes, about US$${usd.toFixed(2)} at our own price per minute.`;

export interface Stage {
  ear: { readonly speaking: boolean; readonly lastLoud: number; nextSound(): Promise<number> };
  send(frame: Int16Array): void;
  join(): Promise<void>;
  over(): boolean;
  hangUp(): Promise<void>;
  finish(): Promise<void>;
}

export function childVoice(send: (frame: Int16Array) => void) {
  let line: Int16Array | null = null;
  let offset = 0;
  let sent = 0;
  let from = 0, to = 0;
  const begun = Date.now();
  const pace = setInterval(() => {
    while (begun + sent * FRAME_MS <= Date.now()) {
      const frame = new Int16Array(FRAME);
      if (line) {
        if (!offset) from = Date.now();
        frame.set(line.subarray(offset, offset + FRAME));
        offset += FRAME;
        to = Date.now();
        if (offset >= line.length) line = null;
      }
      send(frame);
      sent++;
    }
  }, 5);
  return {
    say(audio: Int16Array) { offset = 0; line = audio; },
    get talking() { return line !== null; },
    get spoke() { return { from, to }; },
    stop: () => clearInterval(pace),
  };
}

export interface Gate { meet(): Promise<boolean>; leave(): void }

export function gates(size: number, limitMs: number): () => Gate {
  let here = 0, gone = 0;
  let settle: (together: boolean) => void = () => {};
  const outcome = new Promise<boolean>((done) => { settle = done; });
  const look = () => { if (here + gone >= size) settle(here === size); };
  return () => {
    let counted = false;
    const count = (add: () => void) => { if (!counted) { counted = true; add(); look(); } };
    return {
      meet: async () => {
        count(() => { here++; });
        void wait(limitMs).then(() => settle(false));
        return outcome;
      },
      leave: () => count(() => { gone++; }),
    };
  };
}

export const LOAD_TIMES = { openMs: 30_000, gateMs: 45_000, lastMs: 20_000, sayMs: 20_000, replyMs: 8_000, quietMs: 1_800, quietLimitMs: 20_000, callMs: 6 * 60_000 };
export type LoadTimes = typeof LOAD_TIMES;

export const newCall = (name: string, planned: number): LoadCall => ({ name, planned, said: [], error: null, cancelled: false, unchecked: null, reason: null, open: [], pieces: [], checks: [], errors: [] });

export async function playLoad({ call, lines, audio, stage, start, last, times = LOAD_TIMES }: {
  call: LoadCall; lines: readonly string[]; audio: readonly Int16Array[]; stage: Stage; start: Gate; last: Gate; times?: LoadTimes;
}): Promise<void> {
  const until = async (test: () => boolean, ms: number) => { const end = Date.now() + ms; while (!test() && !stage.over() && Date.now() < end) await wait(10); return test(); };
  const { ear } = stage;
  const child = childVoice((frame) => stage.send(frame));
  try {
    await stage.join();
    if (!await until(() => call.open.at(-1)?.to === null, times.openMs)) throw new Error("the voice line did not open");
    if (!await start.meet()) { call.cancelled = true; return; }
    for (const [i, text] of lines.entries()) {
      const ending = i === lines.length - 1;
      await until(() => Date.now() - ear.lastLoud > times.quietMs, times.quietLimitMs);
      if (ending) await last.meet();
      if (stage.over()) return;
      child.say(audio[i]);
      if (!await until(() => !child.talking, times.sayMs)) return;
      const line: LoadCall["said"][number] = { text, ...child.spoke, replyMs: null, noReply: false };
      call.said.push(line);
      if (ending) return await stage.hangUp();
      if (ear.speaking) continue;
      const at = await Promise.race([ear.nextSound(), wait(times.replyMs).then(() => null)]);
      if (at === null) line.noReply = !stage.over();
      else line.replyMs = Math.max(0, at - line.to);
    }
  } finally {
    start.leave();
    last.leave();
    child.stop();
    await stage.finish().catch(() => {});
  }
}

export interface Lag { stop(): number }

export async function runLevels(plan: Pick<LoadPlan, "levels" | "rounds">, host: {
  call(call: LoadCall, start: Gate, last: Gate): Promise<void>;
  planned: number;
  lag(): Lag;
  note?(text: string): void;
  times?: LoadTimes;
}): Promise<{ batches: LoadBatch[]; skipped: Skipped[] }> {
  const { times = LOAD_TIMES, note = () => {} } = host;
  const queue = Array.from({ length: plan.rounds }, (_, i) => plan.levels.map((level) => ({ level, round: i + 1 }))).flat();
  const batches: LoadBatch[] = [];
  while (queue.length) {
    const { level, round } = queue.shift()!;
    note(`Round ${round}, ${level} at once`);
    const start = gates(level, times.gateMs), last = gates(level, times.lastMs);
    const lag = host.lag();
    const calls = Array.from({ length: level }, (_, i) => newCall(`round ${round}, call ${i + 1}`, host.planned));
    await Promise.all(calls.map(async (call) => {
      const [mine, end] = [start(), last()];
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Error(`the call did not finish in ${times.callMs / 1000} s`)), times.callMs); });
      try { await Promise.race([host.call(call, mine, end), late]); }
      catch (error) { call.error = error instanceof Error ? error.message : String(error); }
      finally { clearTimeout(timer); mine.leave(); end.leave(); }
    }));
    batches.push({ level, round, calls, lagMs: lag.stop() });
    if (calls.some((call) => call.error || !call.open.length || call.reason === "technical_issue")) {
      note("A call failed, so the rest of the run is left out.");
      break;
    }
  }
  return { batches, skipped: queue };
}
