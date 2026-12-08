// Maya's board for a Workbook v2 question (UNI-392): the workbook's own marks, step by step, from the question's board
// plan (maya-v2-board.ts, UNI-395), drawn in lockstep with what Maya says. Pure TypeScript: no clock, no network.
//
// B2 still decides WHEN the board draws: each accepted sentence is read by the question's kind (board-ties.ts), and a
// sentence that draws a step of the work is the cue. For a v2 question, that sentence draws the plan's worked steps up
// to the step it is about instead of the kind's own commands, one batch per sentence, released when Maya finishes the
// sentence (voice) or animated in order (chat), as before. A frame that would complete an answer part before the
// question is solved is never drawn (v2BoardFrame gives null; D-326): the board stops at the last safe step. Notes and
// the division's layout stay the kind's. Any other question, and a plan the board core cannot draw 1:1, are unchanged.
import { PLACE_NAMES } from "@/lib/board/types";
import { v2BoardFrame, v2BoardSafeSteps, type V2BoardCell, type V2BoardPlan } from "@/lib/maya-v2-board";
import { methodBriefOf } from "@/lib/maya-v2-teaching";
import type { OperationPackage } from "@/lib/question-package";
import type { BoardRead, TiedDrawing } from "./board-ties";
import { tutorKindOf } from "./tutor-kinds";
import type { TutorCommand } from "./tutor-kind";

/** The key of a worked step of the plan on the board (1 for the first). */
export const v2Key = (k: number) => `v2:${k}`;
/** How many worked steps the keys show: steps 1, 2... while each is there (a step whose batch was skipped is not). */
export const v2Shown = (keys: readonly string[]) => {
  let n = 0;
  while (keys.includes(v2Key(n + 1))) n++;
  return n;
};

/** The same ids the kinds use: the opening's columns ("question") and the division kind's bracket. */
const COLUMNS_ID = "question";
const DIVISION_ID = "tutor-division";
/** The kind's own commands a v2 sentence keeps: its notes, and the bracket's layout (the same command either way). */
const KEPT_OPS = new Set(["write", "division"]);

const placeName = (p: number) => PLACE_NAMES[p];
const placeOfKey = (name: string) => (PLACE_NAMES as readonly string[]).indexOf(name.trim().replace(/ /g, "_"));

/** The place of each step of the board core's long division (division.ts), first step first. */
function coreSteps(dividend: string, divisor: string): number[] {
  const d = Number(divisor);
  const first = [...dividend].findIndex((_, i) => Number(dividend.slice(0, i + 1)) >= d);
  const start = first < 0 ? dividend.length - 1 : first;
  return Array.from({ length: dividend.length - start }, (_, i) => dividend.length - 1 - (start + i));
}

/**
 * Whether the board core draws the plan 1:1. Columns: one-digit multipliers only (the core adds work rows for more),
 * places it names, carries and cross-outs with a place on their right. Bracket: the quotient digits sit exactly over the
 * core's steps, none of them 0 (the core writes a product row for a 0; the workbook does not).
 */
function drawable(plan: V2BoardPlan): boolean {
  const cells = plan.steps.flat();
  if (cells.some((c) => c.place >= PLACE_NAMES.length)) return false;
  if (plan.layout.kind === "column") {
    const { op, top, bottom } = plan.layout;
    if (top.length > 7 || bottom.length > 7 || (op === "×" && bottom.length !== 1)) return false;
    return cells.every((c) => c.place >= 1 || c.mark === "write" || c.mark === "borrow");
  }
  const { dividend, divisor } = plan.layout;
  if (dividend.length > 6 || divisor.length > 3) return false;
  const quotient = cells.filter((c) => c.mark === "quotient");
  const places = coreSteps(dividend, divisor);
  return quotient.length === places.length && quotient.every((c, i) => c.place === places[i] && c.digit !== "0");
}

/**
 * Whether the kind teaching the package draws on the objects the plan draws on, for the same numbers: the opening's
 * "question" columns (the column kind, or the multiply kind's single-row product) or the division kind's bracket. A
 * claim, a trial factor or any other kind keeps its own drawing.
 */
function kindDraws(pkg: unknown, plan: V2BoardPlan): boolean {
  const op = (pkg as Partial<OperationPackage> | null)?.operation;
  if (!op || !Array.isArray(op.operands)) return false;
  const L = plan.layout;
  const numbers = L.kind === "column" ? [L.top, L.bottom] : [L.dividend, L.divisor];
  if (op.operands.length !== 2 || !op.operands.every((n, i) => String(n) === numbers[i])) return false;
  const kind = tutorKindOf(pkg as OperationPackage);
  const offers = kind ? kind.drawings(pkg as OperationPackage).map((d) => d.id) : [];
  if (L.kind === "bracket") return kind?.id === "multiply" && offers.includes("division");
  return (kind?.id === "column" || kind?.id === "multiply") && offers.includes("digit") && !offers.includes("row") && !offers.includes("division");
}

