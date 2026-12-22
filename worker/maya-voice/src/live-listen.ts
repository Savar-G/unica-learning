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
export const stalls = (sentence: string) => sentence.split(/\s+/).length <= 9 && !/\d/.test(sentence) && STALL.test(sentence.replace(/[’]/g, "'"));

export async function askReader(reader: LiveReader | null, input: Parameters<LiveReader["read"]>[0], timers: Timers): Promise<LiveReading | null> {
  if (!reader) return null;
  const stop = new AbortController();
  let timer: unknown = null;
  const late = new Promise<null>((resolve) => { timer = timers.set(READ_LIMIT_MS, () => { stop.abort(); resolve(null); }); });
  try { return await Promise.race([reader.read(input, stop.signal), late]); }
  catch { return null; }
  finally { timers.clear(timer); }
}
