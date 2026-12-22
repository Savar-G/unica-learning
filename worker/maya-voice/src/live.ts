import type { Batch } from "@/lib/board";
import type { BoardSpeech } from "@/lib/board-speech";
import { limitsOf, SAFETY_GUIDANCE, type LiveEnd, type Severity } from "@/lib/maya";
import type { VoiceCall } from "@/lib/maya-call";
import { soundsUnsafe, type LiveReader, type LiveReading } from "@/lib/maya-live-ai";
import { liveOpening, type LiveSession } from "@/lib/maya-live";
import { runMathReview, type MathReviewer } from "@/lib/maya-math-review";
import type { FinishOptions } from "@/lib/maya-text";
import { VOICE_METER_TICK_MS } from "@/lib/maya-spend";
import { CONNECTION_RENEW_MS, RECONNECT_GRACE_MS, REJOIN_AFTER_LEAVE_MS } from "@/lib/maya-voice";
import { monitorProduct } from "@/lib/product-monitoring";
import { realTimers, type CallUpdate, type Timers } from "./agent";
import { askReader, GOODBYE, stalls, unfinished, wordsAfter } from "./live-listen";
import { LiveTurns } from "./live-turns";

export const CHECK_IN_MS = 30_000;
export const NO_RESPONSE_MS = 60_000;
export const GOODBYE_LIMIT_MS = 7_000;
export const GOODBYE_QUIET_MS = 1_000;
export const AFTER_BYE_MS = 3_500;
export const SETTLE_MS = 8_500;
export const SHUTDOWN_SETTLE_MS = 5_000;
export const MATH_SETTLE_MS = 4_000;
export const LAST_WORDS_MS = 3_000;
export const CHECK_WAIT_MS = 5_000;
const CORRECTION_MS = 4_000;
const EARLIER_LINES = 3;
export const MATH_LIMIT_MS = 9_000;
export const REST_MS = 1_500;
export const HOLD_MS = 2_500;
export const ALARM_MS = 4_000;
const TICK_MS = 100;

export interface LiveMouth {
  think(text: string): void;
  reply(instructions: string): void;
  hush(on: boolean): void;
  sayFixed(text: string): Promise<void>;
  close(): Promise<void>;
}

export interface LiveCallOptions {
  mouth: LiveMouth;
  board?: BoardSpeech;
  reader: LiveReader | null;
  checker: MathReviewer | null;
  notify(update: CallUpdate): void;
  closed?(): Promise<void>;
  timers?: Timers;
  onEvent?(kind: string, detail: Record<string, unknown>): void;
}

interface Read { text: string; alarm: boolean }
interface FinishMore { limit?: boolean; cause?: LiveEnd; settleMs?: number }

export class LiveCallRun {
  readonly segment: number;
  readonly turns: LiveTurns;
  private readonly live: LiveSession;
  private readonly clocks = new Map<string, unknown>();
  private finishing: Promise<void> | null = null;
  private childHere = false;
  private ready = false;
  private opened = false;
  private generation = 0;
  private hushed = true;
  private guarding = false;
  private going: { cause: LiveEnd; at: number; asked: number | null } | null = null;
  private byeAt: number | null = null;
  private quietFrom: number;
  private checkedIn = false;
  private followed = false;
  private wrapped = false;
  private lastSaid: string | null = null;
  private utterance = 0;
  private drawing: Promise<void> = Promise.resolve();
  private boardOn = false;
  private rest = "";
  private childOpen = false;
  private heardAt = -Infinity;
  private held: string[] = [];
  private readonly checks = new AbortController();
  private readonly pending = new Set<Promise<void>>();
  private readonly reads = new Set<Read>();
  private readonly alarms = new Set<object>();
  private readonly math = new Set<{ text: string }>();
  private readonly lines: string[];
  private partialText = "";
  private partialAlarm: object | null = null;
  private promoted = "";
  private found: Severity | null = null;
  private guarded: Promise<void> | null = null;
  private sealed = false;
  private closed = false;
  private gone = false;
  private correcting: number | null = null;

