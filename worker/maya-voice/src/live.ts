import type { BoardSpeech } from "@/lib/board-speech";
import { limitsOf, type LiveEnd, type Severity } from "@/lib/maya";
import type { VoiceCall } from "@/lib/maya-call";
import type { LiveReader, LiveReading } from "@/lib/maya-live-ai";
import { liveOpening, type HeldLine, type LiveSession } from "@/lib/maya-live";
import type { LiveCheck } from "@/lib/maya-live-math";
import { needsReading } from "@/lib/maya-live-safety";
import type { MathReviewer } from "@/lib/maya-math-review";
import type { FinishOptions } from "@/lib/maya-text";
import { VOICE_METER_TICK_MS } from "@/lib/maya-spend";
import { CONNECTION_RENEW_MS, RECONNECT_GRACE_MS, REJOIN_AFTER_LEAVE_MS } from "@/lib/maya-voice";
import { monitorProduct } from "@/lib/product-monitoring";
import { realTimers, type CallUpdate, type Timers } from "./agent";
import { Clocks } from "./clocks";
import { ChildWords, KEEP_MS, type ChildLine } from "./child-words";
import { FirstWords } from "./live-first";
import { Captions, Drawings } from "./live-screen";
import { LEAST_LAG_MS, MOST_LAG_MS } from "./live-hearing";
import { FROZE, GOODBYE, LineRetry, SAY_AGAIN, stalls, wholeSentence } from "./live-listen";
import { CHECK_WAIT_MS, MATH_LIMIT_MS, SpokenMath } from "./live-math";
import type { LiveMouth } from "./live-mouth";
import { HeldMoney, PAUSED, within } from "./live-pay";
import { AFTER_BYE_MS, AFTER_WORDS_MS, ANSWER_MS, ANSWERED_MS, CHECK_IN_MS, CLOSE_LIMIT_MS, CLOSING_LINE_MS, FINISH_LIMIT_MS, FIRST_WORDS_MS, GOODBYE_LIMIT_MS, GOODBYE_QUIET_MS, GUIDANCE_MS, HOLD_MS, LAST_WORDS_MS, LATE_WORDS_MS, MATH_SETTLE_MS, METER_LIMIT_MS, NO_RESPONSE_MS, REOPENED_MS, SPOKEN_LIMIT_MS, TICK_MS } from "./live-times";
import { LiveTurns, UNHEARD_MS } from "./live-turns";

export { CHECK_IN_MS, METER_LIMIT_MS, NO_RESPONSE_MS } from "./live-times";

export interface LiveCallOptions {
  mouth: LiveMouth;
  board?: BoardSpeech;
  reader: LiveReader | null;
  checker: MathReviewer<LiveCheck> | null;
  notify(update: CallUpdate): void;
  closed?(): Promise<void>;
  timers?: Timers;
  firstWordsMs?: number;
  onEvent?(kind: string, detail: Record<string, unknown>): void;
}

export class LiveCallRun {
  readonly segment: number;
  readonly turns: LiveTurns;
  private readonly live: LiveSession;
  private readonly clocks: Clocks;
  private finishing: Promise<void> | null = null;
  private childHere = false;
  private ready = false;
  private opened = false;
  private generation = 0;
  private hushed = true;
  private cutOff = false;
  private guarding = false;
  private going: { cause: LiveEnd; from: number; at: number; asked: number | null } | null = null;
  private byeAt: number | null = null;
  private quietFrom: number;
  private checkedIn = false;
  private followed = false;
  private followUp = false;
  private wrapped = false;
  private lastSaid: string | null = null;
  private readonly drawings: Drawings;
  private readonly captions: Captions;
  private childOpen = false;
  private heardAt = -Infinity;
  private held: HeldLine[] = [];
  private readonly math: SpokenMath;
  private readonly words: ChildWords;
  private alarmed = false;
  private recovered = false;
  private guarded: Promise<void> | null = null;
  private sealed = false;
  private gone = false;
  private leftAt: number | undefined;
  private leaving = false;
  private readonly retry = new LineRetry({ now: () => this.timers.now(), reopen: () => this.options.mouth.reopen?.(), down: () => !!this.options.mouth.down?.(), behind: () => !!this.options.mouth.behind?.() });
  private readonly first = new FirstWords({ now: () => this.timers.now(), waitMs: () => this.options.firstWordsMs ?? FIRST_WORDS_MS, changed: () => this.quiet(), invite: () => { this.quietFrom = this.timers.now(); this.ask(liveOpening(this.live.session, (text) => this.live.hide(text))); } });
  private readonly worries: ChildLine[] = [];
  private readonly starts: number[] = [];
  private lineFrom: number | null = null;
  private deaf = false;
  private joined = false;
  private letGo: () => void = () => {};
  private readonly heardOut = new Promise<void>((resolve) => { this.letGo = resolve; });
  private readonly money: HeldMoney;

