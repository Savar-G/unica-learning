// What the child said in a voice turn, split out of src/lib/maya-voice.ts: the final transcripts of one turn joined,
// with the other readings the session checks for safety and before it gives credit (#1146, #1147).
import { otherReadings } from "@/lib/maya-voice-heard";
import { sensitiveHearing } from "@/lib/maya/sensitive-input";

/** A transcript the speech-to-text is less sure of than this is uncertain: Maya confirms a number in it. */
export const UNSURE_CONFIDENCE = 0.6;
/**
 * Below this bar, add the other reading of a sound-alike number ("fourteen", "forty", "14"). Real AssemblyAI
 * finals for a clearly spoken lone "fourteen" scored 0.63 to 0.86 (n 17, 2026-11-20).
 */
export const SOUND_ALIKE_CONFIDENCE = 0.9;
/** The most readings a turn carries that are not safety-related. Safety-related readings are never capped. */
const OTHER_READINGS_CAP = 4;

/** One recognised alternative of a final transcript. */
export interface Heard {
  text: string;
  /** 0 to 1; a provider that gives none counts as sure. */
  confidence?: number;
}

const safetyRelated = (reading: string) => sensitiveHearing({ text: "", alternatives: [reading] }) !== null;

/**
 * Join the finals and preserve the provider's alternate readings for safety and confirmation. A split teen or a
 * final below UNSURE_CONFIDENCE marks the turn uncertain. A sound-alike below SOUND_ALIKE_CONFIDENCE adds a reading.
 * Every safety-related reading comes first and is kept at any confidence; the sound-alike and split-teen readings,
 * then the provider's other readings, follow up to OTHER_READINGS_CAP.
 */
export function childTurnFrom(finals: readonly (readonly Heard[])[]): { text: string; uncertain: boolean; alternatives: string[] } | null {
  const parts = finals.filter(alts => alts[0]?.text.trim());
  if (parts.length === 0) return null;
  const best = parts.map(alts => alts[0].text.trim());
  const text = best.join(" ");
  const lowest = Math.min(...parts.map(([first]) => first.confidence ?? 1));
  const heard = otherReadings(text, lowest, SOUND_ALIKE_CONFIDENCE);
  const sensitive: string[] = [];
  const provider: string[] = [];
  for (const [i, alts] of parts.entries()) {
    for (const { text: raw } of alts.slice(1)) {
      const part = raw.trim();
      if (!part) continue;
      const joined = best.with(i, part).join(" ");
      // A sensitive fragment can lose its meaning when joined to another final. Keep it for the safety read too.
      if (safetyRelated(part) || safetyRelated(joined)) sensitive.push(...(parts.length > 1 ? [joined, part] : [joined]));
      else provider.push(joined);
    }
  }
  const others = [...new Set([...heard.alternatives, ...provider])].filter(r => !sensitive.includes(r));
  const alternatives = [...new Set([...sensitive, ...others.slice(0, OTHER_READINGS_CAP)])];
  return { text, uncertain: lowest < UNSURE_CONFIDENCE || heard.uncertain, alternatives };
}
