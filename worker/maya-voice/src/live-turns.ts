import type { HeldLine } from "@/lib/maya-live";
import { HEARD_AFTER_MS } from "@/lib/maya-live-talk";
import { HOLD_MS } from "./live-times";

export const CHILD_LEVEL = 450;
export const MAYA_LEVEL = 110;
const FAINT_LEVEL = 100;
export const REPLY_END_MS = 700;
export const ONSET_MS = 200;
const HELD_MS = 300;
const OVERLAP_MS = 400;
export const YIELD_AFTER_MS = 120;
export const YIELD_GAP_MS = 60;
const YIELD_END_MS = 100;
const LISTEN_MS = 500;
const NOISE_MS = 3_000;
export const NOISE_END_MS = 2_500;
const NO_SOUND_MS = 300;
const HEARD_FROM_MS = 850;
const HEARD_TO_MS = 1_200;
const HEARD_FOR_MS = 100;
const CUT_MS = 60;
const SPANS_KEPT = 60;
const MAYA_RATE = 24_000;
export const GAP = "…";
export const UNHEARD_MS = 6000;
export const IGNORED_MS = 12_000;
const SPEECH_MS = 800;
const MOST_QUEUED_MS = 10_000;

export interface LiveTurnEvents {
  began(from: number): void;
  sentence(text: string, from: number, to: number): void;
  replyEnd(): void;
  replied(ms: number): void;
  stopped(ms: number): void;
  unheard(): void;
  ignored?(): void;
}

export const loud = (samples: Int16Array, level: number): boolean => {
  if (!samples.length) return false;
  let power = 0;
  let count = 0;
  for (let i = 0; i < samples.length; i += 4) { power += samples[i] * samples[i]; count++; }
  return power > count * level * level;
};

interface Piece { text: string; at: number; mark: number; sure: boolean }
interface Line { parts: Piece[]; from: number }
interface After { run(): void; by: number }

const lineOf = ({ parts, from }: Line): Required<HeldLine> => ({ text: parts.map((x) => x.text).join("").replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim(), from, to: parts.at(-1)!.at });
const isLine = (x: Line | After | null): x is Line => !!x && "parts" in x;
const isAfter = (x: Line | After | null): x is After => !!x && "run" in x;
const saysWords = ({ text }: HeldLine) => /[\p{L}\p{N}]/u.test(text);