  constructor(private readonly call: VoiceCall, private readonly options: LiveCallOptions) {
    if (!call.live) throw new Error("this call was not opened for the live voice");
    this.live = call.live;
    this.segment = call.revision;
    const { timers } = this;
    this.clocks = new Clocks(timers);
    this.words = new ChildWords({
      timers, reader: options.reader,
      talking: () => this.talking, before: (from) => this.turns.waitingBefore(from, this.held) ?? this.lastSaid, answered: (after, before) => this.spokeBetween(after, before), hide: (text) => this.live.hide(text),
      line: (line) => this.line(line), judged: (line, reading) => this.judged(line, reading), changed: () => this.safety(), keep: () => this.save(),
    }, call.live.trace().turns.flatMap((t) => (t.kind === "child" ? [t.text] : [])));
    this.math = new SpokenMath({
      callId: call.id, timers, checker: options.checker, live: call.live, onEvent: options.onEvent,
      talking: () => this.talking, muted: () => this.alarmed || this.words.worrying, busy: () => this.busy, mayaAt: () => this.turns.lastMaya, childAt: () => this.turns.lastChild, unheard: () => this.unheard || this.words.open || this.turns.childWaits, brokenAt: () => this.retry.broke(), drowning: () => this.turns.listening, mutedSince: (at) => this.turns.mutedSince(at), lost: (mark) => this.turns.lost(mark), reply: (text) => { this.followUp = false; options.mouth.reply(text); }, save: () => this.save(),
    });
    this.money = new HeldMoney(timers, () => call.cover?.());
    this.drawings = new Drawings({ callId: call.id, segment: this.segment, board: options.board, over: () => this.finishing !== null || this.guarding, refused: (ids) => call.boardRefused?.(ids) });
    this.captions = new Captions((more) => options.notify({ revision: call.revision, segment: this.segment, ended: false, ...more }));
    this.quietFrom = this.timers.now();
    this.turns = new LiveTurns({
      began: (from) => { this.starts.push(from); this.first.done(); this.followUp = false; },
      sentence: (text, from, to) => {
        if (!this.childOpen && !this.turns.childWaits) return this.said({ text, from, to });
        this.held.push({ text, from, to });
        this.save();
      },
      replyEnd: () => { this.live.replied(); this.quietFrom = this.timers.now(); this.save(); this.follow(); },
      replied: (ms) => {
        this.log("reply", { ms });
        if (this.heardAt <= this.turns.lastChild) this.hold();
      },
      stopped: (ms) => this.log("stop", { ms }),
      unheard: () => {
        if (!this.talking) return;
        this.log("unheard");
        this.retry.ask();
        this.clocks.start("answer", ANSWERED_MS, () => { if (this.talking) this.retry.unanswered(Math.max(this.words.lastAt, this.turns.lastMaya)); });
        this.ask(SAY_AGAIN);
      },
      ignored: () => { if (this.talking) this.retry.ignored(); },
    }, () => this.timers.now(), () => options.mouth.queued?.(), () => this.words.unjudged);
  }

  private get timers() { return this.options.timers ?? realTimers; }
  private get talking() { return this.childHere && this.opened && !this.finishing && !this.guarding; }
  private get unheard() { return this.turns.lastSpeech > this.words.heardTo + MOST_LAG_MS - LEAST_LAG_MS; }
  private get over() { return this.finishing !== null || this.leaving || this.live.ended; }
  private spokeBetween(after: number, before: number) { return this.starts.some((at) => at > after && at + ANSWER_MS <= before); }

  private log(kind: Parameters<LiveSession["log"]>[0], more: { ms?: number; text?: string } = {}) {
    this.live.log(kind, more);
    this.options.onEvent?.(kind, more.ms === undefined ? {} : { ms: Math.round(more.ms) });
  }

