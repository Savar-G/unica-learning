import type { Batch } from "@/lib/board";
import type { BoardSpeech } from "@/lib/board-speech";
import { limitsOf, type LiveEnd, type Severity } from "@/lib/maya";
import type { VoiceCall } from "@/lib/maya-call";
import type { LiveReader, LiveReading } from "@/lib/maya-live-ai";
import { liveOpening, type LiveSession } from "@/lib/maya-live";
import { runMathReview, type MathReviewer } from "@/lib/maya-math-review";
import type { FinishOptions } from "@/lib/maya-text";
import { SPEND_CLOSE, VOICE_METER_TICK_MS } from "@/lib/maya-spend";
import { CONNECTION_RENEW_MS, RECONNECT_GRACE_MS, REJOIN_AFTER_LEAVE_MS } from "@/lib/maya-voice";
import { monitorProduct } from "@/lib/product-monitoring";
import { realTimers, type CallUpdate, type Timers } from "./agent";
import { ChildWords, type ChildLine } from "./child-words";
import { GOODBYE, stalls } from "./live-listen";
import { LiveTurns, UNHEARD_MS } from "./live-turns";

export const CHECK_IN_MS = 30_000;
export const NO_RESPONSE_MS = 60_000;
export const GOODBYE_LIMIT_MS = 7_000;
export const GOODBYE_QUIET_MS = 1_000;
export const AFTER_BYE_MS = 3_500;
export const MATH_SETTLE_MS = 15_000;
export const LAST_WORDS_MS = 3_000;
export const AFTER_WORDS_MS = 1_000;
export const METER_LIMIT_MS = 8_000;
const FINISH_LIMIT_MS = 40_000;
export const CHECK_WAIT_MS = 5_000;
const CORRECTION_MS = 4_000;
const PAUSED = { say: [SPEND_CLOSE.paused.line], detail: SPEND_CLOSE.paused.detail };
export const MATH_LIMIT_MS = 9_000;
export const HOLD_MS = 2_500;
const TICK_MS = 100;
const GUIDANCE_MS = 20_000;
const CLOSING_LINE_MS = 10_000;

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

