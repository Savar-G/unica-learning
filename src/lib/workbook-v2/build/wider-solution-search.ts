import type { SnapshotRow } from "../bank/snapshot";
import type { Side } from "../contract";
import { seedFrom } from "../hash";
import type { Item } from "../shapes/shape";

/** The questions of one row that a Solution may work, in the order to try them. */
export type SolutionCandidates = (row: SnapshotRow, sheetId: string, side: Side) => Iterable<Item<unknown>>;

/** The seeded questions that every search tries first. */
const FIRST_TRIES = 100;
/** The last seeded question of a row that the wider search tries, counted from the first one of the first search. */
export const WIDER_TRIES = 2000;

function* seeded(row: SnapshotRow, sheetId: string, side: Side, from: number, to: number) {
  for (let index = from; index < to; index++) {
    yield row.shape.generate(row.limits, seedFrom(sheetId, side, "new-form-solution", index));
  }
}

export const firstCandidates: SolutionCandidates = function* (row, sheetId, side) {
  yield* seeded(row, sheetId, side, 0, FIRST_TRIES);
  // Small authored tables can have only one unused example. Check the complete table before refusing.
  for (const question of row.shape.list?.(row.limits) ?? []) {
    yield { question, answer: row.shape.answer(question) };
  }
};

/**
 * More questions of the same row, for a side where the first search found no Solution. It goes on in the same fixed order,
 * so a book always gets the same Solution. A row that lists its questions was tried in full already.
 */
export const widerCandidates: SolutionCandidates = function* (row, sheetId, side) {
  if (!row.shape.list) yield* seeded(row, sheetId, side, FIRST_TRIES, WIDER_TRIES);
};