  private save() {
    this.live.owes(this.words.unchecked, [...this.held, ...this.turns.unsaid]);
    const lines = this.call.lines?.() ?? [];
    void this.call.save?.().then(() => {
      if (this.call.lost && !this.finishing) return void this.finish({ detail: "the call could not be saved" });
      if (!this.finishing) this.captions.tell(lines);
    }, () => {});
  }

  private recover() {
    if (this.recovered) return;
    this.recovered = true;
    this.words.reread(this.live.recover());
    this.math.recover();
  }

  async agentJoined() {
    this.recover();
    this.joined = true;
    void this.call.connection("agent_left");
    await this.call.connection("agent_joined");
    if (this.call.lost) return this.finish({ detail: "the connection could not be saved" });
    const renew = () => this.clocks.start("lease", CONNECTION_RENEW_MS, () => void (async () => {
      await this.call.connection("agent_joined");
      if (this.finishing) return;
      if (this.call.lost) return this.finish({ detail: "the connection lease could not be saved" });
      renew();
    })());
    if (!this.finishing) renew();
    if (!this.clocks.has("meter")) await this.charge();
    if (!this.finishing) this.clocks.every("tick", TICK_MS, () => this.tick(), () => !this.finishing);
  }

  async reserve(): Promise<boolean> {
    this.recover();
    await this.charge();
    return this.finishing === null;
  }

  private meter() { this.clocks.start("meter", VOICE_METER_TICK_MS, () => void this.charge()); }

  private async charge() {
    if (this.live.ended) return this.guarding ? undefined : this.finish({ reason: "child_stopped" });
    const close = await within(this.timers, METER_LIMIT_MS, this.call.meter().catch(() => PAUSED), PAUSED);
    if (!close) { this.words.readOwed(); this.math.readOwed(); }
    if (this.finishing || this.guarding) return;
    if (!close) return this.meter();
    this.guarding = true;
    this.money.keep();
    this.quiet();
    await this.payOwed();
    await this.words.drain(() => this.soonWords());
    if (this.guarded) return void await this.guarded;
    await this.fixed(close.say.join(" "), CLOSING_LINE_MS);
    if (this.guarded) return void await this.guarded;
    await this.finish({ detail: close.detail ?? PAUSED.detail });
  }

  private async payOwed() {
    if (!this.words.owes && !this.math.owes) return;
    const paid = await this.money.once();
    this.words.readOwed();
    if (paid) this.math.readOwed();
  }

  modelReady() {
    if (this.ready) return this.reopened(this.timers.now());
    this.ready = true;
    this.open();
  }

  private reopened(at: number) {
    if (this.first.quiet) return;
    if (this.turns.lastChild <= this.turns.lastMaya && wholeSentence(this.lastSaid)) return;
    this.clocks.start("reopened", REOPENED_MS, () => { if (this.talking && !this.first.quiet && !this.busy && !this.words.open && Math.max(this.words.lastAt, this.turns.lastSound) < at) this.ask(FROZE); });
  }

  modelFailed(fatal: boolean, code?: string) {
    if (this.over) return;
    this.log("model_error", { text: `${fatal ? "fatal" : "retry"}${code && /^[\w.-]{1,60}$/.test(code) ? `: ${code}` : ""}` });
    monitorProduct(fatal ? "maya.voice_provider_failed" : "maya.voice_provider_retry", { callId: this.call.id, mode: "voice" });
    if (fatal) void this.finish({ detail: "the voice provider failed" });
  }

  async childJoined() {
    if (this.finishing || this.leaving || this.childHere) return;
    const generation = ++this.generation;
    this.childHere = true;
    this.captions.restart();
    this.clocks.stop("grace");
    const row = this.call.connection("child_joined"), board = this.drawings.connect();
    if (!this.live.ended && !this.call.lost) this.open();
    if (!(await board) && generation === this.generation && this.childHere) return this.finish({ detail: "the board could not connect" });
    await row;
    if (generation !== this.generation || this.finishing) return;
    if (this.call.lost) return this.finish({ detail: "the connection could not be saved" });
    if (this.live.ended) return this.finish({ reason: "child_stopped" });
    this.open();
  }

