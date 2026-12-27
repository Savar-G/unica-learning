import { HEARD_AFTER_MS } from "@/lib/maya-live-talk";

export const CHILD_LEVEL = 450;
export const MAYA_LEVEL = 110;
const FAINT_LEVEL = 100;
export const REPLY_END_MS = 700;
export const ONSET_MS = 200;
const HELD_MS = 300;
const OVERLAP_MS = 400;
const YIELD_AFTER_MS = 120;
const YIELD_GAP_MS = 60;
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

const COMPLETE = /^([\s\S]*?[.!?]["')\]]*)\s+(?=\S)/;

export class LiveTurns {
  private words = "";
  private parts: Piece[] = [];
  private wordsFrom = 0;
  private wordsHeard = 0;
  private wordsTo = 0;
  private lastDelta = -Infinity;
  private mayaFrom = -Infinity;
  private mayaAt = -Infinity;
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
  constructor(private readonly events: LiveTurnEvents, private readonly now: () => number) {}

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
  private get startsAt() { return this.words.trim() ? this.wordsHeard : this.late[0] && this.late[0].mark + HEARD_AFTER_MS; }
  get unsaid() {
    const text = this.words.trim();
    return text ? [{ text: /[.!?…]["')\]]*$/.test(text) ? text : `${text} ${GAP}`, from: this.wordsFrom, to: this.wordsTo }] : [];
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
    if (before < ONSET_MS && this.over === null && this.childFrom - this.mayaAt < HELD_MS && this.childFrom > this.mayaFrom) this.over = this.childFrom;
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
    this.spans = this.spans.flatMap((x) => {
      if (x.muted || x.to <= from) return [x];
      const lost = { ...x, from: Math.max(x.from, from), muted: true };
      return x.from < from ? [{ ...x, to: from }, lost] : [lost];
    });
    this.unsay(from, now);
  }

  private unsay(from: number, now: number) {
    const gone = this.parts.filter((x) => x.mark + HEARD_TO_MS > from && !this.wasHeard(x.mark));
    const toCome = (x: Piece) => now < x.mark + HEARD_TO_MS;
    this.late = [...gone.filter((x) => toCome(x) && !this.mutedFor(x.mark)), ...this.late].map((x) => (toCome(x) ? { ...x, sure: false } : x));
    this.dropped ||= gone.length > 0;
    this.parts = this.parts.filter((x) => !gone.includes(x));
    const last = this.parts.at(-1);
    if (last) {
      const clipped = gone.length ? this.mutedFor(last.mark) : this.mutedSince(from);
      if (clipped && !last.text.trim().startsWith(GAP)) last.text = ` ${GAP} ${last.text.trimStart()}`;
      if (gone.length && !/[.!?…]["')\]]*$/.test(last.text.trim())) last.text = `${last.text.trimEnd()} ${GAP} `;
      this.wordsTo = last.at;
    }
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
    if (idle) { this.wordsFrom = from; this.wordsHeard = mark + HEARD_AFTER_MS; }
    let known = this.words.length;
    const last = this.wordsTo;
    this.wordsTo = from;
    const gap = !before.endsWith(GAP) && (torn || (cut && ((before && !/[.!?]["')\]]*$/.test(before)) || /^\s*\p{Ll}/u.test(text))));
    const added = gap ? ` ${GAP} ${text.trimStart()}` : text;
    this.words += added;
    this.parts.push({ ...piece, text: added });
    this.lastDelta = this.now();
    this.open = true;
    if (idle && this.words.trim()) this.events.began(from);
    for (let m = COMPLETE.exec(this.words); m; m = COMPLETE.exec(this.words)) {
      this.words = this.words.slice(m[0].length);
      this.parts = [{ ...piece, text: this.words }];
      this.sentence(m[1], this.wordsFrom, m[1].trimEnd().length > known ? from : last);
      known -= m[0].length;
      this.wordsFrom = from;
      this.wordsHeard = mark + HEARD_AFTER_MS;
      this.events.began(from);
    }
  }

  private sentence(raw: string, from: number, to: number) {
    const text = raw.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
    if (/[\p{L}\p{N}]/u.test(text)) this.events.sentence(text, from, to);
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
    this.unheardMs = 0;
    this.waiting = false;
    this.finish();
  }

  cutIn(from = Infinity, idle = true) {
    const { startsAt } = this;
    if (startsAt === undefined ? idle : startsAt < from) this.finish();
  }

  finish() {
    this.settleLate(true);
    const rest = this.words.trim();
    this.words = "";
    this.parts = [];
    if (rest) this.sentence(rest, this.wordsFrom, this.wordsTo);
    if (!this.open) return;
    this.open = false;
    this.events.replyEnd();
  }

  tick(brokenAt = -Infinity) {
    const now = this.now();
    if (now - brokenAt < NOISE_END_MS) this.wordlessMs = 0;
    if (this.over !== null && now - this.mayaAt >= HELD_MS) {
      const ms = Math.max(0, this.mayaAt - this.over);
      this.over = null;
      this.events.stopped(ms);
    }
    this.settleLate();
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