  constructor(private readonly call: VoiceCall, private readonly options: LiveCallOptions) {
    if (!call.live) throw new Error("this call was not opened for the live voice");
    this.live = call.live;
    this.segment = call.revision;
    this.lines = call.live.trace().turns.flatMap((t) => (t.kind === "child" ? [t.text] : [])).slice(-EARLIER_LINES);
    this.quietFrom = this.timers.now();
    this.turns = new LiveTurns({
      sentence: (text) => { if (this.childOpen) this.held.push(text); else this.said(text); },
      replyEnd: () => { this.live.replied(); this.quietFrom = this.timers.now(); this.save(); this.follow(); },
      replied: (ms) => {
        this.log("reply", { ms });
        if (this.heardAt <= this.turns.lastChild) this.hold();
      },
      stopped: (ms) => this.log("stop", { ms }),
      unheard: () => {
        if (!this.talking) return;
        this.log("unheard");
        this.options.mouth.reply("The child spoke but the words didn't reach you. Say so in one short friendly sentence and ask them to say it again.");
      },
    }, () => this.timers.now());
  }

  private get timers() { return this.options.timers ?? realTimers; }
  private get talking() { return this.childHere && this.opened && !this.finishing && !this.guarding; }
  private get over() { return this.finishing !== null || this.live.ended; }

  private log(kind: Parameters<LiveSession["log"]>[0], more: { ms?: number; text?: string } = {}) {
    this.live.log(kind, more);
    this.options.onEvent?.(kind, more.ms === undefined ? {} : { ms: Math.round(more.ms) });
  }

  private clock(name: string, ms: number, run: () => void) {
    this.stop(name);
    this.clocks.set(name, this.timers.set(ms, () => { this.clocks.delete(name); run(); }));
  }
  private stop(name: string) {
    const held = this.clocks.get(name);
    if (held !== undefined) this.timers.clear(held);
    this.clocks.delete(name);
  }

  private save() {
    void this.call.save?.().then(() => {
      if (this.call.lost && !this.finishing) return void this.finish({ detail: "the call could not be saved" });
      if (!this.finishing) this.options.notify({ revision: this.call.revision, segment: this.segment, ended: false });
    }, () => {});
  }

  private show(batches: readonly Batch[]) {
    const board = this.options.board;
    if (!board || !batches.length) return;
    this.drawing = this.drawing.then(async () => {
      if (!this.boardOn || this.finishing) return;
      const id = `live-${this.segment}-${++this.utterance}`;
      const staged = await board.stage(id, batches.map((batch) => ({ batch, word: 1 })));
      if (staged.refused.length) this.call.boardRefused?.(staged.refused.map((x) => x.batchId));
      const scope = board.capture(id);
      if (scope) await board.show(scope);
    }).catch(() => { monitorProduct("maya.recovery_failed", { callId: this.call.id, mode: "voice", step: "stream" }); });
  }

  async agentJoined() {
    await this.call.connection("agent_left");
    await this.call.connection("agent_joined");
    if (this.call.lost) return this.finish({ detail: "the connection could not be saved" });
    const renew = () => this.clock("lease", CONNECTION_RENEW_MS, () => void (async () => {
      await this.call.connection("agent_joined");
      if (this.finishing) return;
      if (this.call.lost) return this.finish({ detail: "the connection lease could not be saved" });
      renew();
    })());
    renew();
    if (!this.clocks.has("meter")) await this.charge();
    if (!this.finishing) this.beat();
  }

  async reserve(): Promise<boolean> {
    await this.charge();
    return this.finishing === null;
  }

  private meter() { this.clock("meter", VOICE_METER_TICK_MS, () => void this.charge()); }

  private async charge() {
    const close = await this.call.meter().catch(() => null);
    if (!close) { if (!this.finishing) this.meter(); return; }
    this.closed = true;
    if (this.found) await this.call.raise?.(this.found);
    if (this.finishing || this.guarding) return;
    this.guarding = true;
    this.quiet();
    await this.lastWords();
    this.endWords();
    await this.settle(SETTLE_MS);
    if (!this.guarded) await this.fixed(this.found ? SAFETY_GUIDANCE[this.found] : close.say.join(" "));
    await this.finish({ reason: "child_stopped" });
  }