  private open() {
    if (this.opened || !this.ready || !this.childHere || this.over || this.guarding || this.words.unjudged || this.words.worrying) return;
    this.opened = true;
    this.quietFrom = this.timers.now();
    const session = this.live.session;
    const rejoins = session.turns.some((t) => t.speaker === "maya");
    this.first.open(rejoins);
    if (rejoins) {
      this.log("rejoined");
      this.options.mouth.reply(this.live.recap(this.math.owed()));
      return this.limit();
    }
    void (async () => {
      const out = await this.live.start();
      this.drawings.show(out.board);
      this.first.started(session.turns.length > 0);
      this.limit();
      this.save();
    })();
  }

  private ask(text: string) { this.first.done(); this.followUp = false; this.options.mouth.reply(text); }

  private limit() {
    const session = this.live.session;
    if (session.startedAt !== null) this.clocks.start("limit", session.startedAt + limitsOf(session).endAtMs - this.timers.now(), () => void this.finish({}, { limit: true }));
  }

  childAudio(samples: Int16Array, rate: number) {
    if (this.deaf) return;
    if (!this.childHere || !this.opened) { this.first.early(samples, rate); return this.turns.sound(samples); }
    this.turns.child(samples, rate);
    if (this.turns.childSpeaking) { this.first.heard(); this.followUp = false; }
    this.cut();
  }
  mayaAudio(samples: Int16Array, rate?: number, hushed = false) { this.cut(); return this.turns.maya(samples, rate, hushed || this.silent || this.turns.listening); }
  get silent() { return this.hushed || !this.opened || !this.childHere; }

  delta(text: string, from?: number) {
    if ((this.silent || this.over) && !this.turns.wasHeard(from)) return;
    if (!this.turns.replying && this.turns.awaiting && this.heardAt <= this.turns.lastChild) this.hold();
    this.turns.delta(text, from);
    if (!this.clocks.has("words")) this.clocks.start("words", KEEP_MS, () => { if (this.turns.unsaid.length) this.save(); });
  }

  private hold(again = false) {
    if (this.over || (this.childOpen && !again)) return;
    this.childOpen = true;
    this.clocks.start("held", HOLD_MS, () => this.release());
  }

  private settleWords() { this.turns.finish(Infinity); this.release(); }
  private release(before = Infinity) {
    this.clocks.stop("held");
    this.childOpen = false;
    this.letOut(before);
  }

  private letOut(before: number) {
    const held = this.held.filter((x) => x.from < before);
    this.held = this.held.filter((x) => x.from >= before);
    for (const line of held) this.said(line);
    if (held.length && !this.turns.replying && !this.turns.pending) this.live.replied();
  }

  partial(text: string, id?: string, from?: number, to?: number, piece?: number, early?: number) {
    if (!text.trim() || this.sealed) return;
    this.followUp = false; this.turns.transcript();
    this.first.heard();
    const worry = this.words.worries(text, id);
    this.cut(worry || this.cutting);
    if (this.talking) {
      if (!this.childOpen) this.turns.cutIn(from);
      this.hold(true);
    }
    this.words.partial(text, id, from, to, piece, early); this.followUp = false;
    if (worry) this.quiet();
  }

  heard(text: string, id?: string, from?: number, to?: number) {
    if (!text.trim() || this.sealed) return;
    this.followUp = false;
    if (!this.finishing && !this.turns.childSpeaking && this.turns.lastChild > 0) this.log("heard", { ms: this.timers.now() - this.turns.lastChild });
    this.words.heard(text, id, from, to);
  }

  private line(line: ChildLine, { text, from, to, steps } = line) {
    this.followUp = false; this.turns.transcript();
    this.first.heard();
    if (this.words.worrying) this.quiet();
    else this.cut();
    this.turns.cutIn(from, !this.childOpen); this.followUp = false;
    this.release(-Infinity);
    this.heardAt = this.quietFrom = this.timers.now();
    this.turns.after(to, () => {
      line.told = true;
      this.letOut(to);
      const here = this.talking, apart = this.lineFrom === null || this.spokeBetween(this.lineFrom, from);
      this.lineFrom = from;
      this.checkedIn = this.followed = this.followUp = false;
      this.byeAt = null;
      if (this.going && this.going.cause !== "child_stopped") this.going = null;
      const heard = this.live.hear(text, apart, { from, steps });
      this.math.again(this.live.changed(this.words.loose));
      if (here || !this.childHere) this.drawings.show(heard.board);
      if (here && heard.notes.length) this.options.mouth.think(heard.notes.join("\n").slice(0, 1400));
      this.save();
      if (here && heard.leaving) this.leave("child_stopped");
      if (!this.childOpen) this.release();
      if (this.alarmed) this.safety();
    }, this.childHere ? undefined : to);
  }

