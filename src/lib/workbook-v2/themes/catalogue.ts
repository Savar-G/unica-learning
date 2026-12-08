import { seedFrom } from "../hash";
import { bands, type LevelBand } from "./scenario-bands";
import { DEFAULT_INTEREST, type Scenario } from "./types";

const interests = [...new Set(bands["levels-1-3"].map((scenario) => scenario.interest))];

/** Book numbers start at one. Each child repeats the same cycle after its last theme. */
export function interestForBook(childId: string, bookNumber: number, picks: readonly string[] = []): string {
  if (!Number.isSafeInteger(bookNumber) || bookNumber < 1) throw new RangeError("Book number must be a positive integer");
  const order = picks.length ? picks : interests
    .map((interest) => ({ interest, key: seedFrom(childId, interest) }))
    .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    .map(({ interest }) => interest);
  return order[(bookNumber - 1) % order.length];
}

/** Keep the approved story's verb and named words for every theme. */
export function themedScenarios(band: LevelBand, defaults: readonly Scenario[]): Scenario[] {
  return defaults.filter((base) => base.interest === DEFAULT_INTEREST).flatMap((base) =>
    bands[band].filter((entry) => entry.kind === base.kind).map((entry) => ({
      ...entry, verb: base.verb, ...(base.words ? { words: base.words } : {}),
    })),
  );
}
