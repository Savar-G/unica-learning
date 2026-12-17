// A row can have few questions, and earlier sheets of the same book can use them up. Such a book is planned one more time,
// with the questions that the short row needs kept for it. A book that plans the first time never comes here.
import type { SnapshotRow, SnapshotSheet } from "../bank/snapshot";
import { exerciseDenominator, exerciseProblem, printedExerciseKeys } from "../checks/content-rules";
import { sharesWithSolution } from "../checks/solution-operands";
import type { BookItem, Side } from "../contract";
import type { Shape } from "../shapes";

/** Every allowed question of an indexed row is in the book or on the sheet already. */
export class NoEligibleQuestion extends Error {}

/** The row that ran out, with the questions that it had before that. */
export class ShortRow extends Error {
  constructor(message: string, readonly side: Side, readonly row: SnapshotRow, readonly taken: readonly unknown[]) { super(message); }
}

/** Printed questions that only one row of one sheet may use. */
export interface HeldQuestions { sheetId: string; attempt: number; side: Side; rowId: string; keys: ReadonlySet<string> }

/** Whether a question is kept for another row than this one. */
export const isHeldFrom = (held: HeldQuestions | undefined, sheet: { id: string; attempt: number }, side: Side, rowId: string, keys: readonly string[]): boolean =>
  held !== undefined && !(held.sheetId === sheet.id && held.attempt === sheet.attempt && held.side === side && held.rowId === rowId) && keys.some(key => held.keys.has(key));

/**
 * The printed exercises of a question that a row may ask on its side, or null when the content rules or the Solution stored
 * with the side leave it out. The rows and the questions kept for them both decide with this.
 */
export function exercisesOnSide(sheet: SnapshotSheet, side: Side, shape: Shape, question: unknown): string[] | null {
  const own = sheet[side], face = shape.face(question), keys = printedExerciseKeys(face, shape.id, question);
  if (new Set(keys).size !== keys.length || exerciseProblem(sheet, own, shape.id, face, question)) return null;
  return own.authoredExample && sharesWithSolution(own.authoredExample, { face, answer: shape.answer(question) }) ? null : keys;
}

interface Planned { sheet: SnapshotSheet; items: readonly BookItem[]; pins?: unknown }
interface Candidate { keys: string[]; hardness: number }

/** Each different question that the row may ask on its sheet, before any other row has used one. */
function candidatesOf(sheet: SnapshotSheet, side: Side, { shape, limits }: SnapshotRow): Candidate[] {
  const space = shape.space?.(limits);
  const questions = space ? Array.from({ length: space.count }, (_, i) => space.at(i, "held").question) : shape.list?.(limits) ?? [];
  const found = new Map<string, Candidate>();
  for (const question of questions) {
    const keys = exercisesOnSide(sheet, side, shape, question);
    if (keys && !found.has(keys.join("\n"))) found.set(keys.join("\n"), { keys, hardness: exerciseDenominator(shape.face(question)) });
  }
  return [...found.values()];
}

/**
 * The questions to keep for a row that ran out: those it had, and for each place still empty one that an earlier row can
 * give up, because that row has an unused question at least as hard. The row with the most of those gives first. Null when
 * the earlier rows cannot give enough, so the book keeps its refusal.
 */
export function heldQuestions(short: unknown, sheet: SnapshotSheet, attempt: number, planned: readonly Planned[], used: ReadonlySet<string>): HeldQuestions | null {
  if (!(short instanceof ShortRow)) return null;
  const { side, row, taken } = short;
  const keys = new Set(taken.flatMap(question => printedExerciseKeys(row.shape.face(question), row.shape.id, question)));
  const owners = new Map(planned.flatMap(entry => entry.pins ? [] : entry.items.flatMap(item =>
    printedExerciseKeys(item.face, item.shape, item.question).map(key => [key, { entry, item }] as const))));
  const wanted = candidatesOf(sheet, side, row);
  const own = new Set(wanted.flatMap(one => one.keys));
  const spares = new Map<SnapshotRow, number[]>();
  const choices = wanted.flatMap(one => {
    const inBook = one.keys.filter(key => used.has(key)), [owner] = inBook.map(key => owners.get(key));
    if (!owner || inBook.some(key => owners.get(key)?.item !== owner.item)) return [];
    const { entry, item } = owner, ownerRow = entry.sheet[item.side].rows.find(({ id }) => id === item.rowId)!;
    const spare = spares.get(ownerRow) ?? candidatesOf(entry.sheet, item.side, ownerRow)
      .filter(other => !other.keys.some(key => used.has(key) || own.has(key))).map(({ hardness }) => hardness);
    spares.set(ownerRow, spare);
    return [{ keys: one.keys, spare, hardness: exerciseDenominator(item.face), given: ownerRow }];
  });
  const given = new Map<SnapshotRow, number>();
  for (let missing = row.items - taken.length; missing > 0; missing--) {
    const left = choices.filter(choice => !choice.keys.some(key => keys.has(key)))
      .map(choice => ({ choice, spare: choice.spare.filter(hardness => hardness >= choice.hardness).length - (given.get(choice.given) ?? 0) }));
    const best = left.reduce<(typeof left)[number] | null>((most, one) => one.spare > (most?.spare ?? 0) ? one : most, null);
    if (!best) return null;
    for (const key of best.choice.keys) keys.add(key);
    given.set(best.choice.given, (given.get(best.choice.given) ?? 0) + 1);
  }
  return { sheetId: sheet.id, attempt, side, rowId: row.id, keys };
}
