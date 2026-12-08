// What is left of a voice turn after the sentences said early (split out of ./agent.ts, which uses it).
import { sentencesOf } from "@/lib/maya";
import type { VoiceCall, VoiceTurn } from "@/lib/maya-call";
import { earlyRest, type EarlyRest } from "./early-speech";
import type { TurnPace } from "./call-run-state";

/**
 * The turns with the sentences already said left out, and their cues moved (./early-speech.ts). A finished turn that
 * does not start with them is logged, with counts only (logs hold no words), and the rest is said from where they
 * differ. Each sentence said early is matched once.
 */
export function unsaidRest(call: Pick<VoiceCall, "id" | "lost">, pace: TurnPace | null, turns: VoiceTurn[]): EarlyRest {
  const early = pace?.early;
  if (!early?.unmatched.length) return earlyRest(turns, []);
  const rest = earlyRest(turns, early.unmatched);
  if ((rest.differ || rest.unmatched.length) && !call.lost) {
    console.warn("[maya voice] streamed words differ from the saved turn", call.id, { said: early.said.length, unmatched: rest.unmatched.length, turnSentences: turns.flatMap(t => t.say.flatMap(sentencesOf)).length });
  }
  early.unmatched.length = 0;
  return rest;
}

export function unsaid(call: Pick<VoiceCall, "id" | "lost">, pace: TurnPace | null, turns: VoiceTurn[]): VoiceTurn[] {
  return pace?.early.unmatched.length ? unsaidRest(call, pace, turns).turns : turns;
}
