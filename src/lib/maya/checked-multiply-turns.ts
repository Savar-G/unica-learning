// The checked multiplication lesson's hooks into a Session (#1154): the host view multiply-lesson.ts plans from, the help
// port its deliveries record through, and the delivery of a planned turn. checked-exchange-turns.ts and session.ts call it.
import type { ExchangeAction, ExchangeTarget } from "./checked-exchange";
import { asBoardActions, multiplyTransferPackage, type MultiplyTurn } from "./checked-multiply";
import { multiplyTransferFor, type MultiplySessionHost } from "./multiply-lesson";
import { applyMultiplyTurn, multiplyCommittedNumber, multiplySessionHost, type MultiplyHelpPort } from "./multiply-session";
import { saysGuess, wholeTurn, wholeValue } from "./numbers";
import { doneReply, yesReply } from "./teaching-reads";
import { childSaysFalse } from "./tutor";
import { recordExchangeHelp } from "./checked-exchange-turns";
import { boardTexts, closeCause, end, hasTranscriptAlternatives, heardAnswers, isTeaching, limitsOf, tellsAnswer, transferEventKey, tutorTeachingNow, waitForChild, type Effect, type Session, type StepResult } from "./session";

export const hasCheckedLesson = (s: Session): boolean => !!(s.checkedExchange || s.checkedMultiply);

export function checkedLessonTurns(s: Session): readonly { id: string; actions: readonly ExchangeAction[]; playback?: "finished" | "interrupted"; childAction?: ExchangeTarget }[] {
  if (s.checkedExchange) return s.checkedExchange.turns;
  if (s.checkedMultiply) return s.checkedMultiply.turns.map((t) => ({ id: t.id, actions: asBoardActions(t.actions), playback: t.playback, childAction: t.childAction }));
  return [];
}

export function multiplyHost(s: Session): MultiplySessionHost {
  const lesson = s.checkedMultiply;
  const related = lesson?.transfer?.state === "started" && s.package
    ? multiplyTransferPackage(s.package, lesson.transfer.operands)
    : null;
  const activePkg = related ?? s.package;
  const view: Session = related ? { ...s, package: related, done: [], solved: null, lastResult: null, passed: [] } : s;
  const text = s.turn?.text.trim() ?? "";
  const body = wholeTurn(text);
  const committedNumber = saysGuess(text) ? null : multiplyCommittedNumber(lesson, body, wholeValue);
  const unclear = !!s.turn && (s.turn.uncertain || hasTranscriptAlternatives(s));
  const rightProduct = !unclear && !s.scopeDue && !!activePkg &&
    heardAnswers(view).some((a) => a.step === "result" && a.verdict === "right");
  return multiplySessionHost(s, {
    closingAtMs: limitsOf(s).closingAtMs,
    tutorTeachingNow: tutorTeachingNow(s),
    isTeachingState: isTeaching(s.state),
    hasAlternatives: hasTranscriptAlternatives(s),
    rightProduct,
    childSaysFalse: !!s.turn && childSaysFalse(s.turn.text),
    committedNumber,
    yesReply: !!s.turn && yesReply(s.turn.text),
    doneReply: !!s.turn && doneReply(s.turn.text),
    tellsAnswer: (pkg, texts) => tellsAnswer(view, pkg, texts, [], false),
    boardTexts: (cmd) => boardTexts(cmd),
  });
}

export const multiplyHelpPort = (s: Session): MultiplyHelpPort => ({
  help(kind) {
    if (kind === "hint") s.hints += 1;
    recordExchangeHelp(s, kind);
  },
});

export function deliverMultiply(s: Session, plan: MultiplyTurn, effects: Effect[]): StepResult {
  const delivered = applyMultiplyTurn(s.checkedMultiply!, plan, { now: s.now!, eventKey: transferEventKey(s.callId) },
    () => multiplyTransferFor(multiplyHost(s)));
  const { text } = delivered;
  if (delivered.solved) {
    s.solved = "child";
    s.lastResult = "right";
  }
  if (plan.childAction) {
    recordExchangeHelp(s, "guided");
    effects.push({ kind: "cancel_output" });
  }
  s.batches += plan.actions.length;
  effects.push({ kind: "say", act: delivered.closes ? "close" : "guide", text, exchangeTurnId: plan.id });
  delete s.tutor!.offer;
  delete s.mathClaim;
  if (delivered.closes) {
    s.turns.push({ at: s.now!, speaker: "maya", text, state: "CLOSE", act: "close" });
    end(s, closeCause(s), effects, false);
    return { session: s, effects, refusal: null };
  }
  for (const { sentence, ...batch } of delivered.boards) effects.push({ kind: "board", sentence, batch });
  s.turns.push({ at: s.now!, speaker: "maya", text, state: s.state, act: "guide" });
  s.turn = null;
  waitForChild(s);
  return { session: s, effects, refusal: null };
}
