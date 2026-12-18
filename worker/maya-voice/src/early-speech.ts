import type { BoardCue } from "@/lib/board-speech";
import { speechWords } from "@/lib/board-speech";
import { sentencesOf } from "@/lib/maya";
import type { VoiceTurn } from "@/lib/maya-call";

export interface EarlyRest {
  turns: VoiceTurn[];
  cues: BoardCue[];
  differ: boolean;
  unmatched: string[];
}

export function earlyRest(turns: readonly VoiceTurn[], said: readonly string[]): EarlyRest {
  const unmatched = [...said];
  let skipped = 0;
  let differ = false;
  let offset = 0;
  const cues: BoardCue[] = [];
  const out = turns.map(turn => {
    for (const c of turn.boardCues ?? []) cues.push({ batch: c.batch, word: c.word + offset });
    offset += speechWords(turn.say.join(" ")).length;
    const kept: string[] = [];
    for (const text of turn.say) {
      const rest = sentencesOf(text).filter(sentence => {
        if (!unmatched.length || differ) return true;
        if (unmatched[0] === sentence) { unmatched.shift(); skipped += speechWords(sentence).length; return false; }
        differ = true;
        return true;
      });
      if (rest.length) kept.push(rest.join(" "));
    }
    return { ...turn, say: kept };
  });
  const left = speechWords(out.flatMap(t => t.say).join(" ")).length;
  return {
    turns: out,
    cues: cues.map(c => ({ batch: c.batch, word: Math.min(Math.max(1, c.word - skipped), Math.max(1, left)) })),
    differ,
    unmatched,
  };
}
