// What the child said in a voice turn, split out of src/lib/maya-voice.ts: the final transcripts of one turn joined,
// with the other readings the session checks before it gives credit (#1146).
import { otherReadings } from "@/lib/maya-voice-heard";
import { sensitiveInput } from "@/lib/maya/sensitive-input";

/** A transcript the speech-to-text is less sure of than this is uncertain: Maya confirms a number in it. */
export const UNSURE_CONFIDENCE = 0.6;
/**
 * Below this bar, add the other reading of a sound-alike number ("fourteen", "forty", "14"). Real AssemblyAI
 * finals for a clearly spoken lone "fourteen" scored 0.63 to 0.86 (n 17, 2026-11-20).
 */
export const SOUND_ALIKE_CONFIDENCE = 0.9;

/** One recognised alternative of a final transcript. */
export interface Heard {
  text: string;
  /** 0 to 1; a provider that gives none counts as sure. */
  confidence?: number;
}

/**
 * Join the finals and preserve the provider's alternate readings for safety and confirmation. A split teen or a
 * final below UNSURE_CONFIDENCE marks the turn uncertain. A sound-alike below SOUND_ALIKE_CONFIDENCE adds a reading.
 */
export function childTurnFrom(finals: readonly (readonly Heard[])[]): { text: string; uncertain: boolean; alternatives: string[] } | null {
  const parts = finals.filter(alts => alts[0]?.text.trim());
  if (parts.length === 0) return null;
  const best = parts.map(alts => alts[0].text.trim());
  const text = best.join(" ");
  const lowest = Math.min(...parts.map(([first]) => first.confidence ?? 1));
  const other = otherReadings(text, lowest, SOUND_ALIKE_CONFIDENCE);
  // A sensitive fragment can lose its meaning when joined to another final. Keep it for the safety read too.
  const provider = parts.flatMap((alts, i) => alts.slice(1).flatMap(({ text: raw }) => {
    const part = raw.trim();
    if (!part) return [];
    const joined = best.with(i, part).join(" ");
    return parts.length > 1 && sensitiveInput(part) ? [joined, part] : [joined];
  }));
  const alternatives = [...new Set([...provider, ...other.alternatives])];
  return { text, uncertain: lowest < UNSURE_CONFIDENCE || other.uncertain, alternatives };
}
