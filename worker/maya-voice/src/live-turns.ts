export const CHILD_LEVEL = 450;
export const MAYA_LEVEL = 110;
const FAINT_LEVEL = 110;
export const REPLY_END_MS = 700;
const ONSET_MS = 200;
const HELD_MS = 300;
const OVERLAP_MS = 400;
const YIELD_AFTER_MS = 120;
const YIELD_GAP_MS = 60;
const YIELD_END_MS = 100;
const NO_SOUND_MS = 300;
export const GAP = "…";
export const UNHEARD_MS = 6000;

export interface LiveTurnEvents {
  sentence(text: string, from: number, to: number): void;
  replyEnd(): void;
  replied(ms: number): void;
  stopped(ms: number): void;
  unheard(): void;
}

const loud = (samples: Int16Array, level: number): boolean => {
  if (!samples.length) return false;
  let power = 0;
  let count = 0;
  for (let i = 0; i < samples.length; i += 4) { power += samples[i] * samples[i]; count++; }
  return power > count * level * level;
};

export const ENDS = /[.!?]["')\]]*$/;
const COMPLETE = /^([\s\S]*?[.!?]["')\]]*)\s+(?=\S)/;

export class LiveTurns {
  private words = "";
  private wordsFrom = 0;
  private wordsTo = 0;
  private lastDelta = -Infinity;
  private mayaFrom = -Infinity;
  private mayaAt = -Infinity;
  private childFrom = -Infinity;
  private childAt = -Infinity;
  private childMs = 0;
  private speechAt = -Infinity;
  private faintAt = -Infinity;
  private waiting = false;
  private over: number | null = null;
  private unheardMs = 0;
  private open = false;
  private talkMs = 0;
  private quietMs = 0;
  private yields = false;
  private frameAt = -Infinity;
  private gap = false;
  private mark = false;
  private after = "";
  private afterFrom = 0;
  constructor(private readonly events: LiveTurnEvents, private readonly now: () => number) {}

  get mayaSpeaking() { return this.now() - this.mayaAt < HELD_MS; }
  get childSpeaking() { return this.now() - this.childAt < HELD_MS && this.childMs >= ONSET_MS; }
  get yielding() { return this.yields && this.now() - this.frameAt < NO_SOUND_MS; }
  get lastSpeech() { return this.speechAt; }
  get lastFaint() { return this.faintAt; }
  get awaiting() { return this.waiting; }
  get replying() { return this.open; }
  get pending() { return this.words.trim() ? { from: this.wordsFrom, to: this.wordsTo, whole: ENDS.test(this.words.trim()) } : null; }
  get lastSound() { return Math.max(this.mayaAt, this.childAt); }
  get lastChild() { return this.childAt; }
  get lastMaya() { return this.mayaAt; }

  sound(samples: Int16Array) {
    if (loud(samples, FAINT_LEVEL)) this.faintAt = this.now();
    if (loud(samples, CHILD_LEVEL)) this.speechAt = this.now();
  }

  child(samples: Int16Array, rate: number) {
    const talking = loud(samples, CHILD_LEVEL);
    this.giveWay(talking, (samples.length * 1000) / rate);
    this.sound(samples);
    if (!talking) return;
    const now = this.now();
    if (now - this.childAt > HELD_MS) {
      this.childFrom = now;
      this.childMs = 0;
    }
    const before = this.childMs;
    this.childMs += (samples.length * 1000) / rate;
    this.unheardMs += (samples.length * 1000) / rate;
    this.childAt = now;
    if (this.childMs < ONSET_MS) return;
    this.waiting = true;
    if (before < ONSET_MS && this.over === null && this.childFrom - this.mayaAt < HELD_MS && this.childFrom > this.mayaFrom) this.over = this.childFrom;
  }

  private giveWay(talking: boolean, ms: number) {
    this.frameAt = this.now();
    if (talking) { this.talkMs += ms; this.quietMs = 0; }
    else {
      this.quietMs += ms;
      if (this.quietMs >= YIELD_GAP_MS) this.talkMs = 0;
    }
    this.yields = this.yields ? this.quietMs < YIELD_END_MS : this.talkMs >= YIELD_AFTER_MS;
    if (this.yields && this.open) this.gap = true;
  }

  maya(samples: Int16Array) {
    if (!loud(samples, MAYA_LEVEL)) return;
    const now = this.now();
    const fresh = now - this.mayaAt > HELD_MS;
    if (fresh) this.mayaFrom = now;
    this.mayaAt = now;
    if (this.gap) {
      const words = this.after;
      this.after = "";
      this.gap = false;
      this.mark = true;
      if (words) this.take(words, this.afterFrom);
    }
    if (fresh && this.waiting && this.over === null && now - this.childAt >= OVERLAP_MS) {
      this.waiting = false;
      this.unheardMs = 0;
      this.events.replied(now - this.childAt);
    }
  }

  delta(text: string, from = this.now()) {
    if (this.yielding) { this.gap = true; this.after = ""; return; }
    if (this.gap) {
      if (!this.after) this.afterFrom = from;
      this.after += text;
      return;
    }
    this.take(text, from);
  }

  private take(text: string, from: number) {
    const before = this.wordsTo;
    if (!this.words.trim()) this.wordsFrom = from;
    this.words += this.mark && (this.words.trim() || /^\s*\p{Ll}/u.test(text)) ? ` ${GAP} ${text.trimStart()}` : text;
    this.mark = false;
    this.lastDelta = this.now();
    this.open = true;
    for (let m = COMPLETE.exec(this.words); m; m = COMPLETE.exec(this.words)) {
      this.words = this.words.slice(m[0].length);
      this.sentence(m[1], this.wordsFrom, Math.max(this.wordsFrom, before));
      this.wordsFrom = from;
    }
    this.wordsTo = from;
  }

  private sentence(raw: string, from: number, to: number) {
    const text = raw.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
    if (/[\p{L}\p{N}]/u.test(text)) this.events.sentence(text, from, to);
  }

  transcript() { this.unheardMs = 0; }

  leave() {
    this.yields = false;
    this.unheardMs = 0;
    this.waiting = false;
    this.finish();
  }

  finish() {
    this.mark = false;
    this.after = "";
    const rest = this.words.trim();
    this.words = "";
    if (rest) this.sentence(rest, this.wordsFrom, this.wordsTo);
    if (!this.open) return;
    this.open = false;
    this.events.replyEnd();
  }

  tick() {
    const now = this.now();
    if (this.over !== null && now - this.mayaAt >= HELD_MS) {
      const ms = Math.max(0, this.mayaAt - this.over);
      this.over = null;
      this.events.stopped(ms);
    }
    if (this.open && now - this.mayaAt >= REPLY_END_MS && now - this.lastDelta >= REPLY_END_MS) this.finish();
    if (this.unheardMs >= 800 && now - this.childAt >= UNHEARD_MS && !this.mayaSpeaking) {
      this.unheardMs = 0;
      this.waiting = false;
      this.events.unheard();
    }
  }
}
