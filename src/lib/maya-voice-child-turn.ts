// What the child said in a voice turn, split out of src/lib/maya-voice.ts: the final transcripts of one turn joined,
// with the other readings the session checks for safety and before it gives credit.
import { sensitiveHearing } from "@/lib/maya/sensitive-input";

/** A transcript the speech-to-text is less sure of than this is uncertain: Maya confirms a number in it. */
export const UNSURE_CONFIDENCE = 0.6;

/** One recognised alternative of a final transcript. */
export interface Heard {
  text: string;
  /** 0 to 1; a provider that gives none counts as sure. */
  confidence?: number;
}

/**
 * A child turn from the final transcripts of one turn: the words joined, uncertain when any part was below
 * UNSURE_CONFIDENCE. Keep safety-related alternatives at any confidence, then other readings of unsure parts.
 */
export function childTurnFrom(finals: readonly (readonly Heard[])[]): { text: string; uncertain: boolean; alternatives: string[] } | null {
  const words: string[] = [];
  const sensitive: string[] = [];
  const other: string[] = [];
  let uncertain = false;
  for (const [best, ...alternates] of finals) {
    const text = best?.text.trim();
    if (!text) continue;
    words.push(text);
    const unsure = typeof best.confidence === "number" && best.confidence < UNSURE_CONFIDENCE;
    uncertain ||= unsure;
    for (const alternate of alternates) {
      const reading = alternate.text.trim();
      if (!reading) continue;
      if (sensitiveHearing({ text: "", alternatives: [reading] })) sensitive.push(reading);
      else if (unsure) other.push(reading);
    }
  }
  if (!words.length) return null;
  return { text: words.join(" "), uncertain, alternatives: [...new Set([...sensitive, ...other])].slice(0, 4) };
}