  private safety() {
    const on = this.words.worrying, cleared = this.alarmed && !on;
    if (cleared && this.turns.childWaits) return;
    if (on && !this.alarmed) this.save();
    this.alarmed = on;
    this.quiet();
    if (on) this.turns.settle();
    if (cleared && this.talking) this.ask(`${this.math.owed()} Answer the last thing the child said, kindly and briefly.`.trim());
    this.open();
  }

  private async judged(line: ChildLine, result: LiveReading | null) {
    if (!result) { monitorProduct("maya.recovery_failed", { callId: this.call.id, mode: "voice", step: "safety" }); this.log("reader_failed"); }
    const severity = result ? result.safety : line.worry ? "concern" : null;
    if (severity) {
      this.worries.push(line);
      return this.guard(severity);
    }
    if (!result) return this.guarding ? undefined : void this.finish({ detail: "the safety check did not answer" });
    if (result.leaving && this.talking) this.leave("child_stopped");
    if (!line.told) { this.turns.after(line.to, () => void this.judged(line, result)); return this.safety(); }
    if (result.unsafe) this.live.unsafe();
    if (result.helped) this.live.helped();
    this.save();
    this.safety();
  }

  private async guard(severity: Severity) {
    void this.call.raise?.(severity);
    if (this.sealed || this.live.ended) {
      this.log("safety", { text: severity });
      return this.save();
    }
    this.guarding = true;
    this.quiet();
    this.money.keep();
    this.settleWords();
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
    await within(this.timers, SPOKEN_LIMIT_MS, this.call.spoken(text).catch(() => {}), undefined);
    try { await within(this.timers, limit, this.options.mouth.sayFixed(text), undefined); }
    catch { monitorProduct("maya.voice_provider_failed", { callId: this.call.id, mode: "voice" }); }
  }

  private get cutting() { return this.guarding || this.alarmed || this.words.worrying || this.first.quiet || (this.talking && this.turns.listening); }

  private quiet() {
    const on = !this.opened || this.first.quiet || this.guarding || this.finishing !== null || this.alarmed || this.words.worrying;
    if (on !== this.hushed) this.options.mouth.hush(this.hushed = on);
    this.cut();
  }

  private cut(on = this.cutting) {
    if (on !== this.cutOff) { this.cutOff = on; this.turns.unplayed(this.options.mouth.cut?.(on)); if (!on) this.retryFollow(); }
  }
  private retryFollow() { if (this.followUp && !this.cutOff && !this.turns.replying && !this.turns.pending && !this.turns.unsure) this.follow(); }

  private said({ text, from, to }: HeldLine) {
    this.lastSaid = text;
    const { board, review, spot } = this.live.say(text, from, this.words.loose, to);
    if (this.live.ended) return;
    this.drawings.show(board);
    if (GOODBYE.test(text)) this.byeAt = this.timers.now();
    this.math.check(spot, review);
  }

  private get busy() { return this.turns.mayaSpeaking || this.turns.childSpeaking || this.turns.replying || this.turns.pending; }

  private follow() {
    if (this.followed || !this.talking || this.going || this.childOpen || this.words.open || this.turns.childWaits || this.turns.childSpeaking || this.alarmed || this.words.worrying || this.first.quiet || !this.lastSaid || !stalls(this.lastSaid)) return void (this.followUp = false);
    if (this.turns.listening || this.cutOff) return void (this.followUp = this.turns.yielding);
    this.followUp = false; this.followed = true;
    this.options.mouth.reply("You said you would check, and the child is waiting. Say now, in one or two short sentences, whether what they said is right and why, then go on. Don't say you are checking.");
  }

  private leave(cause: LiveEnd) {
    if (this.going || this.over || this.guarding) return;
    this.going = { cause, from: this.timers.now(), at: this.timers.now(), asked: null };
  }