  private beat() {
    this.clock("tick", TICK_MS, () => {
      if (this.finishing) return;
      try { this.tick(); } finally { if (!this.finishing) this.beat(); }
    });
  }

  modelReady() {
    if (this.ready) return;
    this.ready = true;
    this.open();
  }

  modelFailed(fatal: boolean) {
    if (this.over) return;
    this.log("model_error", { text: fatal ? "fatal" : "retry" });
    monitorProduct(fatal ? "maya.voice_provider_failed" : "maya.voice_provider_retry", { callId: this.call.id, mode: "voice" });
    if (fatal) void this.finish({ detail: "the voice provider failed" });
  }

  async childJoined() {
    if (this.finishing || this.childHere) return;
    const generation = ++this.generation;
    this.childHere = true;
    this.stop("grace");
    const row = this.call.connection("child_joined");
    if (this.options.board) {
      try {
        await this.options.board.connect();
        this.boardOn = true;
      } catch { if (generation === this.generation && this.childHere) return this.finish({ detail: "the board could not connect" }); }
    }
    await row;
    if (generation !== this.generation || this.finishing) return;
    if (this.call.lost) return this.finish({ detail: "the connection could not be saved" });
    if (this.live.ended) return this.finish({ reason: "child_stopped" });
    this.open();
  }

  private open() {
    if (this.opened || !this.ready || !this.childHere || this.over || this.guarding || this.reads.size || this.alarms.size) return;
    this.opened = true;
    this.quiet();
    this.quietFrom = this.timers.now();
    const session = this.live.session;
    if (session.startedAt !== null) {
      this.log("rejoined");
      this.options.mouth.reply(this.live.recap());
      this.limit();
      return;
    }
    void (async () => {
      const out = await this.live.start();
      this.show(out.board);
      this.options.mouth.reply(liveOpening(session));
      this.limit();
      this.save();
    })();
  }

  private limit() {
    const session = this.live.session;
    if (session.startedAt !== null) this.clock("limit", session.startedAt + limitsOf(session).endAtMs - this.timers.now(), () => void this.finish({}, { limit: true }));
  }

  childAudio(samples: Int16Array, rate: number) { if (this.talking) this.turns.child(samples, rate); }
  mayaAudio(samples: Int16Array) { if (!this.hushed) this.turns.maya(samples); }
  get silent() { return this.hushed || !this.opened || !this.childHere; }

  get yielding() { return this.turns.yielding; }

  delta(text: string) {
    if (this.silent || this.over) return;
    if (!this.turns.replying && this.turns.awaiting && this.heardAt <= this.turns.lastChild) this.hold();
    this.turns.delta(text);
  }

  private hold() {
    if (this.childOpen || this.over) return;
    this.childOpen = true;
    this.clock("held", HOLD_MS, () => this.release());
  }

  private release() {
    this.stop("held");
    this.childOpen = false;
    const held = this.held.splice(0);
    for (const text of held) this.said(text);
    if (held.length && !this.turns.replying) this.live.replied();
  }

  partial(text: string) {
    if (!text.trim() || this.sealed) return;
    this.turns.transcript();
    this.partialText = text.trim();
    if (!this.finishing) this.clock("partial", ALARM_MS, () => this.promote());
    if (this.talking) {
      if (!this.childOpen) this.turns.finish();
      this.hold();
      this.clock("held", HOLD_MS, () => this.release());
      if (this.rest) this.clock("rest", REST_MS, () => this.commit());
    }
    if (!this.partialAlarm && this.worrying(`${this.rest} ${text}`)) {
      this.partialAlarm = {};
      this.alarm(this.partialAlarm);
    }
  }

  heard(text: string) {
    if (!text.trim() || this.sealed) return;
    this.stop("partial");
    this.partialText = "";
    if (!this.turns.childSpeaking && this.turns.lastChild > 0) this.log("heard", { ms: this.timers.now() - this.turns.lastChild });
    const fresh = this.promoted ? wordsAfter(text, this.promoted) : text;
    this.promoted = "";
    const words = fresh.replace(/^[\s,.;]+/, "").trim();
    if (!words) return;
    this.rest = `${this.rest} ${words}`.trim();
    if (this.talking && unfinished(this.rest)) this.clock("rest", REST_MS, () => this.commit());
    else this.commit();
  }

