// The child's entry in one answer step cell of Maya's board (UNI-392, UNI-9): a carry digit, a quotient digit or a part
// of the simplest fraction. It is the graded board channel next to the checked exchange; free ink is never graded. Code
// computes the step's value from the question package's worked steps and says only whether the entry matches it, never
// the value itself (D-326): nothing here returns, says or draws the expected value.
import type { OperationPackage, Place, WorkedStep } from "@/lib/question-package";

export const STEP_ENTRY_RPC = "maya.entry";

/** The places a cell can name, as the package's worked steps name them. */
const PLACES: readonly Place[] = ["ones", "tens", "hundreds", "thousands", "ten thousands", "hundred thousands", "millions"];

/**
 * One answer step cell. `carry`: the ten carried into this column of a column addition, written over it. `quotient`:
 * the quotient digit written over this place of the dividend in long division. `fraction`: a part of the simplest form
 * the work reduces to.
 */
export type StepEntryCell =
  | { kind: "carry"; place: Place }
  | { kind: "quotient"; place: Place }
  | { kind: "fraction"; part: "numerator" | "denominator" };

/** A revision names the lesson board at the time this cell was offered, as for the checked exchange. */
export interface StepEntryTarget {
  lessonId: string;
  turnId: string;
  boardRevision: number;
  /** The board object that holds the cell: the columns, the division or the fraction. */
  objectId: string;
  cell: StepEntryCell;
  batchId: string;
}

/** What the child is told: right or not, and why not without the value. "stale": no entry is offered for this target. */
export type StepEntryResult = "correct" | "different" | "unreadable" | "stale";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const id = (field: unknown): field is string => typeof field === "string" && field.length > 0 && field.length <= 160;

export function readStepEntryCell(value: unknown): StepEntryCell | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value).sort().join(",");
  if ((value.kind === "carry" || value.kind === "quotient") && keys === "kind,place" && PLACES.includes(value.place as Place)) {
    return { kind: value.kind, place: value.place as Place };
  }
  if (value.kind === "fraction" && keys === "kind,part" && (value.part === "numerator" || value.part === "denominator")) {
    return { kind: "fraction", part: value.part };
  }
  return null;
}

export function readStepEntryTarget(value: unknown): StepEntryTarget | null {
  if (!isRecord(value)) return null;
  const { lessonId, turnId, boardRevision, objectId, batchId } = value;
  const cell = readStepEntryCell(value.cell);
  if (!id(lessonId) || !id(turnId) || !id(objectId) || !id(batchId) || !cell || typeof boardRevision !== "number" ||
    !Number.isSafeInteger(boardRevision) || boardRevision < 1) return null;
  return { lessonId, turnId, boardRevision, objectId, cell, batchId };
}

const sameCell = (a: StepEntryCell, b: StepEntryCell) => JSON.stringify(a) === JSON.stringify(b);

export function sameStepEntryTarget(a: StepEntryTarget | undefined, b: StepEntryTarget): boolean {
  return !!a && a.lessonId === b.lessonId && a.turnId === b.turnId && a.boardRevision === b.boardRevision &&
    a.objectId === b.objectId && a.batchId === b.batchId && sameCell(a.cell, b.cell);
}

/** The most digits a cell takes: one digit over a column, a fraction part up to the package's 4-digit numbers. */
export function stepEntryLength(cell: StepEntryCell): number {
  return cell.kind === "fraction" ? 4 : cell.kind === "carry" ? 2 : 1;
}

/** The child's untrusted entry: digits only, within the cell's length. Leading zeros are the same number. */
export function readStepEntryValue(raw: unknown, cell: StepEntryCell): number | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  return new RegExp(`^[0-9]{1,${stepEntryLength(cell)}}$`).test(text) ? Number(text) : null;
}

/** An RPC payload from the child's screen: the target and the raw entry, bounded before it is parsed. */
export function readStepEntryRequest(payload: string): { target: StepEntryTarget; value: string } | null {
  if (payload.length > 1000) return null;
  let data: unknown;
  try { data = JSON.parse(payload); } catch { return null; }
  if (!isRecord(data) || typeof data.value !== "string" || data.value.length > 16) return null;
  const target = readStepEntryTarget(data.target);
  return target ? { target, value: data.value } : null;
}

