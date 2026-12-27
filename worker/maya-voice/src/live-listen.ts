import type { LiveReader, LiveReading } from "@/lib/maya-live-ai";
import type { Timers } from "./agent";

export const READ_LIMIT_MS = 4_000;
const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
export const wordsAfter = (text: string, known: string): string => {
  const words = text.trim().split(/\s+/);
  const start = known.trim().split(/\s+/).map(bare);
  return start.every((word, i) => bare(words[i] ?? "") === word) ? words.slice(start.length).join(" ") : text;
};

export const SAY_AGAIN = "The child spoke but the words didn't reach you. Say so in one short friendly sentence and ask them to say it again.";
export const FROZE = "The voice line froze for a moment. In one short sentence, say hi if you have not yet, finish what you were saying, or answer the last thing the child said.";
export const wholeSentence = (text: string | null) => /[.!?][”"']?$/.test(text ?? "");
export const GOODBYE = /\b(?:bye|goodbye|see you|take care)\b/i;

const STALL = /^(?:(?:sure|yes|yeah|thanks|great|nice|well|so|hmm)[,.!]? )?(?:let me|let's|i'll|i will|just|give me|hold on|one|hang on)\b[^?]*\b(?:check|see|look|think|work (?:it|that) out|second|sec|moment|minute|hold on|hang on)\b[^?]*$/i;
const GIVES_TIME = /^(?:(?:sure|yes|yeah|thanks|great|nice|well|so|hmm)[,.!]? )?(?:let me know|just (?:take|think|look|say|tell)|let's take (?:a|some) (?:\w+ )?(?:time|sec|second|moment|minute)|(?:i'll|i will|let me) (?:just )?(?:wait|stay|hold on|hang on|be (?:right )?(?:here|quiet)|let you (?!know))|(?:i'll|i will|let me|let's) (?:just )?give you (?:(?!in\b)\w+ ){0,3}(?:time|secs?|seconds?|moments?|minutes?))\b/i;
export const stalls = (sentence: string) => {
  const line = sentence.replace(/[’]/g, "'");
  return sentence.split(/\s+/).length <= 9 && !/\d/.test(sentence) && STALL.test(line) && !GIVES_TIME.test(line);
};

const RETRY_MS = 8_000;
const RETRY_GAP_MS = 60_000;

export class LineRetry {
  private at = -Infinity;
  private asked = -Infinity;
  private closed = false;
  private brokenAt = -Infinity;
  constructor(private readonly host: { now(): number; reopen(): void; down(): boolean; behind(): boolean }) {}

  broke(down = true): number {
    if (this.host.behind() || (down && this.host.down())) this.brokenAt = this.host.now();
    return this.brokenAt;
  }

  ask() { this.asked = this.host.now(); }
  unanswered(lastSign: number) { if (this.asked > Math.max(lastSign, this.broke())) this.go(); }
  ignored() { if (this.host.now() - this.at >= RETRY_GAP_MS) this.go(); }
  closing(speechFrom: number, lastTalk: number) {
    if ((this.closed && lastTalk <= this.at) || this.host.now() - Math.max(speechFrom, this.at) < RETRY_MS) return;
    this.closed = true;
    this.brokenAt = this.host.now();
    this.go();
  }
  private go() {
    this.at = this.host.now();
    this.host.reopen();
  }
}

export async function askReader(reader: LiveReader | null, input: Parameters<LiveReader["read"]>[0], timers: Timers): Promise<LiveReading | null> {
  if (!reader) return null;
  const stop = new AbortController();
  let timer: unknown = null;
  const late = new Promise<null>((resolve) => { timer = timers.set(READ_LIMIT_MS, () => { stop.abort(); resolve(null); }); });
  try { return await Promise.race([reader.read(input, stop.signal), late]); }
  catch { return null; }
  finally { timers.clear(timer); }
}