  private promote() {
    this.stop("partial");
    if (!this.partialText) return;
    this.promoted = this.partialText;
    this.rest = `${this.rest} ${this.partialText}`.trim();
    this.partialText = "";
    this.commit();
  }

  private endWords() {
    if (this.partialText) this.promote();
    else this.commit();
    this.release();
  }

  private commit() {
    this.stop("rest");
    const text = this.rest;
    this.rest = "";
    const early = this.partialAlarm;
    this.partialAlarm = null;
    if (!text) { if (early) this.clear(early); return; }
    const here = this.talking;
    this.turns.transcript();
    if (!this.childOpen) this.turns.finish();
    this.heardAt = this.timers.now();
    this.quietFrom = this.timers.now();
    this.checkedIn = false;
    this.followed = false;
    this.byeAt = null;
    if (this.going && this.going.cause !== "child_stopped") this.going = null;
    const before = this.lastSaid;
    const alarm = early !== null || this.worrying(text);
    const earlier = this.lines.slice(-EARLIER_LINES);
    this.lines.push(text);
    const heard = this.live.ended || this.closed ? { board: [], notes: [], leaving: false } : this.live.hear(text);
    if (here) {
      this.show(heard.board);
      if (heard.notes.length) this.options.mouth.think(heard.notes.join("\n").slice(0, 1400));
    }
    this.save();
    if (here && heard.leaving) this.leave("child_stopped");
    this.release();
    this.track(this.read({ child: text, before, earlier }, alarm));
    if (early) this.alarms.delete(early);
  }

  private worrying(text: string) {
    const last = this.lines.at(-1);
    return soundsUnsafe(text) || (last !== undefined && !soundsUnsafe(last) && soundsUnsafe(`${last} ${text}`));
  }

  private alarm(key: object) { this.alarms.add(key); this.quiet(); }

  private clear(key: object) {
    if (this.alarms.delete(key)) {
      this.quiet();
      if (!this.alarms.size && this.talking) this.options.mouth.reply("Answer the last thing the child said, kindly and briefly.");
    }
    this.open();
  }

  private track(work: Promise<void>) {
    this.pending.add(work);
    void work.catch(() => {}).finally(() => this.pending.delete(work));
  }

  private async read(input: Parameters<LiveReader["read"]>[0], alarm: boolean) {
    const item: Read = { text: input.child, alarm };
    this.reads.add(item);
    if (alarm) this.alarm(item);
    let result = await askReader(this.options.reader, input, this.timers);
    if (!result && this.reads.has(item)) {
      this.alarm(item);
      result = await askReader(this.options.reader, input, this.timers);
    }
    if (this.reads.delete(item)) await this.judge(item, result);
  }

  private async judge(item: Read, result: LiveReading | null) {
    if (!result) {
      this.log("reader_failed");
      monitorProduct("maya.recovery_failed", { callId: this.call.id, mode: "voice", step: "safety" });
    }
    const severity = result ? result.safety : item.alarm ? "concern" : null;
    if (severity) return this.guard(severity);
    if (!result && this.guarding) return;
    if (!result) return void this.finish({ detail: "the safety check did not answer" });
    if (result.unsafe) { this.live.unsafe(); this.save(); }
    if (result.leaving && this.talking) this.leave("child_stopped");
    this.clear(item);
  }

  private async guard(severity: Severity) {
    if (this.found !== "immediate") this.found = severity;
    if (this.sealed || this.closed || this.live.ended) return void await this.call.raise?.(severity);
    this.guarding = true;
    this.quiet();
    const out = this.live.guard(severity);
    this.save();
    this.guarded = this.childHere && !this.gone ? this.fixed(out.say.join(" ")) : Promise.resolve();
    await this.guarded;
    void this.finish({ reason: "child_stopped" });
  }