const RESULTS: readonly StepEntryResult[] = ["correct", "different", "unreadable", "stale"];

/** The screen sends one entry to Maya's worker (the room hook's `entry`) and reads its verdict, never the cell's value; null when it did not reach the worker. */
export async function sendStepEntry(
  room: { localParticipant: { performRpc(params: { destinationIdentity: string; method: string; payload: string; responseTimeout?: number }): Promise<string> } },
  worker: string, target: StepEntryTarget, value: string,
): Promise<StepEntryResult | null> {
  try {
    const answer = await room.localParticipant.performRpc({ destinationIdentity: worker, method: STEP_ENTRY_RPC, payload: JSON.stringify({ target, value }), responseTimeout: 5000 });
    return RESULTS.find((result) => result === answer) ?? null;
  } catch { return null; }
}

type StepOf<K extends WorkedStep["kind"]> = Extract<WorkedStep, { kind: K }>;
const stepsOf = <K extends WorkedStep["kind"]>(pkg: OperationPackage, kind: K) =>
  pkg.steps.filter((step): step is StepOf<K> => step.kind === kind);

/**
 * The value code computed for a cell, or null when code does not know one there: the cell is not part of this
 * question's written method, or nothing is written in it (no carry into the column, a 0 left of the quotient).
 * Server only: it must never reach the child's screen, speech or board.
 */
export function stepEntryExpected(pkg: OperationPackage, cell: StepEntryCell): number | null {
  if (cell.kind === "carry") {
    if (pkg.operation.kind !== "add") return null;
    const column = stepsOf(pkg, "add-column").find((step) => step.place === cell.place);
    return column && column.carryIn > 0 ? column.carryIn : null;
  }
  if (cell.kind === "quotient") {
    if (pkg.operation.kind !== "divide") return null;
    const digit = stepsOf(pkg, "divide-digit").find((step) => step.place === cell.place);
    return digit && digit.write !== null ? digit.write : null;
  }
  if (!pkg.operation.kind.startsWith("fraction-")) return null;
  const simplest = stepsOf(pkg, "simplify").at(-1)?.to;
  return simplest ? simplest[cell.part] : null;
}

/** Every cell code can grade for this question, in the order the work writes them. */
export function stepEntryCells(pkg: OperationPackage): StepEntryCell[] {
  const cells: StepEntryCell[] = [
    ...stepsOf(pkg, "add-column").map((step): StepEntryCell => ({ kind: "carry", place: step.place })),
    ...stepsOf(pkg, "divide-digit").map((step): StepEntryCell => ({ kind: "quotient", place: step.place })),
    { kind: "fraction", part: "numerator" },
    { kind: "fraction", part: "denominator" },
  ];
  return cells.filter((cell) => stepEntryExpected(pkg, cell) !== null);
}

/**
 * Grade the child's entry against code's value for the cell. Only the verdict comes back: "unreadable" says the entry
 * is not digits that fit the cell, "different" that it is another number; neither says which number is right.
 * Null when code knows no value for the cell, so nothing is graded.
 */
export function gradeStepEntry(pkg: OperationPackage, cell: StepEntryCell, raw: unknown): Exclude<StepEntryResult, "stale"> | null {
  const expected = stepEntryExpected(pkg, cell);
  if (expected === null) return null;
  const value = readStepEntryValue(raw, cell);
  if (value === null) return "unreadable";
  return value === expected ? "correct" : "different";
}

/** The cell as a screen reader names it. No value. */
export function stepEntryLabel(cell: StepEntryCell): string {
  if (cell.kind === "carry") return `Carry digit over the ${cell.place} column`;
  if (cell.kind === "quotient") return `Quotient digit over the ${cell.place} place`;
  return `${cell.part === "numerator" ? "Numerator" : "Denominator"} of the simplest fraction`;
}