  private goodbye(cause: LiveEnd) { void this.finish({ reason: "child_stopped" }, { cause }); }

  private tick() {
    this.cut(); this.turns.tick(this.retry.broke()); this.cut(); this.retryFollow();
    if (!this.talking || this.live.ended) return;
    const { busy } = this, now = this.timers.now(), session = this.live.peek;
    if (!this.wrapped && session.startedAt !== null && now - session.startedAt >= limitsOf(session).closingAtMs) {
      this.wrapped = true;
      this.log("closing");
      this.options.mouth.think("The call ends in about a minute. Finish this thought, start nothing new, and say a kind goodbye.");
    }
    if (this.math.holding(!!this.going)) return void (this.going &&= { ...this.going, at: now, asked: null });
    const checking = (from: number) => (this.math.open || this.words.unjudged) && now - Math.max(from, this.retry.broke()) < CHECK_WAIT_MS;
    if (this.going) {
      const { going } = this;
      if (this.byeAt !== null && !busy && now - this.turns.lastSound >= GOODBYE_QUIET_MS && !checking(Math.max(this.turns.lastSound, this.byeAt))) return this.goodbye(going.cause);
      if (going.asked === null && !busy && now - going.at >= 1_500) {
        going.asked = now;
        this.ask("Say one short warm goodbye now, with the word bye and no question.");
      }
      const late = now - going.at - GOODBYE_LIMIT_MS;
      if (late >= 0 && !this.turns.mayaSpeaking && (!busy || late >= CHECK_WAIT_MS) && !checking(going.from + GOODBYE_LIMIT_MS)) this.goodbye(going.cause);
      return;
    }
    if (this.byeAt !== null && session.solved !== null && !busy && now - Math.max(this.turns.lastSound, this.byeAt) >= AFTER_BYE_MS && !checking(Math.max(this.turns.lastSound, this.byeAt) + AFTER_BYE_MS)) return this.goodbye("maya_closed");
    if (busy) return;
    const quiet = now - Math.max(this.quietFrom, this.turns.lastSound);
    if (this.first.waiting) return this.words.open || this.words.worrying ? undefined : this.first.wait(quiet, this.heardAt === -Infinity, this.turns.unclear, this.turns.lastChild, Math.min(this.heardAt, this.words.heardTo + MOST_LAG_MS - LEAST_LAG_MS));
    if (!this.checkedIn && quiet >= CHECK_IN_MS) {
      this.checkedIn = true;
      this.quietFrom = now;
      this.log("check_in");
      this.options.mouth.reply("The child has been quiet for a while. In one short kind sentence, say there's no rush and you can help if they want. No hint and no new question.");
    } else if (this.checkedIn && quiet >= NO_RESPONSE_MS) this.leave("no_response");
  }

  async childLeft(how: "hang_up" | "dropped") {
    if (this.finishing) this.leftAt ??= this.timers.now();
    if (this.finishing || !this.childHere) return;
    this.words.flush();
    this.release();
    const generation = ++this.generation;
    this.childHere = false;
    this.opened = false;
    this.first.left(); this.followUp = false;
    this.drawings.off();
    this.turns.leave();
    this.quiet();
    this.math.dropped();
    this.log("left", { text: how });
    this.save();
    await this.call.connection("child_left");
    if (this.finishing || this.childHere || generation !== this.generation) return;
    if (this.call.lost) return this.finish({ detail: "the disconnect could not be saved" });
    this.clocks.start("grace", how === "hang_up" ? REJOIN_AFTER_LEAVE_MS : RECONNECT_GRACE_MS, () =>
      void this.finish(how === "hang_up" ? { reason: "child_stopped" } : { detail: "the child's connection dropped and did not come back" }));
  }

  private quit(how: FinishOptions) { this.gone = true; this.leftAt ??= this.timers.now(); return this.finish(how); }
  hangUp() { return this.quit({ reason: "child_stopped" }); }
  workerShutdown() { return this.quit({ detail: "the voice worker stopped" }); }
  async closing() {
    if (!this.joined) return this.finishing ? this.heardOut : undefined;
    void this.workerShutdown();
    await this.heardOut;
  }