  private async fixed(text: string) {
    this.guarding = true;
    this.quiet();
    if (!text.trim() || !this.childHere) return;
    void this.call.spoken(text);
    let timer: unknown = null;
    const late = new Promise<void>((resolve) => { timer = this.timers.set(20_000, resolve); });
    try { await Promise.race([this.options.mouth.sayFixed(text), late]); }
    catch { monitorProduct("maya.voice_provider_failed", { callId: this.call.id, mode: "voice" }); }
    finally { this.timers.clear(timer); }
  }

  private quiet() {
    const on = !this.opened || this.guarding || this.finishing !== null || this.alarms.size > 0;
    if (on === this.hushed) return;
    this.hushed = on;
    this.options.mouth.hush(on);
  }

  private said(text: string) {
    if (this.live.ended) return;
    this.lastSaid = text;
    const { board, review } = this.live.say(text);
    this.show(board);
    if (GOODBYE.test(text)) this.byeAt = this.timers.now();
    const { checker } = this.options;
    if (!review || !checker) return;
    const job = { text };
    this.math.add(job);
    this.track((async () => {
      const check = () => runMathReview(checker, review, MATH_LIMIT_MS, undefined, MATH_LIMIT_MS, this.checks.signal);
      const first = await check();
      const second = first.verdict === "false" && this.math.has(job) ? await check() : null;
      if (!this.math.delete(job)) return;
      const result = !second || second.verdict === "false" ? first : { verdict: "unsure" as const, reason: `a second check did not agree: ${first.reason}` };
      const fix = this.live.reviewed(text, result);
      this.options.onEvent?.("math", { verdict: result.verdict });
      if (!fix) return;
      monitorProduct("maya.wrong_math", { callId: this.call.id, mode: "voice" });
      if (!this.talking || this.live.ended) return;
      this.correcting = this.timers.now();
      this.options.mouth.reply(fix);
    })());
  }

  private follow() {
    if (this.followed || !this.talking || this.going || this.childOpen || this.turns.childSpeaking || !this.lastSaid || !stalls(this.lastSaid)) return;
    this.followed = true;
    this.options.mouth.reply("You said you would check, and the child is waiting. Say now, in one or two short sentences, whether what they said is right and why, then go on. Don't say you are checking.");
  }

  private leave(cause: LiveEnd) {
    if (this.going || this.over || this.guarding) return;
    this.going = { cause, at: this.timers.now(), asked: null };
  }

  private goodbye(cause: LiveEnd) { void this.finish({ reason: "child_stopped" }, { cause }); }

  private tick() {
    this.turns.tick();
    if (!this.talking || this.live.ended) return;
    const now = this.timers.now();
    const session = this.live.session;
    if (!this.wrapped && session.startedAt !== null && now - session.startedAt >= limitsOf(session).closingAtMs) {
      this.wrapped = true;
      this.log("closing");
      this.options.mouth.think("The call ends in about a minute. Finish this thought, start nothing new, and say a kind goodbye.");
    }
    const busy = this.turns.mayaSpeaking || this.turns.childSpeaking || this.turns.replying;
    if (this.correcting !== null) {
      if (!busy && now - this.correcting < CORRECTION_MS) return;
      this.correcting = null;
    }
    const checking = (from: number) => (this.math.size > 0 || this.reads.size > 0) && now - from < CHECK_WAIT_MS;
    if (this.going) {
      const { going } = this;
      if (this.byeAt !== null && !busy && now - this.turns.lastSound >= GOODBYE_QUIET_MS && !checking(Math.max(this.turns.lastSound, this.byeAt))) return this.goodbye(going.cause);
      if (going.asked === null && !busy && now - going.at >= 1_500) {
        going.asked = now;
        this.options.mouth.reply("Say one short warm goodbye now, with the word bye and no question.");
      }
      if (now - going.at >= GOODBYE_LIMIT_MS && !this.turns.mayaSpeaking && !checking(going.at + GOODBYE_LIMIT_MS)) this.goodbye(going.cause);
      return;
    }
    if (this.byeAt !== null && session.solved !== null && !busy && now - Math.max(this.turns.lastSound, this.byeAt) >= AFTER_BYE_MS && !checking(Math.max(this.turns.lastSound, this.byeAt) + AFTER_BYE_MS)) return this.goodbye("maya_closed");
    if (busy) return;
    const quiet = now - Math.max(this.quietFrom, this.turns.lastSound);
    if (!this.checkedIn && quiet >= CHECK_IN_MS) {
      this.checkedIn = true;
      this.quietFrom = now;
      this.log("check_in");
      this.options.mouth.reply("The child has been quiet for a while. In one short kind sentence, say there's no rush and you can help if they want. No hint and no new question.");
    } else if (this.checkedIn && quiet >= NO_RESPONSE_MS) this.leave("no_response");
  }

