// The regroup state of an addition call: each carry as a pair of columns, the carries Maya still has to explain, and
// those she explained (practice C01, C02, #605). session.ts keeps it on the Session value and updates it after each
// checked reading (regroupAfter).
import type { OperationPackage, WorkedStep } from "@/lib/question-package";
import { evaluateSteps } from "./evaluate";
import { workSteps, type Session } from "./session";

/** The regroup state of a call: the columns that need it explained, and those where Maya explained it. */
export interface CarryRef { out: string; in: string }
export interface RegroupNeed extends CarryRef { at: string }
export interface Regroup {
  due: RegroupNeed[];
  said: CarryRef[];
  /** How many times Maya said each carry's regroup line (#605). Missing in a saved session from before: none. */
  times?: Record<string, number>;
}

/** The most times Maya says one carry's regroup line (#605, practice C02: the same script again and again): once, and once more when the child denies the carry. */
export const MAX_REGROUP_SAYS = 2;
export const carryKey = (c: CarryRef) => `${c.out}>${c.in}`;

export const sameCarry = (a: CarryRef, b: CarryRef) => a.out === b.out && a.in === b.in;

/** The columns whose regroup is due and not explained yet. */
export const pendingRegroup = (r: Regroup) => r.due.filter((c) => !r.said.some((v) => sameCarry(c, v)));

/** A carry may need explaining again after its destination column is complete. Keep completed work intact. */
export function guideStep(pkg: OperationPackage, done: readonly string[], regroup: Regroup): string {
  const pending = pendingRegroup(regroup);
  return workSteps(pkg).find((st) => !done.includes(st.id) || pending.some((c) => c.at === st.id))?.id ?? "result";
}

/** Old column-only explanation lists cannot distinguish adjacent carries. Restore their requirements conservatively. */
export function regroupOf(s: Session): Regroup {
  if (s.regroup) return { due: s.regroup.due.map((c) => ({ ...c })), said: s.regroup.said.map((c) => ({ ...c })), times: { ...s.regroup.times } };
  const pairs = s.package ? carryPairs(s.package) : [];
  return { due: (s.regroupDue ?? []).flatMap((at) => pairs.filter((c) => c.out.id === at || c.in.id === at).map((c) => ({ out: c.out.id, in: c.in.id, at }))), said: [] };
}

/**
 * Each carry of an addition, as a pair of columns: the one whose sum makes the carry (`out`, "7 + 9 = 16" in the ones)
 * and the next one, which takes it (`in`, the tens). Empty for any other operation.
 */
export function carryPairs(pkg: OperationPackage): { out: Extract<WorkedStep, { kind: "add-column" }>; in: Extract<WorkedStep, { kind: "add-column" }> }[] {
  // An evaluate question's additions are its parts' columns ("e1.ones", "e1.tens"): a carry pairs two columns of one
  // part, never the last column of one part with the first of the next (review of #760).
  const columns = (evaluateSteps(pkg) ?? pkg.steps).filter((st): st is Extract<WorkedStep, { kind: "add-column" }> => st.kind === "add-column");
  const partOf = (id: string) => (id.includes(".") ? id.slice(0, id.indexOf(".")) : "");
  return columns.slice(0, -1).flatMap((out, i) => (out.carryOut > 0 && columns[i + 1].carryIn === out.carryOut && partOf(out.id) === partOf(columns[i + 1].id) ? [{ out, in: columns[i + 1] }] : []));
}

/** Both columns of the carry the line explains, without marking an adjacent carry as explained. */
export function pairOf(pkg: OperationPackage, id: string, source: boolean): CarryRef[] {
  return carryPairs(pkg).filter((c) => source ? c.out.id === id : c.in.id === id).map((c) => ({ out: c.out.id, in: c.in.id }));
}