/** The plan Maya's board draws for this package, or null: not a v2 question, no plan, or one the core cannot draw 1:1. */
export function v2BoardOf(pkg: unknown): V2BoardPlan | null {
  const plan = methodBriefOf(pkg)?.board ?? null;
  return plan && plan.version === 1 && drawable(plan) && kindDraws(pkg, plan) ? plan : null;
}

/** The last step (counted from 1) holding a cell that matches, or null. */
const lastStepWith = (plan: V2BoardPlan, match: (c: V2BoardCell) => boolean) => {
  const k = plan.steps.findLastIndex((cells) => cells.some(match));
  return k < 0 ? null : k + 1;
};

/** How many worked steps a kind's drawing key reaches: an answer digit, a trade, a division step. Null: not a step. */
export function v2KeyTarget(plan: V2BoardPlan, key: string): number | null {
  const [kind, rest = ""] = key.split(":");
  if (plan.layout.kind === "column") {
    const p = placeOfKey(rest);
    const trade = plan.layout.op === "-" ? "cross-out" : "carry";
    if (p < 0) return null;
    if (kind === "digit") return lastStepWith(plan, (c) => c.mark === "write" && c.place === p);
    // A trade out of (addition) or into (subtraction) a place: the carry or the cross-out on its left.
    if (kind === "trade") return lastStepWith(plan, (c) => c.mark === trade && c.place === p + 1);
    return null;
  }
  if (kind !== "step" || !/^\d+$/.test(rest)) return null;
  const q = coreSteps(plan.layout.dividend, plan.layout.divisor)[Number(rest) - 1];
  if (q === undefined) return null;
  // The core's step n is its quotient digit, product and difference: the workbook's two steps, up to what is left.
  const restAt = (cells: readonly V2BoardCell[]) => { const r = cells.filter((c) => c.mark === "rest"); return r.length ? Math.min(...r.map((c) => c.place)) : null; };
  const k = plan.steps.findLastIndex((cells) => cells.some((c) => c.mark === "quotient" && c.place === q) || restAt(cells) === q);
  return k < 0 ? null : k + 1;
}

/** The board commands of one worked step (0-based), on the kind's objects, for the core to check. */
export function v2StepCommands(plan: V2BoardPlan, k: number): TutorCommand[] {
  const cells = plan.steps[k] ?? [];
  if (plan.layout.kind === "column") {
    return cells.flatMap((c): TutorCommand[] => {
      if (c.mark === "write") return [{ op: "put", target: { objectId: COLUMNS_ID, part: "cell", rowId: "answer", column: placeName(c.place) }, value: c.digit }];
      if (c.mark === "carry") return [{ op: "regroup", id: `v2-carry-${placeName(c.place - 1)}`, objectId: COLUMNS_ID, rowId: "answer", kind: "carry", from: placeName(c.place - 1), to: placeName(c.place) }];
      // The cross-out names the borrow: the core strikes the place and writes both new values (the borrow marks).
      if (c.mark === "cross-out") return [{ op: "regroup", id: `v2-borrow-${placeName(c.place)}`, objectId: COLUMNS_ID, rowId: "top", kind: "borrow", from: placeName(c.place), to: placeName(c.place - 1) }];
      return [];
    });
  }
  const steps = coreSteps(plan.layout.dividend, plan.layout.divisor);
  const stepAt = (place: number) => steps.indexOf(place) + 1;
  const row = (rowId: string, value: string): TutorCommand => ({ op: "put", target: { objectId: DIVISION_ID, part: "row", rowId }, value });
  const spelled = (of: readonly V2BoardCell[]) => [...of].sort((a, b) => b.place - a.place).map((c) => c.digit).join("");
  const out: TutorCommand[] = [];
  for (const c of cells.filter((x) => x.mark === "quotient")) out.push({ op: "put", target: { objectId: DIVISION_ID, part: "cell", rowId: "quotient", column: placeName(c.place) }, value: c.digit });
  for (const mark of ["product", "rest"] as const) {
    const of = cells.filter((x) => x.mark === mark);
    if (of.length) out.push(row(`${mark === "product" ? "product" : "difference"}${stepAt(Math.min(...of.map((x) => x.place)))}`, spelled(of)));
  }
  for (const c of cells.filter((x) => x.mark === "bring-down")) out.push(row(`bring${stepAt(c.place)}`, c.digit));
  return out;
}

