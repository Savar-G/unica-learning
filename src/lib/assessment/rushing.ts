import { UNKNOWN_RESPONSE } from "./constants";
import { TOO_FAST_MS } from "./flags";
import type { Answer } from "./types";

export const RUSH_RUN = 3;
export const UNRELIABLE_FAST_PERCENT = 30;

type Timed = Pick<Answer, "questionId" | "timeMs" | "correct"> & Partial<Pick<Answer, "response">>;

export interface Pace {
  veryFast: number;
  answers: number;
  leftOut: string[];
  unreliable: boolean;
}

const veryFast = (a: Pick<Answer, "timeMs"> & Partial<Pick<Answer, "response">>) => a.response !== UNKNOWN_RESPONSE && a.timeMs < TOO_FAST_MS;

export function leftOutOfScore(answers: readonly Timed[]): boolean[] {
  const out = answers.map(() => false);
  let start = 0;
  for (let i = 0; i <= answers.length; i++) {
    if (i < answers.length && veryFast(answers[i])) continue;
    if (i - start >= RUSH_RUN) for (let j = start; j < i; j++) out[j] = !answers[j].correct;
    start = i + 1;
  }
  return out;
}

export function paceOf(answers: readonly Timed[]): Pace {
  const fast = answers.filter(veryFast).length;
  const out = leftOutOfScore(answers);
  return {
    veryFast: fast,
    answers: answers.length,
    leftOut: answers.filter((_, i) => out[i]).map((a) => a.questionId),
    unreliable: fast * 100 > UNRELIABLE_FAST_PERCENT * answers.length,
  };
}

export const takeYourTime = (answers: readonly Pick<Answer, "timeMs">[]): boolean =>
  answers.length >= RUSH_RUN && answers.slice(-RUSH_RUN).every(veryFast);