const COMPLETE = /^([\s\S]*?[.!?]["')\]]*)\s+(?=\S)/;

export class LiveTurns {
  private words = "";
  private parts: Piece[] = [];
  private ready: (Line | After | null)[] = [];
  private wordsFrom = 0;
  private wordsHeard = 0;
  private wordsTo = 0;
  private lastDelta = -Infinity;
  private mayaFrom = -Infinity;
  private mayaAt = -Infinity;
  private cutAt = -Infinity;
  private childFrom = -Infinity;
  private childAt = -Infinity;
  private childMs = 0;
  private loudAt = -Infinity;
  private speechAt = -Infinity;
  private waiting = false;
  private over: number | null = null;
  private unheardMs = 0;
  private ignoredMs = 0;
  private ignoredFrom = 0;
  private soundAt: number | null = null;
  private open = false;
  private spans: { from: number; to: number; muted: boolean }[] = [];
  private talkMs = 0;
  private talkFrom = -Infinity;
  private talkCounted = 0;
  private quietMs = 0;
  private restMs = 0;
  private yields = false;
  private listens = false;
  private talkedAt = -Infinity;
  private wordlessMs = 0;
  private frameAt = -Infinity;
  private late: Piece[] = [];
  private dropped = false;
  private lastMark = Infinity;
  constructor(private readonly events: LiveTurnEvents, private readonly now: () => number, private readonly queued: () => number | undefined = () => undefined, private readonly unjudged: () => boolean = () => false) {}

  get mayaSpeaking() { return this.now() - this.mayaAt < HELD_MS; }
  get childSpeaking() { return this.now() - this.childAt < HELD_MS && this.childMs >= ONSET_MS; }
  get unclear() { return !this.noise && this.unheardMs >= SPEECH_MS && this.now() - this.loudAt < UNHEARD_MS; }
  private get noise() { return this.wordlessMs >= NOISE_MS; }
  private get hears() { return !this.noise && this.now() - this.frameAt < NO_SOUND_MS; }
  get yielding() { return this.yields && this.hears; }
  get listening() { return (this.yields || this.listens) && this.hears; }
  private get childSounds() { return this.listening || (this.talkMs > 0 && this.now() - this.frameAt < NO_SOUND_MS); }
  get lastSpeech() { return this.speechAt; }
  get speechFrom() { return this.soundAt ?? this.speechAt; }
  get awaiting() { return this.waiting; }
  get replying() { return this.open; }
  get pending() { return this.ready.length > 0; }
  get unsure() { return this.late.length > 0; }
  private get startsAt() { return this.words.trim() ? this.wordsHeard : this.late[0] && this.late[0].mark + HEARD_AFTER_MS; }
  get childWaits() { return this.ready.some(isAfter); }
  private get queuedLines() { return this.ready.filter(isLine).map(lineOf).filter(saysWords); }
  waitingBefore(from: number, held: readonly HeldLine[]) { return [...held, ...this.queuedLines].findLast((x) => x.from + HEARD_AFTER_MS < from)?.text; }
  get unsaid(): HeldLine[] {
    const text = this.words.trim();
    return [...this.queuedLines, ...(text ? [{ text: /[.!?…]["')\]]*$/.test(text) ? text : `${text} ${GAP}`, from: this.wordsFrom, to: this.wordsTo }] : [])];
  }
  get lastSound() { return Math.max(this.mayaAt, this.childAt); }
  get lastChild() { return this.childAt; }
  get lastMaya() { return this.mayaAt; }

  sound(samples: Int16Array) {
    if (!loud(samples, FAINT_LEVEL)) return;
    this.speechAt = this.now();
    this.soundAt ??= this.speechAt;
  }

  child(samples: Int16Array, rate: number) {
    const talking = loud(samples, CHILD_LEVEL), ms = (samples.length * 1000) / rate;
    this.giveWay(talking, ms);
    this.sound(samples);
    if (!talking) return;
    const now = this.now();
    this.loudAt = now;
    this.unheardMs += ms;
    if (!this.ignoredMs) this.ignoredFrom = now;
    this.ignoredMs += ms;
    if (this.talkMs < YIELD_AFTER_MS || this.noise) return;
    if (this.talkFrom - this.childAt > HELD_MS) {
      this.childFrom = this.talkFrom;
      this.childMs = 0;
    }
    const before = this.childMs;
    this.childMs += this.talkMs - this.talkCounted;
    this.talkCounted = this.talkMs;
    this.childAt = now;
    if (this.childMs < ONSET_MS) return;
    this.waiting = true;
    this.listens = true;
    const last = Math.max(this.mayaAt, this.cutAt);
    if (before < ONSET_MS && this.over === null && this.childFrom - last < HELD_MS && this.childFrom > this.mayaFrom) this.over = this.childFrom;
  }

  private giveWay(talking: boolean, ms: number) {
    if (this.now() - this.frameAt >= NO_SOUND_MS) { this.yields = this.listens = false; this.talkMs = 0; }
    this.frameAt = this.now();
    if (talking) {
      if (!this.talkMs) { this.talkFrom = this.frameAt; this.talkCounted = 0; }
      this.talkMs += ms;
      this.quietMs = 0;
    } else {
      this.quietMs += ms;
      if (this.quietMs >= YIELD_GAP_MS) this.talkMs = 0;
    }
    const talks = this.talkMs >= YIELD_AFTER_MS;
    this.restMs = talks && talking ? 0 : this.restMs + ms;
    if (this.frameAt - this.talkedAt >= NOISE_END_MS) this.wordlessMs = 0;
    if (!this.restMs) {
      this.talkedAt = this.frameAt;
      this.wordlessMs += this.talkMs - ms < YIELD_AFTER_MS ? this.talkMs : ms;
    }
    this.yields = talks || (this.yields && this.restMs < YIELD_END_MS);
    if (this.noise) this.waiting = false;
    if (this.frameAt - this.talkedAt >= LISTEN_MS && !this.talkMs) this.listens = false;
  }

  maya(samples: Int16Array, rate = MAYA_RATE, muted = false): boolean {
    if (loud(samples, MAYA_LEVEL)) this.spoke((samples.length * 1000) / rate, muted);
    return !muted;
  }

  private spoke(ms: number, muted: boolean) {
    const now = this.now();
    this.sounded(now, now + ms, muted);
    if (muted) return;
    const fresh = now - this.mayaAt > HELD_MS;
    if (fresh) this.mayaFrom = now;
    this.mayaAt = now;
    if (fresh && this.waiting && this.over === null && now - this.childAt >= OVERLAP_MS) {
      this.waiting = false;
      this.unheardMs = 0;
      this.events.replied(now - this.childAt);
    }
  }

  private sounded(from: number, to: number, muted: boolean) {
    const last = this.spans.at(-1);
    if (last?.muted === muted && from - last.to <= YIELD_END_MS) last.to = Math.max(last.to, to);
    else this.spans = [...this.spans.slice(1 - SPANS_KEPT), { from, to, muted }];
  }

  unplayed(ms: number | undefined) {
    if (ms === undefined) return;
    const now = this.now(), from = now - ms;
    let cut = false;
    this.spans = this.spans.flatMap((x) => {
      if (x.muted || x.to <= from) return [x];
      cut = true;
      const lost = { ...x, from: Math.max(x.from, from), muted: true };
      return x.from < from ? [{ ...x, to: from }, lost] : [lost];
    });
    if ((ms > 0 || cut) && this.listening && this.spans.some((x) => !x.muted && from - x.to <= YIELD_END_MS)) this.cutAt = Math.max(this.cutAt, now);
    this.unsay(from, now);
  }

  private unsay(from: number, now: number) {
    const lost = (x: Piece) => x.mark + HEARD_TO_MS > from && !this.wasHeard(x.mark);
    const allGone: Piece[] = [];
    const turns: { kept: Piece[]; gone: Piece[]; firstMark: number }[] = [];
    let turn: { kept: Piece[]; gone: Piece[]; firstMark: number } | null = null;
    const take = (parts: readonly Piece[]) => {
      const kept: Piece[] = [];
      for (const x of parts) {
        if (!turn) turns.push(turn = { kept: [], gone: [], firstMark: x.mark });
        else turn.firstMark = Math.min(turn.firstMark, x.mark);
        if (lost(x)) { turn.gone.push(x); allGone.push(x); }
        else { turn.kept.push(x); kept.push(x); }
      }
      return kept;
    };
    const next: (Line | After | null)[] = [];
    for (const item of this.ready) {
      if (isLine(item)) {
        const kept = take(item.parts);
        if (kept.length) next.push({ ...item, parts: kept });
      } else {
        next.push(item);
        if (!item) turn = null;
      }
    }
    this.ready = next;
    this.parts = take(this.parts);
    const toCome = (x: Piece) => now < x.mark + HEARD_TO_MS;
    this.late = [...allGone.filter((x) => toCome(x) && !this.mutedFor(x.mark)), ...this.late].map((x) => (toCome(x) ? { ...x, sure: false } : x));
    this.dropped ||= allGone.length > 0;
    turns.forEach((t, i) => {
      const last = t.kept.at(-1);
      if (!last) return;
      const goneAfter = t.gone.find((x) => x.mark >= last.mark);
      const nextTurn = turns[i + 1];
      const until = goneAfter ? Math.max(goneAfter.mark + HEARD_FROM_MS, last.mark + HEARD_TO_MS) : nextTurn ? nextTurn.firstMark + HEARD_FROM_MS : Infinity;
      const clipped = this.played(true, Math.max(from, last.mark + HEARD_FROM_MS), until) > 0;
      for (const x of t.kept) if (clipped && x.mark === last.mark && !x.text.trim().startsWith(GAP)) x.text = ` ${GAP} ${x.text.trimStart()}`;
      if (t.gone.length && !/[.!?…]["')\]]*$/.test(last.text.trim())) last.text = `${last.text.trimEnd()} ${GAP} `;
    });
    if (this.parts.length) this.wordsTo = this.parts.at(-1)!.at;
    this.words = this.parts.map((x) => x.text).join("");
  }

  wasHeard(from: number | undefined) {
    if (from === undefined) return false;
    const heard = this.played(false, from + HEARD_FROM_MS, from + HEARD_TO_MS);
    return heard >= HEARD_FOR_MS;
  }

  private played(muted: boolean, from: number, to: number) {
    return this.spans.reduce((ms, x) => ms + (x.muted === muted ? Math.max(0, Math.min(x.to, to) - Math.max(x.from, from)) : 0), 0);
  }
  lost(mark: number | undefined) { return mark !== undefined && this.mutedFor(mark) >= HEARD_FOR_MS; }
  mutedSince(at: number) { return this.played(true, at, Infinity); }
  private mutedFor(mark: number) { return this.played(true, mark + HEARD_FROM_MS, mark + HEARD_TO_MS); }

  delta(text: string, from?: number) {
    const now = this.now();
    const piece = { text, at: from ?? now, mark: from ?? now - HEARD_AFTER_MS, sure: !this.yielding && this.late.every((x) => x.sure) };
    if (piece.sure && !this.late.length && !this.childSounds && now < piece.mark + HEARD_TO_MS && !this.mutedFor(piece.mark)) return this.take(piece);
    this.late.push(piece);
    this.settleLate();
  }

  private settleLate(closing = false) {
    for (let piece = this.late[0]; piece; piece = this.late[0]) {
      const heard = this.wasHeard(piece.mark);
      if (this.now() < piece.mark + HEARD_TO_MS && !(closing && heard)) return;
      this.late.shift();
      if (heard || (piece.sure && !this.mutedFor(piece.mark))) this.take(piece);
      else this.dropped = true;
    }
  }

  private take(piece: Piece) {
    const { text, at: from, mark } = piece;
    const cut = this.dropped || this.played(true, this.lastMark + HEARD_AFTER_MS, mark + HEARD_AFTER_MS) >= CUT_MS;
    this.dropped = false;
    this.lastMark = mark;
    const torn = this.wasHeard(mark) && this.mutedFor(mark) >= HEARD_FOR_MS;
    const before = this.words.trim();
    const idle = !before;
    const wasOpen = this.open;
    if (idle) { this.wordsFrom = from; this.wordsHeard = mark + HEARD_AFTER_MS; }
    let known = this.words.length;
    this.wordsTo = from;
    const cont = cut && /^\s*\p{Ll}/u.test(text);
    const gap = !before.endsWith(GAP) && (torn || (cut && before && !/[.!?]["')\]]*$/.test(before)) || cont);
    const added = gap ? ` ${GAP} ${text.trimStart()}` : text;
    this.words += added;
    this.parts.push({ ...piece, text: added });
    this.lastDelta = this.now();
    this.open = true;
    if (idle && !(wasOpen && cont) && this.words.trim()) this.events.began(from);
    for (let m = COMPLETE.exec(this.words); m; m = COMPLETE.exec(this.words)) {
      const end = m[1].length;
      this.ready.push({ parts: [...this.parts.slice(0, -1), ...(end > known ? [{ ...piece, text: m[1].slice(Math.max(0, known)) }] : [])], from: this.wordsFrom });
      this.words = this.words.slice(end);
      this.parts = [{ ...piece, text: this.words }];
      known -= end;
      this.wordsFrom = from;
      this.wordsHeard = mark + HEARD_AFTER_MS;
      this.settle();
      this.events.began(from);
    }
  }

  settle(before = -Infinity) {
    for (let line = this.ready[0]; line !== undefined; line = this.ready[0]) {
      if (isLine(line) && line.from >= before && this.waits(line)) return;
      this.ready.shift();
      if (!line) { this.events.replyEnd(); continue; }
      if (isAfter(line)) { line.run(); continue; }
      const said = lineOf(line);
      if (saysWords(said)) this.events.sentence(said.text, said.from, said.to);
    }
  }

  after(to: number, run: () => void, before?: number) {
    const next = this.ready.findIndex((x) => isLine(x) && x.from >= to);
    this.ready.splice(next < 0 ? this.ready.length : next, 0, { run, by: this.now() + HOLD_MS });
    this.settle(before);
  }

  private waits({ parts }: Line) {
    const queued = this.queued(), now = this.now(), { mark } = parts.at(-1)!;
    if (queued === undefined || now >= Math.min(mark + MOST_QUEUED_MS, ...(this.unjudged() ? [] : this.ready.filter(isAfter).map((x) => x.by)))) return false;
    const next = [...this.ready.filter(isLine).flatMap((x) => x.parts), ...this.parts, ...this.late].find((x) => x.mark > mark);
    return now - queued < Math.max(mark + HEARD_TO_MS, next ? next.mark + HEARD_FROM_MS : this.mayaAt + HELD_MS);
  }

  transcript() {
    this.wordlessMs = 0;
    this.unheardMs = 0;
    this.ignoredMs = 0;
    this.soundAt = null;
  }

  leave() {
    this.yields = false;
    this.listens = false;
    this.cutAt = -Infinity;
    this.unheardMs = 0;
    this.waiting = false;
    this.finish(Infinity);
  }

  cutIn(from = Infinity, idle = true) {
    const { startsAt } = this;
    if (startsAt === undefined ? idle : startsAt < from) this.finish();
  }

  finish(before?: number) {
    this.settleLate(true);
    if (this.words.trim()) this.ready.push({ parts: this.parts, from: this.wordsFrom });
    if (this.open) this.ready.push(null);
    this.words = "";
    this.parts = [];
    this.open = false;
    this.settle(before);
  }

  tick(brokenAt = -Infinity) {
    const now = this.now();
    if (now - brokenAt < NOISE_END_MS) this.wordlessMs = 0;
    const last = Math.max(this.mayaAt, this.cutAt);
    if (this.over !== null && now - last >= HELD_MS) {
      const ms = Math.max(0, last - this.over);
      this.over = null;
      this.cutAt = -Infinity;
      this.events.stopped(ms);
    }
    this.settleLate();
    this.settle();
    if (this.open && !this.late.length && now - this.mayaAt >= REPLY_END_MS && now - this.lastDelta >= REPLY_END_MS) this.finish();
    if (this.ignoredMs >= SPEECH_MS && now - Math.max(this.ignoredFrom, brokenAt) >= IGNORED_MS && !this.mayaSpeaking) {
      this.ignoredMs = 0;
      this.events.ignored?.();
    }
    if (this.unheardMs >= SPEECH_MS && now - Math.max(this.loudAt, brokenAt) >= UNHEARD_MS && !this.mayaSpeaking) {
      this.unheardMs = 0;
      this.waiting = false;
      this.events.unheard();
    }
  }
}