/** The commands and keys of the steps after `shown`, up to `to`, while each frame may be shown. */
function stepsBetween(plan: V2BoardPlan, shown: number, to: number, solved: boolean): { commands: TutorCommand[]; keys: string[]; shown: number } {
  const commands: TutorCommand[] = [];
  const keys: string[] = [];
  let at = shown;
  while (at < to && v2BoardFrame(plan, at + 1, solved) !== null) {
    commands.push(...v2StepCommands(plan, at));
    keys.push(v2Key(++at));
  }
  return { commands, keys, shown: at };
}

/**
 * B2 for a v2 question. `derive(drawn, sent)` is the kind's reading (deriveDrawings); its first `from` drawings are
 * fixed (streamed before, #1107). The kind reads against the board as the plan shows it: every kind key the shown steps
 * cover counts as drawn (sent while the step is). Each later drawing that reaches a step draws the plan's steps up to it
 * instead of the kind's commands; one with nothing new to draw is dropped (its reads say why), and the rest are
 * renumbered, with their note ids. Any other package: `derive` as it is.
 */
export function v2Derive(
  pkg: unknown,
  kindKeys: readonly string[],
  drawn: readonly string[],
  sent: readonly string[],
  from: number,
  solved: boolean,
  noteId: (batch: number, i: number) => string,
  derive: (drawn: string[], sent: string[]) => { drawings: TiedDrawing[]; reads: BoardRead[] },
): { drawings: TiedDrawing[]; reads: BoardRead[] } {
  const plan = v2BoardOf(pkg);
  if (!plan) return derive([...drawn], [...sent]);
  const covered = (shown: number) => kindKeys.filter((k) => { const t = v2KeyTarget(plan, k); return t !== null && t <= shown; });
  const shownIn = (keys: readonly string[]) => v2Shown(keys);
  const confirmed = drawn.filter((k) => !sent.includes(k));
  const result = derive([...new Set([...drawn, ...covered(shownIn(drawn))])], [...new Set([...sent, ...covered(shownIn(drawn)).filter((k) => !covered(shownIn(confirmed)).includes(k))])]);
  const cap = solved ? plan.steps.length : v2BoardSafeSteps(plan);
  const out: TiedDrawing[] = result.drawings.slice(0, from);
  const index = new Map<number, number>(out.map((_, i) => [i, i]));
  let shown = shownIn([...drawn, ...out.flatMap((d) => d.keys)]);
  const reads = result.reads.map((r) => ({ ...r }));
  result.drawings.slice(from).forEach((d, j) => {
    const at = from + j;
    const targets = d.keys.map((k) => v2KeyTarget(plan, k));
    const renumbered = (commands: readonly TutorCommand[]) => { let n = 0; return commands.map((c) => (c.op === "write" ? { ...c, id: noteId(out.length, n++) } : c)); };
    const after = d.after.flatMap((a) => (index.has(a) ? [index.get(a)!] : []));
    if (targets.every((t) => t === null)) {
      index.set(at, out.length);
      out.push({ ...d, commands: renumbered(d.commands), after });
      return;
    }
    const wanted = Math.max(...targets.map((t) => t ?? 0));
    const steps = stepsBetween(plan, shown, Math.min(cap, wanted), solved);
    const kept = d.commands.filter((c) => KEPT_OPS.has(String(c.op)));
    if (kept.length + steps.commands.length === 0) {
      // Nothing new on the board: the step is shown already, or its frame would complete the answer (D-326).
      for (const r of reads) if (r.sentence === d.sentence && r.drew) Object.assign(r, { drew: false, reason: wanted > shown ? "unsafe" : "repeat" });
      return;
    }
    const keys = [...d.keys.filter((_, i) => targets[i] === null || targets[i]! <= steps.shown), ...steps.keys];
    shown = steps.shown;
    index.set(at, out.length);
    out.push({ sentence: d.sentence, commands: [...renumbered(kept), ...steps.commands], keys, after });
  });
  return { drawings: out, reads };
}

/**
 * When the child's right answer first stands: the plan's steps not drawn yet, the answer's included, with the bracket's
 * layout when it is not on the board (no commands: all drawn). Null: not a v2 question, so the kind's own final drawing.
 */
export function v2Final(pkg: unknown, drawn: readonly string[]): { commands: TutorCommand[]; keys: string[] } | null {
  const plan = v2BoardOf(pkg);
  if (!plan) return null;
  const steps = stepsBetween(plan, v2Shown(drawn), plan.steps.length, true);
  if (!steps.commands.length) return { commands: [], keys: steps.keys };
  const layout = plan.layout.kind === "bracket" && !drawn.includes("division")
    ? [{ op: "division", id: DIVISION_ID, dividend: plan.layout.dividend, divisor: plan.layout.divisor, place: { region: "main" } }] : [];
  return { commands: [...layout, ...steps.commands], keys: [...(layout.length ? ["division"] : []), ...steps.keys] };
}
