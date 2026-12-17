// A row can have few questions, and earlier sheets of the same book can use them up. Such a book is planned again,
// with the questions that the short row needs kept for it. When another row then runs out, its questions are kept as well,
// up to a few plans. A book that plans the first time never comes here.
import type { SnapshotRow, SnapshotSheet } from "../bank/snapshot";
import { exerciseDenominator, exerciseProblem, printedExerciseKeys } from "../checks/content-rules";
import { sharesWithSolution } from "../checks/solution-operands";
import type { BookItem, Side } from "../contract";
import type { Shape } from "../shapes";

/** Every allowed question of an indexed row is in the book or on the sheet already. */
export class NoEligibleQuestion extends Error {}

/** A question of a row, as the plan of a sheet knows it. */
export type RowQuestion = Pick<BookItem, "side" | "rowId" | "shape" | "question" | "face">;

/** The row that ran out, with the questions that it had before that and those of the other rows of its sheet (`beside`). */
export class ShortRow extends Error {
  constructor(message: string, readonly side: Side, readonly row: SnapshotRow, readonly taken: readonly unknown[], readonly beside: readonly RowQuestion[]) { super(message); }
}

type RowName = { sheetId: string; attempt: number; side: Side; rowId: string };
export const isSameRow = (a: RowName, b: RowName): boolean => a.sheetId === b.sheetId && a.attempt === b.attempt && a.side === b.side && a.rowId === b.rowId;

/**
 * Printed exercises (`keys`) that only one row of one sheet may use, and the questions that print them. With `only`, the row
 * may ask nothing else.
 */
export interface HeldQuestions extends RowName { keys: ReadonlySet<string>; questions: ReadonlySet<string>; only?: true }
const nameOf = (keys: readonly string[]): string => keys.join("\n");

/** The plans that one book may have, the first one included. A book that still stops after them is refused. */
export const MOST_PLANS = 4;

/** Whether the questions kept for the rows that ran out leave this question out of a row. */
export const isHeldFrom = (held: readonly HeldQuestions[], sheet: { id: string; attempt: number }, side: Side, rowId: string, keys: readonly string[]): boolean =>
  held.some(one => isSameRow(one, { sheetId: sheet.id, attempt: sheet.attempt, side, rowId })
    ? one.only === true && !one.questions.has(nameOf(keys)) : keys.some(key => one.keys.has(key)));

/**
 * The printed exercises of a question that a row may ask on its side, or null when the content rules or the Solution stored
 * with the side leave it out. The rows and the questions kept for them both decide with this.
 */
export function exercisesOnSide(sheet: SnapshotSheet, side: Side, shape: Shape, question: unknown): string[] | null {
  const own = sheet[side], face = shape.face(question), keys = printedExerciseKeys(face, shape.id, question);
  if (new Set(keys).size !== keys.length || exerciseProblem(sheet, own, shape.id, face, question)) return null;
  return own.authoredExample && sharesWithSolution(own.authoredExample, { face, answer: shape.answer(question) }) ? null : keys;
}

interface Planned { sheet: SnapshotSheet; attempt: number; items: readonly RowQuestion[]; pins?: unknown }
interface Candidate { keys: string[]; hardness: number }

/** Each different question that the row may ask on its sheet, before any other row has used one. */
function candidatesOf(sheet: SnapshotSheet, side: Side, { shape, limits }: SnapshotRow): Candidate[] {
  const space = shape.space?.(limits);
  const questions = space ? Array.from({ length: space.count }, (_, i) => space.at(i, "held").question) : shape.list?.(limits) ?? [];
  const found = new Map<string, Candidate>();
  for (const question of questions) {
    const keys = exercisesOnSide(sheet, side, shape, question);
    if (keys && !found.has(nameOf(keys))) found.set(nameOf(keys), { keys, hardness: exerciseDenominator(shape.face(question)) });
  }
  return [...found.values()];
}

/** The questions to keep for a short row, taken from the rows of `givers`, or null when they cannot give enough. */
function questionsFrom(givers: readonly Planned[], { side, row, taken }: ShortRow, sheet: SnapshotSheet, attempt: number, used: ReadonlySet<string>, held: readonly HeldQuestions[]): Pick<HeldQuestions, "keys" | "questions"> | null {
  const had = taken.map(question => printedExerciseKeys(row.shape.face(question), row.shape.id, question));
  const keys = new Set(had.flat()), questions = new Set(had.map(nameOf));
  const owners = new Map(givers.flatMap(entry => entry.pins ? [] : entry.items.flatMap(item =>
    printedExerciseKeys(item.face, item.shape, item.question).map(key => [key, { entry, item }] as const))));
  const wanted = candidatesOf(sheet, side, row).filter(one => !isHeldFrom(held, { id: sheet.id, attempt }, side, row.id, one.keys));
  const own = new Set(wanted.flatMap(one => one.keys));
  const spares = new Map<SnapshotRow, number[]>();
  const choices = wanted.flatMap(one => {
    const inBook = one.keys.filter(key => used.has(key)), [owner] = inBook.map(key => owners.get(key));
    if (!owner || inBook.some(key => owners.get(key)?.item !== owner.item)) return [];
    const { entry, item } = owner, ownerRow = entry.sheet[item.side].rows.find(({ id }) => id === item.rowId)!;
    const spare = spares.get(ownerRow) ?? candidatesOf(entry.sheet, item.side, ownerRow)
      .filter(other => !other.keys.some(key => used.has(key) || own.has(key))
        && !isHeldFrom(held, { id: entry.sheet.id, attempt: entry.attempt }, item.side, ownerRow.id, other.keys)).map(({ hardness }) => hardness);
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
    questions.add(nameOf(best.choice.keys));
    given.set(best.choice.given, (given.get(best.choice.given) ?? 0) + 1);
  }
  return { keys, questions };
}

/**
 * The questions to keep for a row that ran out: those it had, and for each place still empty one that another row can give
 * up, because that row has an unused question at least as hard. The row with the most of those gives first. The earlier
 * sheets are asked first, and the other rows of the same sheet only when those cannot give enough. Null when no row can, so
 * the book keeps its refusal.
 *
 * `held` has the rows helped before this one, and their questions stay theirs. A story or a pair of rewrites prints more than
 * one exercise, so a helped row that asks another question can lose several of its own and run out again. Then it may ask
 * only the questions kept for it, which always fill it.
 */
export function heldQuestions(short: unknown, sheet: SnapshotSheet, attempt: number, planned: readonly Planned[], used: ReadonlySet<string>, held: readonly HeldQuestions[] = []): HeldQuestions | null {
  if (!(short instanceof ShortRow)) return null;
  const { side, row, beside } = short, place = { sheetId: sheet.id, attempt, side, rowId: row.id };
  const before = held.find(one => isSameRow(one, place));
  if (before) return before.only ? null : { ...before, only: true };
  const fromSheet = () => questionsFrom([...planned, { sheet, attempt, items: beside }], short, sheet, attempt,
    new Set([...used, ...beside.flatMap(item => printedExerciseKeys(item.face, item.shape, item.question))]), held);
  const kept = questionsFrom(planned, short, sheet, attempt, used, held) ?? (beside.length ? fromSheet() : null);
  return kept && { ...place, ...kept };
}