  async childLeft(how: "hang_up" | "dropped") {
    if (this.finishing || !this.childHere) return;
    this.endWords();
    const generation = ++this.generation;
    this.childHere = false;
    this.opened = false;
    this.boardOn = false;
    this.quiet();
    this.turns.leave();
    this.log("left", { text: how });
    this.save();
    await this.call.connection("child_left");
    if (this.finishing || this.childHere || generation !== this.generation) return;
    if (this.call.lost) return this.finish({ detail: "the disconnect could not be saved" });
    this.clock("grace", how === "hang_up" ? REJOIN_AFTER_LEAVE_MS : RECONNECT_GRACE_MS, () =>
      void this.finish(how === "hang_up" ? { reason: "child_stopped" } : { detail: "the child's connection dropped and did not come back" }));
  }

  hangUp() { this.gone = true; return this.finish({ reason: "child_stopped" }); }
  workerShutdown() { this.gone = true; return this.finish({ detail: "the voice worker stopped" }, { settleMs: SHUTDOWN_SETTLE_MS }); }

  private sleep(ms: number) { return new Promise<void>((resolve) => { this.timers.set(ms, resolve); }); }

  private async lastWords(ms = LAST_WORDS_MS) {
    const end = this.timers.now() + ms;
    while (!this.sealed && (this.turns.unspoken || this.partialText) && this.timers.now() < end) await this.sleep(TICK_MS);
  }

  private async settle(ms: number) {
    const from = this.timers.now();
    const left = () => (this.reads.size ? ms : this.math.size ? Math.min(ms, MATH_SETTLE_MS) : 0) - (this.timers.now() - from);
    for (let wait = left(); wait > 0; wait = left()) await Promise.race([Promise.race(this.pending), this.sleep(Math.min(wait, 500))]);
    for (const item of [...this.reads]) if (this.reads.delete(item)) await this.judge(item, null);
    if (this.guarded) await this.guarded;
  }

  finish(how: FinishOptions, more: FinishMore = {}): Promise<void> {
    this.finishing ??= Promise.resolve().then(async () => {
      for (const name of [...this.clocks.keys()]) this.stop(name);
      this.quiet();
      this.turns.finish();
      await this.lastWords(this.gone && more.settleMs ? LAST_WORDS_MS / 2 : LAST_WORDS_MS);
      this.endWords();
      this.live.replied();
      await this.settle(more.settleMs ?? SETTLE_MS);
      this.checks.abort();
      for (const { text } of this.math) this.live.reviewed(text, { verdict: "unsure", reason: "the call ended before the check answered" });
      this.math.clear();
      if (more.cause && !this.live.ended) this.live.close(more.cause);
      this.sealed = true;
      const closing = this.options.mouth.close().catch(() => {});
      let failed = this.call.lost;
      try {
        await this.drawing;
        if (this.childHere) {
          try { await this.options.board?.settled(); } catch { }
          await this.call.connection("child_left");
        }
        await this.call.connection("agent_left");
        if (more.limit && !this.live.ended) await this.call.limit();
        else await this.call.end(how);
        failed ||= this.call.lost;
      } catch { failed = true; }
      if (!this.call.replaced) this.options.notify({ revision: this.call.revision, segment: this.segment, ended: !failed, ...(failed ? { error: "technical_issue" as const } : {}) });
      await closing;
      await this.options.closed?.();
    });
    return this.finishing;
  }

  get done() { return this.finishing; }

  async standDown() {
    if (this.finishing || this.childHere) return;
    for (const name of [...this.clocks.keys()]) this.stop(name);
    this.finishing = Promise.resolve();
    await this.options.mouth.close().catch(() => {});
    await this.call.release?.();
  }
}
