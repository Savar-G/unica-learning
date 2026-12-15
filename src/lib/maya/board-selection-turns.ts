// #1152: the child points to a board object in a checked lesson (split out of ./session.ts, which re-exports the public
// part): the offer, the checked reply to a tap, and what the tutor brief reads of it.
import { readSelectionTarget, selectionWords, type ObjectFacts, type SelectedObject, type SelectionOffer, type SelectionProposal, type SelectionTarget } from "./board-selection";
import { isObject, isTeaching, limitsOf, tellsAnswer, waitForChild, type Effect, type Session, type StepResult } from "./session";

export interface BoardSelection { selectionId: string; objectId: string; batchId: string; boardRevision: number; result: SelectionProposal["result"]; mayaTurn: number; facts?: ObjectFacts }
const MAX_BOARD_SELECTIONS = 20;

/** #1152: the child may point to a board object while Maya waits for them in a checked lesson. */
export function selectionOffer(s: Session): SelectionOffer | undefined {
  const lesson = s.checkedExchange;
  if (!lesson || !s.package || s.startedAt === null || s.outcome || s.safety.flagged || s.sensitiveHold || s.stopRequested ||
    s.noBoard || !isTeaching(s.state) || s.expect !== "child" || s.turn) return;
  const mayaTurns = s.turns.filter((t) => t.speaker === "maya").length;
  return { lessonId: lesson.id, turnId: `${lesson.id}:m${mayaTurns}`, boardRevision: s.batches, question: s.package.text };
}

/** The object the child's last answered selection names, while the board is still the one they pointed at. */
export function selectedObject(s: Session): SelectedObject | undefined {
  const last = s.boardSelections?.at(-1);
  if (last?.result === "answer" && last.boardRevision === s.batches) return { objectId: last.objectId, batchId: last.batchId, boardRevision: last.boardRevision };
}

export function selectionSeen(s: Session, selectionId: string): boolean {
  return !!s.boardSelectionIds?.includes(selectionId) || !!s.boardSelections?.some((record) => record.selectionId === selectionId);
}

/**
 * The checked reply to one tap. `found`: the object as the child's screen shows it on the current board (its facts, from
 * the command that drew it), or null when it is not there. A revision or turn the board has moved past asks again.
 */
export function boardSelectionProposal(s: Session, target: SelectionTarget, found: ObjectFacts | null, at: number): SelectionProposal | null {
  const offer = selectionOffer(s);
  if (!offer || selectionSeen(s, target.selectionId) || at - s.startedAt! >= limitsOf(s).closingAtMs ||
    target.lessonId !== offer.lessonId || target.question !== offer.question) return null;
  if (!found) return { boardSelection: 1, target, result: "removed" };
  if (target.boardRevision !== offer.boardRevision || target.turnId !== offer.turnId) return { boardSelection: 1, target, result: "changed" };
  const words = selectionWords({ boardSelection: 1, result: "answer", facts: found, detail: true })!;
  const detail = !tellsAnswer(s, s.package!, words, [], false);
  if (!detail && tellsAnswer(s, s.package!, selectionWords({ boardSelection: 1, result: "answer", facts: found, detail: false })!, [], false)) return null;
  return { boardSelection: 1, target, result: "answer", facts: found, detail };
}

/**
 * A stale tap after Maya's last words already asked the child to point again: she says nothing new. Without this, a child
 * tapping an old object again and again would hear the same request each time.
 */
export function selectionRepeat(s: Session, proposal: SelectionProposal): boolean {
  const last = s.boardSelections?.at(-1);
  return proposal.result !== "answer" && last !== undefined && last.result !== "answer" &&
    s.turns.findLastIndex((t) => t.speaker === "maya") === last.mayaTurn && !s.turns.slice(last.mayaTurn).some((t) => t.speaker === "child");
}

export function checkSelection(s: Session, value: unknown): SelectionProposal | null {
  if (!isObject(value)) return null;
  const target = readSelectionTarget(value.target);
  const result = value.result;
  if (!target || (result !== "answer" && result !== "changed" && result !== "removed")) return null;
  const facts = result === "answer" ? value.facts as ObjectFacts | undefined : undefined;
  if (result === "answer" && (!isObject(facts) || typeof value.detail !== "boolean")) return null;
  const proposal = boardSelectionProposal(s, target, result === "removed" ? null : facts ?? { kind: "named", name: "that part" }, s.now ?? 0);
  if (!proposal || proposal.result !== result) return null;
  if (result !== "answer") return proposal;
  // The detail flag is code's own answer check, run again on replay.
  return proposal.detail === value.detail ? proposal : null;
}

export function deliverSelection(s: Session, proposal: SelectionProposal, effects: Effect[]): StepResult {
  const text = selectionWords(proposal)!.join(" ");
  // A tap on a current object replaces what Maya had left to say or draw. A stale tap does not: she finishes first.
  if (proposal.result === "answer") effects.push({ kind: "cancel_output" });
  const { target } = proposal;
  s.boardSelections = [...(s.boardSelections ?? []), {
    selectionId: target.selectionId, objectId: target.objectId, batchId: target.batchId, boardRevision: target.boardRevision,
    result: proposal.result, mayaTurn: s.turns.length, ...(proposal.facts ? { facts: structuredClone(proposal.facts) } : {}),
  }].slice(-MAX_BOARD_SELECTIONS);
  rememberSelection(s, target.selectionId);
  effects.push({ kind: "say", act: "guide", text });
  s.turns.push({ at: s.now!, speaker: "maya", text, state: s.state, act: "guide" });
  if (proposal.result === "answer") {
    delete s.tutor?.offer;
    delete s.mathClaim;
  }
  waitForChild(s);
  return { session: s, effects, refusal: null };
}

export function rememberSelection(s: Session, selectionId: string) {
  s.boardSelectionIds = [...(s.boardSelectionIds ?? []), selectionId];
}

/** For the tutor brief: what the child pointed to, when Maya's last message answered that selection. */
export function pointedObject(s: Session): ObjectFacts | undefined {
  const last = s.boardSelections?.at(-1);
  if (last?.result !== "answer" || s.turns.findLastIndex((t) => t.speaker === "maya") !== last.mayaTurn) return;
  return last.facts;
}
