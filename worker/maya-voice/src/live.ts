import type { Batch } from "@/lib/board";
import type { BoardSpeech } from "@/lib/board-speech";
import { limitsOf, type LiveEnd, type Severity } from "@/lib/maya";
import type { VoiceCall } from "@/lib/maya-call";
import { soundsUnsafe, type LiveReader } from "@/lib/maya-live-ai";
import { liveOpening, liveRecap, type LiveSession } from "@/lib/maya-live";
import { runMathReview, type MathReviewer } from "@/lib/maya-math-review";
import type { FinishOptions } from "@/lib/maya-text";
import { VOICE_METER_TICK_MS } from "@/lib/maya-spend";
import { CONNECTION_RENEW_MS, RECONNECT_GRACE_MS, REJOIN_AFTER_LEAVE_MS } from "@/lib/maya-voice";
import { monitorProduct } from "@/lib/product-monitoring";
import { realTimers, type CallUpdate, type Timers } from "./agent";
import { LiveTurns } from "./live-turns";

export const CHECK_IN_MS = 30_000;
export const NO_RESPONSE_MS = 60_000;
export const GOODBYE_LIMIT_MS = 7_000;
export const GOODBYE_QUIET_MS = 1_000;
export const AFTER_BYE_MS = 3_500;
export const READ_LIMIT_MS = 5_000;
export const MATH_LIMIT_MS = 9_000;
export const REST_MS = 1_500;
export const HOLD_MS = 2_500;
export const ALARM_MS = 4_000;
const TICK_MS = 100;
const UNFINISHED = /(?:\b(?:is|it's|its|it|the|a|an|and|or|plus|minus|times|equals|so|because|cause|to|of|i|i'm|um|uh|like|then|but|with|from|my|are|makes|got|get|wrote|write|said|have|was|that's|be)|[-+,…]|\.\.\.)$/i;
const GOODBYE = /\b(?:bye|goodbye|see you|take care)\b/i;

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
  private hushed = false;
  private guarding = false;
  private going: { cause: LiveEnd; at: number; asked: number | null } | null = null;
  private byeAt: number | null = null;
  private quietFrom: number;
  private checkedIn = false;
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
  private pending = new Set<Promise<void>>();

  constructor(private readonly call: VoiceCall, private readonly options: LiveCallOptions) {
    if (!call.live) throw new Error("this call was not opened for the live voice");
    this.live = call.live;
    this.segment = call.revision;
    this.quietFrom = this.timers.now();
    this.turns = new LiveTurns({
      sentence: (text) => { if (this.childOpen) this.held.push(text); else this.said(text); },
      replyEnd: () => { this.live.replied(); this.quietFrom = this.timers.now(); this.save(); },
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
    this.meter();
    this.beat();
  }

  private meter() {
    this.clock("meter", VOICE_METER_TICK_MS, () => void (async () => {
      const close = await this.call.meter().catch(() => null);
      if (this.finishing) return;
      if (!close) return this.meter();
      await this.fixed(close.say.join(" "));
      await this.finish({ reason: "child_stopped" });
    })());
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
    if (this.opened || !this.ready || !this.childHere || this.over) return;
    this.opened = true;
    this.hush(false);
    this.quietFrom = this.timers.now();
    const session = this.live.session;
    if (session.startedAt !== null) {
      this.log("rejoined");
      this.options.mouth.reply(liveRecap(session));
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
    if (session.startedAt !== null) this.clock("limit", session.startedAt + limitsOf(session).endAtMs - this.timers.now(), () => void this.finish({}, true));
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
    this.turns.transcript();
    if (!this.talking || this.live.ended) return;
    if (!this.childOpen) this.turns.finish();
    this.hold();
    this.clock("held", HOLD_MS, () => this.release());
    if (this.rest) this.clock("rest", REST_MS, () => this.commit());
    if (!this.hushed && soundsUnsafe(text)) {
      this.hush(true);
      this.clock("alarm", ALARM_MS, () => { if (!this.guarding) this.hush(false); });
    }
  }

  heard(text: string) {
    if (!text.trim() || !this.talking || this.live.ended) return;
    this.rest = `${this.rest} ${text.replace(/^[\s,.;]+/, "").trim()}`.trim();
    if (UNFINISHED.test(this.rest.replace(/[’]/g, "'"))) this.clock("rest", REST_MS, () => this.commit());
    else this.commit();
  }

  private commit() {
    this.stop("rest");
    this.stop("alarm");
    const text = this.rest;
    this.rest = "";
    if (!text || !this.talking || this.live.ended) return;
    this.turns.transcript();
    if (!this.childOpen) this.turns.finish();
    this.heardAt = this.timers.now();
    this.quietFrom = this.timers.now();
    this.checkedIn = false;
    this.byeAt = null;
    if (this.going && this.going.cause !== "child_stopped") this.going = null;
    const before = this.lastSaid;
    const heard = this.live.hear(text);
    this.show(heard.board);
    if (heard.notes.length) this.options.mouth.think(heard.notes.join("\n").slice(0, 1400));
    this.save();
    if (heard.leaving) this.leave("child_stopped");
    this.release();
    this.track(this.read(text, before));
  }

  private track(work: Promise<void>) {
    this.pending.add(work);
    void work.catch(() => {}).finally(() => this.pending.delete(work));
  }

  private async read(child: string, before: string | null) {
    const alarm = this.hushed || soundsUnsafe(child);
    if (alarm) this.hush(true);
    let result = null;
    try {
      if (!this.options.reader) throw new Error("no reader");
      result = await this.options.reader.read({ child, before }, AbortSignal.any([this.checks.signal, AbortSignal.timeout(READ_LIMIT_MS)]));
    } catch {
      if (this.over) return;
      this.log("reader_failed");
      monitorProduct("maya.recovery_failed", { callId: this.call.id, mode: "voice", step: "safety" });
    }
    if (this.over || this.guarding) return;
    const severity = result ? result.safety : alarm ? "concern" : null;
    if (severity) return this.guard(severity);
    if (alarm) {
      this.hush(false);
      this.options.mouth.reply("Answer the last thing the child said, kindly and briefly.");
    }
    if (result?.unsafe) { this.live.unsafe(); this.save(); }
    if (result?.leaving) this.leave("child_stopped");
  }

  private async guard(severity: Severity) {
    if (this.guarding || this.over) return;
    this.guarding = true;
    this.hush(true);
    const out = this.live.guard(severity);
    this.save();
    if (this.childHere) await this.fixed(out.say.join(" "));
    await this.finish({ reason: "child_stopped" });
  }

  private async fixed(text: string) {
    this.guarding = true;
    this.hush(true);
    if (!text.trim() || !this.childHere) return;
    void this.call.spoken(text);
    let timer: unknown = null;
    const late = new Promise<void>((resolve) => { timer = this.timers.set(20_000, resolve); });
    try { await Promise.race([this.options.mouth.sayFixed(text), late]); }
    catch { monitorProduct("maya.voice_provider_failed", { callId: this.call.id, mode: "voice" }); }
    finally { this.timers.clear(timer); }
  }

  private hush(on: boolean) {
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
    this.track((async () => {
      const check = () => runMathReview(checker, review, MATH_LIMIT_MS, undefined, MATH_LIMIT_MS, this.checks.signal);
      const first = await check();
      const second = first.verdict === "false" ? await check() : null;
      const result = second?.verdict === "true" ? { verdict: "unsure" as const, reason: `two checks disagreed: ${first.reason}` } : first;
      if (this.checks.signal.aborted) return;
      const fix = this.live.reviewed(text, result);
      this.options.onEvent?.("math", { verdict: result.verdict });
      if (fix && this.talking && !this.live.ended) {
        monitorProduct("maya.wrong_math", { callId: this.call.id, mode: "voice" });
        this.options.mouth.reply(fix);
      }
    })());
  }

  private leave(cause: LiveEnd) {
    if (this.going || this.over || this.guarding) return;
    this.going = { cause, at: this.timers.now(), asked: null };
  }

  private goodbye(cause: LiveEnd) {
    this.turns.finish();
    this.live.close(cause);
    this.save();
    void this.finish({ reason: "child_stopped" });
  }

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
    if (this.going) {
      const { going } = this;
      if (this.byeAt !== null && !busy && now - this.turns.lastSound >= GOODBYE_QUIET_MS) return this.goodbye(going.cause);
      if (going.asked === null && !busy && now - going.at >= 1_500) {
        going.asked = now;
        this.options.mouth.reply("Say one short warm goodbye now, with the word bye and no question.");
      }
      if (now - going.at >= GOODBYE_LIMIT_MS && !this.turns.mayaSpeaking) this.goodbye(going.cause);
      return;
    }
    if (this.byeAt !== null && session.solved !== null && !busy && now - Math.max(this.turns.lastSound, this.byeAt) >= AFTER_BYE_MS) return this.goodbye("maya_closed");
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
    this.commit();
    this.release();
    const generation = ++this.generation;
    this.childHere = false;
    this.opened = false;
    this.boardOn = false;
    this.turns.finish();
    this.log("left", { text: how });
    this.save();
    await this.call.connection("child_left");
    if (this.finishing || this.childHere || generation !== this.generation) return;
    if (this.call.lost) return this.finish({ detail: "the disconnect could not be saved" });
    this.clock("grace", how === "hang_up" ? REJOIN_AFTER_LEAVE_MS : RECONNECT_GRACE_MS, () =>
      void this.finish(how === "hang_up" ? { reason: "child_stopped" } : { detail: "the child's connection dropped and did not come back" }));
  }

  hangUp() { return this.finish({ reason: "child_stopped" }); }
  workerShutdown() { return this.finish({ detail: "the voice worker stopped" }); }

  finish(how: FinishOptions, limit = false): Promise<void> {
    this.finishing ??= Promise.resolve().then(async () => {
      for (const name of [...this.clocks.keys()]) this.stop(name);
      this.turns.finish();
      this.release();
      this.live.replied();
      this.checks.abort();
      this.hush(true);
      const closing = this.options.mouth.close().catch(() => {});
      let failed = this.call.lost;
      try {
        await this.drawing;
        if (this.childHere) {
          try { await this.options.board?.settled(); } catch { }
          await this.call.connection("child_left");
        }
        await this.call.connection("agent_left");
        if (limit) await this.call.limit();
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
  }
}