interface FinishMore { limit?: boolean; cause?: LiveEnd }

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
  private childOpen = false;
  private heardAt = -Infinity;
  private held: string[] = [];
  private readonly checks = new AbortController();
  private readonly pending = new Set<Promise<void>>();
  private readonly math = new Set<{ text: string }>();
  private readonly words: ChildWords;
  private alarmed = false;
  private recovered = false;
  private guarded: Promise<void> | null = null;
  private sealed = false;
  private gone = false;
  private correcting: number | null = null;
  private owedFix: string | null = null;

  constructor(private readonly call: VoiceCall, private readonly options: LiveCallOptions) {
    if (!call.live) throw new Error("this call was not opened for the live voice");
    this.live = call.live;
    this.segment = call.revision;
    const { timers } = this;
    this.words = new ChildWords({
      timers, reader: options.reader,
      talking: () => this.talking, before: () => this.lastSaid, hide: (text) => this.live.hide(text),
      line: (line) => this.line(line), judged: (line, reading) => this.judged(line, reading), changed: () => this.safety(),
    }, call.live.trace().turns.flatMap((t) => (t.kind === "child" ? [t.text] : [])));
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
    this.live.owes(this.words.unchecked);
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

  private recover() {
    if (this.recovered) return;
    this.recovered = true;
    this.words.reread(this.live.recover());
  }

  async agentJoined() {
    this.recover();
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
    this.recover();
    await this.charge();
    return this.finishing === null;
  }

  private meter() { this.clock("meter", VOICE_METER_TICK_MS, () => void this.charge()); }

  private async charge() {
    let timer: unknown = null;
    const late = new Promise<typeof PAUSED>((resolve) => { timer = this.timers.set(METER_LIMIT_MS, () => resolve(PAUSED)); });
    const close = await Promise.race([this.call.meter().catch(() => PAUSED), late]);
    this.timers.clear(timer);
    if (this.finishing || this.guarding) return;
    if (!close) return this.meter();
    this.guarding = true;
    this.quiet();
    await this.words.drain(() => this.soonWords());
    if (this.guarded) return void await this.guarded;
    await this.fixed(close.say.join(" "), CLOSING_LINE_MS);
    if (this.guarded) return void await this.guarded;
    await this.finish({ detail: close.detail ?? PAUSED.detail });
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

  modelFailed(fatal: boolean, code?: string) {
    if (this.over) return;
    this.log("model_error", { text: `${fatal ? "fatal" : "retry"}${code && /^[\w.-]{1,60}$/.test(code) ? `: ${code}` : ""}` });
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
    if (this.opened || !this.ready || !this.childHere || this.over || this.guarding || this.words.unjudged || this.words.worrying) return;
    this.opened = true;
    this.quiet();
    this.quietFrom = this.timers.now();
    const session = this.live.session;
    if (session.turns.some((t) => t.speaker === "maya")) {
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

  childAudio(samples: Int16Array, rate: number) { if (this.childHere && this.opened && !this.sealed) this.turns.child(samples, rate); }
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

  partial(text: string, id?: string) {
    if (!text.trim() || this.sealed) return;
    this.turns.transcript();
    if (this.talking) {
      if (!this.childOpen) this.turns.finish();
      this.hold();
      this.clock("held", HOLD_MS, () => this.release());
    }
    this.words.partial(text, id);
  }

  heard(text: string, id?: string) {
    if (!text.trim() || this.sealed) return;
    if (!this.turns.childSpeaking && this.turns.lastChild > 0) this.log("heard", { ms: this.timers.now() - this.turns.lastChild });
    this.words.heard(text, id);
  }

  private line({ text }: ChildLine) {
    const here = this.talking;
    this.turns.transcript();
    if (!this.childOpen) this.turns.finish();
    this.heardAt = this.timers.now();
    this.quietFrom = this.timers.now();
    this.checkedIn = false;
    this.followed = false;
    this.byeAt = null;
    if (this.going && this.going.cause !== "child_stopped") this.going = null;
    const heard = this.live.hear(text);
    if (here) {
      this.show(heard.board);
      if (heard.notes.length) this.options.mouth.think(heard.notes.join("\n").slice(0, 1400));
    }
    this.save();
    if (here && heard.leaving) this.leave("child_stopped");
    this.release();
  }

  private safety() {
    const on = this.words.worrying;
    const cleared = this.alarmed && !on;
    if (on && !this.alarmed) this.save();
    this.alarmed = on;
    this.quiet();
    if (cleared && this.talking) {
      const fix = this.owedFix ?? "";
      this.owedFix = null;
      this.options.mouth.reply(`${fix} Answer the last thing the child said, kindly and briefly.`.trim());
    }
    this.open();
  }

  private track(work: Promise<void>) {
    this.pending.add(work);
    void work.catch(() => {}).finally(() => this.pending.delete(work));
  }

  private async judged(line: ChildLine, result: LiveReading | null) {
    if (!result) {
      this.log("reader_failed");
      monitorProduct("maya.recovery_failed", { callId: this.call.id, mode: "voice", step: "safety" });
    }
    const severity = result ? result.safety : line.worry ? "concern" : null;
    if (severity) return this.guard(severity);
    if (!result) return this.guarding ? undefined : void this.finish({ detail: "the safety check did not answer" });
    if (result.unsafe) this.live.unsafe();
    this.save();
    if (result.leaving && this.talking) this.leave("child_stopped");
    this.safety();
  }

  private async guard(severity: Severity) {
    const raised = this.call.raise?.(severity);
    if (this.sealed || this.live.ended) {
      this.log("safety", { text: severity });
      this.save();
      return void await raised;
    }
    this.guarding = true;
    this.quiet();
    const out = this.live.guard(severity);
    this.save();
    this.guarded = this.childHere && !this.gone ? this.fixed(out.say.join(" "), GUIDANCE_MS) : Promise.resolve();
    await this.guarded;
    void this.finish({ reason: "child_stopped" });
  }

  private async fixed(text: string, limit: number) {
    this.guarding = true;
    this.quiet();
    if (!text.trim() || !this.childHere) return;
    void this.call.spoken(text);
    let timer: unknown = null;
    const late = new Promise<void>((resolve) => { timer = this.timers.set(limit, resolve); });
    try { await Promise.race([this.options.mouth.sayFixed(text), late]); }
    catch { monitorProduct("maya.voice_provider_failed", { callId: this.call.id, mode: "voice" }); }
    finally { this.timers.clear(timer); }
  }

  private quiet() {
    const on = !this.opened || this.guarding || this.finishing !== null || this.words.worrying;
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
      if (this.words.worrying) { this.owedFix = fix; return; }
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
    const checking = (from: number) => (this.math.size > 0 || this.words.unjudged) && now - from < CHECK_WAIT_MS;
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
    this.words.flush();
    this.release();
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
  workerShutdown() { this.gone = true; return this.finish({ detail: "the voice worker stopped" }); }

  private sleep(ms: number) { return new Promise<void>((resolve) => { this.timers.set(ms, resolve); }); }

  private soonWords() { return Math.max(this.turns.lastSpeech + LAST_WORDS_MS, this.words.lastAt + AFTER_WORDS_MS); }
  private lateWords() { return Math.max(this.turns.lastSpeech + UNHEARD_MS, this.words.lastAt + AFTER_WORDS_MS); }

  private async mathDone(until: number) {
    for (let wait = until - this.timers.now(); this.math.size && wait > 0; wait = until - this.timers.now()) await Promise.race([...this.pending, this.sleep(Math.min(wait, 500))]);
  }

  finish(how: FinishOptions, more: FinishMore = {}): Promise<void> {
    this.finishing ??= Promise.resolve().then(async () => {
      for (const name of [...this.clocks.keys()]) this.stop(name);
      this.quiet();
      this.turns.finish();
      const from = this.timers.now();
      await this.words.drain(() => this.lateWords());
      this.release();
      this.live.replied();
      await this.mathDone(from + MATH_SETTLE_MS);
      if (this.guarded) await this.guarded;
      while ((this.words.open || this.words.unjudged) && this.timers.now() - from < FINISH_LIMIT_MS) {
        await this.words.drain(() => this.words.lastAt + AFTER_WORDS_MS);
        if (this.guarded) await this.guarded;
      }
      this.checks.abort();
      for (const { text } of this.math) this.live.reviewed(text, { verdict: "unsure", reason: "the call ended before the check answered" });
      this.math.clear();
      if (more.cause && !this.live.ended) this.live.close(more.cause);
      this.sealed = true;
      this.words.seal();
      this.live.owes(this.words.unchecked);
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
    if (this.words.unjudged) await this.words.drain(() => this.lateWords());
    if (this.guarded) await this.guarded;
    if (this.finishing) return this.finishing;
    if (this.childHere) return;
    for (const name of [...this.clocks.keys()]) this.stop(name);
    this.finishing = Promise.resolve();
    await this.options.mouth.close().catch(() => {});
    await this.call.release?.();
  }
}