  private soonWords() { return Math.max(this.turns.lastSpeech + LAST_WORDS_MS, this.words.lastAt + AFTER_WORDS_MS); }
  private lateWords() {
    if (this.unheard) this.retry.closing(this.turns.speechFrom, this.turns.lastChild);
    return Math.max(this.retry.broke(this.unheard) + UNHEARD_MS, this.unheard ? this.turns.lastSpeech + LATE_WORDS_MS : 0, this.words.lastAt + AFTER_WORDS_MS);
  }

  private async lastWords() {
    await this.payOwed();
    const from = this.timers.now(), until = from + FINISH_LIMIT_MS;
    const due = () => Math.max(from + (this.childHere && !this.gone ? UNHEARD_MS : LATE_WORDS_MS), this.lateWords(), this.words.lastAt > from ? this.words.lastAt + UNHEARD_MS : 0);
    const settled = () => !this.words.open && !this.words.unjudged && this.timers.now() >= due();
    do {
      await this.words.drain(due, until);
      this.settleWords();
      this.live.replied();
      await this.math.done(Math.max(from + MATH_SETTLE_MS, this.timers.now() + MATH_LIMIT_MS));
      if (this.guarded) await this.guarded;
    } while (!settled() && this.timers.now() < until);
    this.deaf = true;
    if (!settled()) await this.words.drain(due);
    if (this.guarded) await this.guarded;
  }

  private async handOver() {
    if (!this.call.lost) return;
    if (!this.worries.length && !needsReading(this.words.unchecked.map((x) => x.text))) return;
    const left = this.words.inContext(this.worries).map((text) => this.live.hide(text));
    await Promise.all([this.call.raise?.("concern"), this.call.keepWords?.(left)]);
  }

  finish(how: FinishOptions, more: { limit?: boolean; cause?: LiveEnd } = {}): Promise<void> {
    return this.finishing ??= Promise.resolve().then(async () => {
      this.clocks.stopAll();
      this.clocks.every("lease", CONNECTION_RENEW_MS, () => void this.call.save?.(), () => !this.call.lost);
      this.quiet();
      this.turns.finish();
      this.money.keep();
      await this.lastWords();
      this.gone = true;
      this.letGo();
      const closing = this.options.mouth.close().catch(() => {});
      await within(this.timers, CLOSE_LIMIT_MS, closing, undefined);
      if (this.words.open || this.words.unjudged) await this.words.drain(() => 0, this.timers.now());
      this.settleWords();
      this.math.stop();
      if (more.cause && !this.live.ended) this.live.close(more.cause);
      this.sealed = true;
      this.words.seal();
      this.live.owes(this.words.unchecked);
      let failed = this.call.lost;
      try {
        await within(this.timers, CLOSE_LIMIT_MS, this.drawings.settled(this.childHere), undefined).finally(() => this.clocks.stop("lease"));
        if (this.childHere) await this.call.connection("child_left", this.leftAt);
        await this.call.connection("agent_left");
        if (more.limit && !this.live.ended) await this.call.limit();
        else await this.call.end(how);
        failed ||= this.call.lost;
      } catch { failed = true; }
      this.money.stop();
      const safe = this.handOver();
      if (!this.call.replaced) this.options.notify({ revision: this.call.revision, segment: this.segment, ended: !failed, ...(failed ? { error: "technical_issue" as const } : {}) });
      await Promise.all([closing, safe]);
      await this.call.kept?.();
      await this.options.closed?.();
    }).finally(() => this.clocks.stop("lease"));
  }

  get done() { return this.finishing; }

  async standDown() {
    if (this.finishing) return this.finishing;
    if (this.childHere) return;
    await this.payOwed();
    const drain = async () => { if (this.words.unjudged || this.words.open || this.unheard) await this.words.drain(() => this.lateWords(), this.timers.now() + LATE_WORDS_MS + AFTER_WORDS_MS); };
    await drain();
    if (this.childHere) return;
    this.leaving = true;
    const closing = this.options.mouth.close().catch(() => {});
    await within(this.timers, CLOSE_LIMIT_MS, closing, undefined);
    await drain();
    if (this.guarded) await this.guarded;
    if (this.finishing) return this.finishing;
    this.clocks.stopAll();
    this.finishing = Promise.resolve();
    this.letGo();
    this.money.stop();
    await closing;
    await this.call.release?.();
    await this.call.kept?.();
  }
}
