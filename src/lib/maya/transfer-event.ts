// The learning event of the related question after the call's question (#1144), split out of session.ts: the checked
// exchange's, the multiplication lesson's (#1154) and the fraction lesson's (#1156).
import { MAX_HINTS, MAX_TIME_MS, type NewLearningEvent } from "@/lib/learning-events";
import type { RegroupingInstruction } from "./checked-exchange";
import { transferOutcome } from "./checked-exchange-turns";
import { fractionTransferEvent } from "./checked-fraction-hooks";
import { multiplyTransferEvent } from "./multiply-session";
import { endTime, learningEvent, type Session } from "./session";
import { transferPackage } from "./transfer";

/**
 * The learning event of the related question after the call's question (#1144), or null when none started or the call
 * question's event was not written. It names that event (`relatedEventId`), never the workbook or assessment question.
 * Result: right on the child's own; right_with_help after hints, a demonstration, or help nobody confirmed (never
 * "right"); blank when unfinished. The help is in `assistance`. One related question never makes a standard secure.
 */
/** The related question's learning event key: the call question's event key, `call:<id>`, with ":transfer". */
export const transferEventKey = (callId: string) => `call:${callId}:transfer`;

export function transferLearningEvent(session: Session, family: { parentId: string; childId: string }, relatedEventId: string): NewLearningEvent | null {
  const original = learningEvent(session, family);
  if (!original) return null;
  if (session.checkedFraction) return fractionTransferEvent(session, original, relatedEventId, transferEventKey(session.callId), endTime(session));
  if (session.checkedMultiply?.transfer) {
    const m = multiplyTransferEvent(session.checkedMultiply, session.package!);
    return m && {
      ...original,
      key: transferEventKey(session.callId),
      question: { source: "transfer", relatedEventId, text: m.text },
      result: m.result,
      stuckStep: m.result === "right" ? null : "result",
      hints: Math.min(m.hintedTurns, MAX_HINTS),
      timeMs: Math.min(Math.max(0, endTime(session) - (m.startedAt ?? session.startedAt!)), MAX_TIME_MS),
      assistance: m.assistance,
    };
  }
  const transfer = session.checkedExchange?.transfer;
  if (!transfer || (transfer.state !== "started" && transfer.state !== "finished")) return null;
  const turns = session.checkedExchange!.turns.filter((turn) => turn.transfer);
  const outcome = transferOutcome(session).transfer!;
  const result = outcome.result === "unfinished" ? "blank" : outcome.assistance === "independent" ? "right" : "right_with_help";
  const column = (step: RegroupingInstruction["step"] | undefined) => step === "tens" ? "tens" : step === "combine" ? "result" : "ones";
  const helped = turns.find((turn) => turn.support);
  const open = !transfer.done.includes("ones") ? "ones" : !transfer.done.includes("tens") ? "tens" : "result";
  const started = transfer.startedAt ?? session.startedAt!;
  return {
    ...original,
    key: transferEventKey(session.callId),
    question: { source: "transfer", relatedEventId, text: transferPackage(session.package!, transfer.operands).text },
    result,
    stuckStep: result === "right" ? null : result === "blank" ? open : column(helped?.instruction?.step),
    hints: Math.min(turns.filter((turn) => turn.support === "hinted").length, MAX_HINTS),
    timeMs: Math.min(Math.max(0, endTime(session) - started), MAX_TIME_MS),
    assistance: outcome.assistance,
  };
}
