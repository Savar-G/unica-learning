import { numbersIn } from "@/lib/maya-live-board";
import { spotId, type Spot } from "@/lib/maya-live-math";
import { standsAlone } from "@/lib/maya-live-sums";
import type { TraceTurn } from "@/lib/maya-trace";

export interface Mistake { spot: Spot; sentence: string; reason: string }

const MOST_OPEN = 6;

export function openMistakes(turns: readonly TraceTurn[], until: Spot, recentTurns: number): Mistake[] {
  let open: Mistake[] = [];
  for (const [turn, t] of turns.slice(0, until.turn + 1).entries()) {
    if (t.kind === "child" && numbersIn(t.text).length) open = open.filter((x) => x.spot.turn >= turns.length - recentTurns || standsAlone(x.sentence));
    if (t.kind !== "maya") continue;
    for (const [line, sentence] of (t.output?.say ?? []).entries()) {
      if (turn === until.turn && line >= until.line) break;
      const result = t.attempts[0]?.math?.find((m) => m.line === line);
      open = open.filter((x) => !result?.corrects?.includes(spotId(x.spot)));
      if (result?.verdict === "false") open = [...open, { spot: { turn, line }, sentence, reason: result.reason }].slice(-MOST_OPEN);
    }
  }
  return open;
}
