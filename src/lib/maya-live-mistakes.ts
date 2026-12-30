import { answersIn } from "@/lib/maya-live-line";
import { sameSpot, spotId, type Spot } from "@/lib/maya-live-math";
import { standsAlone } from "@/lib/maya-live-sums";
import type { Swap } from "@/lib/maya-live-talk";
import type { TraceTurn } from "@/lib/maya-trace";

export interface Mistake { spot: Spot; sentence: string; reason: string }

const MOST_OPEN = 6;

function notCorrected(turns: readonly TraceTurn[], until: Spot): Mistake[] {
  let open: Mistake[] = [];
  for (const [turn, t] of turns.slice(0, until.turn + 1).entries()) {
    if (t.kind !== "maya") continue;
    for (const [line, sentence] of (t.output?.say ?? []).entries()) {
      if (turn === until.turn && line >= until.line) break;
      const result = t.attempts[0]?.math?.find((m) => m.line === line);
      open = open.filter((x) => !result?.corrects?.includes(spotId(x.spot)));
      if (result?.verdict === "false") open.push({ spot: { turn, line }, sentence, reason: result.reason });
    }
  }
  return open;
}

export function openMistakes(turns: readonly TraceTurn[], until: Spot, recentTurns: number, swaps: readonly Swap[] = []): Mistake[] {
  const open = notCorrected(turns, until);
  if (open.every((x) => standsAlone(x.sentence))) return open.slice(-MOST_OPEN);
  const answers = turns.flatMap((t, turn) => {
    const numbers = t.kind === "child" ? answersIn(t.text) : [];
    return numbers.length ? [{ turn, numbers }] : [];
  });
  const before = (turn: number, spot: Spot) => (turn < spot.turn) !== swaps.some((x) => x.turn === turn && sameSpot(x.spot, spot));
  const outdated = ({ spot }: Mistake) => {
    const judged = answers.findLast((x) => before(x.turn, spot))?.numbers.at(-1);
    return answers.some((x) => !before(x.turn, spot) && before(x.turn, until) && x.numbers.some((n) => n !== judged));
  };
  return open.filter((x) => x.spot.turn >= turns.length - recentTurns || standsAlone(x.sentence) || !outdated(x)).slice(-MOST_OPEN);
}
