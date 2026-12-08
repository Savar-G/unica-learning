// The checked lesson a session runs, read in one place: the exchange of a subtraction that regroups (#1144), the
// multiplication lesson (#1154) and the fraction lesson (#1156). The adapters (maya-text, maya-call, the voice worker)
// read a lesson's turns and board actions through these, whichever lesson it is.
import type { ExchangeTarget } from "./checked-exchange";
import { asBoardActions } from "./checked-multiply";
import type { Session } from "./session";

/** One board action of a checked lesson turn, as the adapters read it. */
export interface CheckedLessonAction {
  batchId: string;
  kind: string;
  delivery: "generated" | "sent";
  fate?: "shown" | "skipped" | "cancelled";
  presented?: true;
}

/** A checked lesson turn as the adapters read it: its id, board actions, playback and the child's action. */
export interface CheckedLessonTurn {
  id: string;
  actions: readonly CheckedLessonAction[];
  playback?: "finished" | "interrupted";
  childAction?: ExchangeTarget;
}

export const hasCheckedLesson = (s: Session): boolean => !!(s.checkedExchange || s.checkedMultiply || s.checkedFraction);

/** The checked lesson's turns, or none when the session runs no checked lesson. */
export function checkedLessonTurns(s: Session): readonly CheckedLessonTurn[] {
  if (s.checkedExchange) return s.checkedExchange.turns;
  if (s.checkedMultiply) return s.checkedMultiply.turns.map((t) => ({ id: t.id, actions: asBoardActions(t.actions), playback: t.playback, childAction: t.childAction }));
  return s.checkedFraction?.turns ?? [];
}
