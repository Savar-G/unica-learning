// The checked exchange of a subtraction that regroups and of a division that shares and exchanges (#1144, #1155 and the
// teaching rebuild), and the switch to the checked multiplication lesson (#1154): code's own plan for each Maya turn that
// trades a ten for ten ones on the board, the child's steps, the optional related question, and the help each turn gave.
// session.ts drives it; everything here works on a Session value.
import type { OperationPackage } from "@/lib/question-package";
import { divisionTransferPackage, divisionWorkTalk, type DivisionInstruction } from "./checked-division";
import { childDivisionPlan, divisionBatchSentence, divisionHelp, divisionLessonPlan, divisionSharedBefore, divisionTransferFor, divisionTurnCommands, divisionTurnWords, divisionWaitingForBoard, matchesDivisionInstruction, type DivisionSessionDeps } from "./checked-division-session";
import { EXCHANGE_OBJECT, exchangeChildWords, exchangeCommands, exchangeFacts, exchangePromptWords, exchangeWords, regroupingOffersAction, regroupingWords, sameExchangeTarget, type ExchangeAction, type ExchangeProposal, type ExchangeTarget, type ExchangeTurn, type LessonInstruction, type RegroupingInstruction, type RegroupingObservation } from "./checked-exchange";
import { multiplyTransferPackage, type MultiplyProposal } from "./checked-multiply";
import { childMultiplyTarget, multiplyAssistance, multiplyProposalOf, multiplyTransferOutcome, multiplyWaitingForBoard, planMultiplyChildAction, planMultiplyTurn } from "./multiply-lesson";
import { multiplyDelivery, multiplyKeepsProblem } from "./multiply-session";
import { multiplyHelpPort, multiplyHost } from "./checked-multiply-turns";
import { plainNumber, saysGuess, wholeTurn, wholeValue } from "./numbers";
import { scopeReason, type ScopeReading } from "./scope";
import { doneReply, yesReply } from "./teaching-reads";
import { chooseTransfer, relatedChoice, TRANSFER_MIN_MS, TRANSFER_OFFER, transferBoard, transferPackage, type RelatedStep, type TransferOperands } from "./transfer";
import { childSaysFalse } from "./tutor";
import { boardTexts, closeCause, end, hasTranscriptAlternatives, heardAnswers, isObject, isTeaching, limitsOf, tellsAnswer, transferEventKey, tutorTeachingNow, waitForChild, type Assistance, type Effect, type Outcome, type Session, type SessionEvent, type StepResult } from "./session";

const EXCHANGE_REQUEST = /^(?:(?:can|could|would) you (?:show|tell) me |(?:please )?show me )?(?:how (?:do (?:i|we) |to )?|why (?:do (?:i|we) |to )?)?(?:regroup(?:ing)?|borrow(?:ing)?|(?:trade|exchange) (?:a|one|1) ten)(?: again)?[.?!]*$/i;
const CHILD_EXCHANGE_REQUEST = /^(?:how do (?:i|we) (?:regroup|borrow|(?:trade|exchange) (?:a|one|1) ten)|(?:can i|i want to) (?:try regrouping|(?:trade|exchange) (?:a|one|1) ten))(?: again)?[.?!]*$/i;
const SUBTRACTION_HELP = /^(?:i need help|can you help me|i (?:don't|do not) know how to start)[.?!]*$/i;
const REGROUPING_START = /^(?:i (?:still )?(?:don'?t|do not) (?:know(?: how to (?:start|regroup|borrow|subtract))?|get it|understand(?: (?:regrouping|borrowing|subtraction))?)|i(?:'m| am) (?:still )?(?:stuck|confused|new to (?:regrouping|borrowing|subtraction))|i(?:'ve| have) never (?:regrouped|done this before)|(?:can you )?(?:teach me|explain) how to (?:regroup|borrow|subtract))[.?!]*$/i;
const KNOWS_EXCHANGE = /^(?:i (?:can|would|will) |i'll |we can )?(?:trade|exchange|swap|break|regroup) (?:a|one|1) ten(?: (?:rod|block))? (?:for|into|to) (?:10|ten) ones$/;
const REPEAT_REGROUPING = /^(?:what did you say|(?:can|could) you repeat (?:that|it)|(?:say|explain) that again)[.?!]*$/i;

export function regroupingReversal(text: string, top: number, bottom: number): boolean {
  const body = wholeTurn(text);
  if (!body || saysGuess(text)) return false;
  const prefix = /^(?:(?:my (?:final )?answer is |i got )?([\w -]+) because )/.exec(body);
  if (prefix && plainNumber(prefix[1]) === null) return false;
  const reason = body.slice(prefix?.[0].length ?? 0);
  const topOnes = top % 10;
  const bottomOnes = bottom % 10;
  const sameDigits = (a: number | null, b: number | null) =>
    (a === topOnes && b === bottomOnes) || (a === bottomOnes && b === topOnes);
  const equation = /^([\w -]+?)\s*(?:minus|take away|-)\s*([\w -]+?)\s*(?:is|equals|makes|=)\s*([\w -]+)$/.exec(reason);
  if (equation) {
    const [, left, right, difference] = equation;
    return sameDigits(plainNumber(left), plainNumber(right)) && plainNumber(difference) === bottomOnes - topOnes;
  }
  const swapped = /^(?:(?:i|we) )?(?:swapped|switched|reversed) (?:the )?([\w -]+?) and (?:the )?([\w -]+)$/.exec(reason);
  if (swapped) return sameDigits(plainNumber(swapped[1]), plainNumber(swapped[2]));
  const from = /^(?:(?:i|we) )?(?:took (?:the )?([\w -]+?) away|subtracted (?:the )?([\w -]+?)) from (?:the )?([\w -]+)$/.exec(reason);
  return !!from && plainNumber(from[1] ?? from[2]) === topOnes && plainNumber(from[3]) === bottomOnes;
}

export function sessionScopeReason(s: Session, original: OperationPackage, text: string, reading?: ScopeReading) {
  // #1144: during the related question, its own numbers are in scope.
  const pkg = transferNow(s) ?? original;
  const reason = scopeReason(pkg, text, s.exampleIntroduced === true || s.exampleShown > 0, reading);
  const { operation } = pkg;
  if (reason === "changed_problem" && s.checkedExchange?.progression && operation.kind === "subtract" &&
    regroupingReversal(text, ...operation.operands)) return null;
  if (reason === "changed_problem" && s.checkedExchange?.kind === "divide" && operation.kind === "divide" &&
    divisionWorkTalk(wholeTurn(text), text, ...operation.operands, plainNumber, saysGuess)) return null;
  return reason === "changed_problem" && multiplyKeepsProblem(s.checkedMultiply, pkg, text) ? null : reason;
}

export function matchesRegroupingInstruction(value: unknown, expected: LessonInstruction | undefined): boolean {
  if (!expected) return value === undefined;
  if (expected.step.startsWith("div_") || "fromShare" in expected || "offerAction" in expected) {
    return matchesDivisionInstruction(value, expected as DivisionInstruction);
  }
  const sub = expected as RegroupingInstruction;
  return isObject(value) && value.step === sub.step && value.usePlaceValueTerms === sub.usePlaceValueTerms &&
    value.subtrahend === sub.subtrahend && JSON.stringify(value.transfer) === JSON.stringify(sub.transfer);
}

function divisionDeps(s: Session): DivisionSessionDeps {
  return {
    tutorTeachingNow: () => tutorTeachingNow(s),
    hasTranscriptAlternatives: () => hasTranscriptAlternatives(s),
    closingAtMs: limitsOf(s).closingAtMs,
    // #1155 review: board values are visible text. Check them with the planned speech in one text check.
    tellsAnswer: (pkg, words, texts) => tellsAnswer(s, pkg, [...words, ...texts], [], false),
    heardAnswers: (pkgOverride, doneOverride) => heardAnswers(pkgOverride ? { ...s, package: pkgOverride, done: doneOverride ?? [], solved: null, lastResult: null, passed: [] } : s),
    wholeTurn,
    wholeValue,
    plainNumber,
    saysGuess,
    childSaysFalse,
    yesReply,
    doneReply,
    transferAssistance: () => transferAssistance(s),
    observation: (skill, result) => regroupingObservation(s, skill, result),
  };
}

type RegroupingChoice = { step: RegroupingInstruction["step"]; observation?: RegroupingObservation };

function regroupingObservation(s: Session, skill: RegroupingObservation["skill"], result: RegroupingObservation["result"]): RegroupingObservation {
  const turns = s.checkedExchange!.turns.filter((turn) => !turn.transfer);
  const demonstrated = turns.some((turn) => turn.support === "demonstrated");
  const hinted = turns.some((turn) => turn.support === "hinted") || s.assistance.includes("hint");
  const assistedElsewhere = s.assistance.some((kind) => kind !== "independent" && kind !== "hint");
  // A demonstration the child may have heard part of is stronger help than a hint: the help is unknown.
  const assistance = demonstrated || assistedElsewhere ? "demonstrated" : unconfirmedRegroupingHelp(s).includes("demonstrated") ? "uncertain" :
    hinted ? "hinted" : unconfirmedRegroupingHelp(s).length ? "uncertain" : "independent";
  return { skill, result, assistance, at: s.now! };
}

function regroupingChoice(s: Session, previous: ExchangeTurn | undefined, top: number, bottom: number): RegroupingChoice | undefined {
  const text = s.turn!.text.trim();
  const body = wholeTurn(text);
  const step = previous?.instruction?.step as RegroupingInstruction["step"] | undefined;
  const count = (place: "one" | "ten") => body === null ? null :
    wholeValue(body.replace(/^(?:there (?:are|is)|i have) /, "").replace(new RegExp(` ${place}s?$`), ""));
  const stuck = REGROUPING_START.test(text) || SUBTRACTION_HELP.test(text);
  const observed = (next: RegroupingChoice["step"], skill: RegroupingObservation["skill"], result: RegroupingObservation["result"] = "correct") =>
    ({ step: next, observation: regroupingObservation(s, skill, result) });
  const reversed = regroupingReversal(text, top, bottom);
  const exchanged = s.checkedExchange!.turns.some((turn) =>
    !turn.facts.example && (turn.childAction || turn.actions.some((action) => action.kind === "exchange" && action.fate === "shown")));
  if (reversed) return observed(exchanged ? "recheck_ones" : "reversal", "reversal", "incorrect");

  if (previous?.instruction && REPEAT_REGROUPING.test(text)) {
    if (step === "connect") {
      if (previous.support === "demonstrated") return { step: "connect" };
    } else if (step && step !== "correct") return { step };
  }

  const stepQuestion = step === "check_place" || step === "check_exchange" || step === "ones" || step === "recheck_ones" ||
    step === "tens" || (step === "connect" && !previous?.facts.example);
  const wholeAnswer = !stepQuestion || /\b(?:my (?:final )?answer|(?:whole|final) (?:answer|difference))\b/i.test(text);
  if (wholeAnswer && !childSaysFalse(text) && heardAnswers(s).some((a) => a.step === "result" && a.verdict === "right")) {
    return observed("correct", "difference");
  }
  if (step === "check_place") {
    const tens = count("ten");
    if (tens === previous!.facts.before.tens) return observed("check_exchange", "identify_tens");
    if (tens !== null) return observed("place_gap", "identify_tens", "incorrect");
    if (stuck) return { step: "place_gap" };
  }
  if (step === "check_exchange" || !previous) {
    if (body && KNOWS_EXCHANGE.test(body)) return observed("independent", "explain_exchange");
    if (step === "check_exchange" && stuck) return { step: "guide_exchange" };
  }
  if (step === "independent" && stuck) return { step: "guide_exchange" };
  if (previous && !step && !previous.prompt && !previous.childAction && previous.support === "demonstrated" && body) {
    const groups = /^(.+) tens? and (.+) ones?$/.exec(body);
    const equivalent = groups && plainNumber(groups[1]) === previous.facts.after.tens && plainNumber(groups[2]) === previous.facts.after.ones;
    if (equivalent || KNOWS_EXCHANGE.test(body)) {
      return observed(previous.facts.example ? "independent" : "ones", "explain_exchange");
    }
  }
  if ((step === "connect" && !previous!.facts.example) || step === "ones" || step === "recheck_ones") {
    const ones = count("one");
    if (ones === top % 10 + 10 - bottom % 10 || heardAnswers(s).some((a) => a.step === "ones" && a.verdict === "right")) {
      return observed("tens", "subtract_ones");
    }
    if (ones !== null) return observed("ones", "subtract_ones", "incorrect");
    if (stuck) return { step: "ones" };
  }
  if (step === "tens") {
    const tens = count("ten");
    if (tens === Math.floor(top / 10) - 1 - Math.floor(bottom / 10) || heardAnswers(s).some((a) => a.step === "tens" && a.verdict === "right")) {
      return observed("combine", "subtract_tens");
    }
    if (tens !== null) return observed("tens", "subtract_tens", "incorrect");
    if (stuck) return { step: "tens" };
  }
  if (!previous && REGROUPING_START.test(text)) return { step: "check_place" };
}

export function checkedExchangeProposal(s: Session, afterFailure = false): ExchangeProposal | MultiplyProposal | null {
  if (s.checkedMultiply) {
    const plan = planMultiplyTurn(multiplyHost(s), afterFailure);
    return plan ? multiplyProposalOf(plan, afterFailure) : null;
  }
  const plan = checkedExchangePlan(s, afterFailure);
  if (!plan) return null;
  const shared = plan.facts.divisor !== undefined && divisionSharedBefore(s.checkedExchange!.turns);
  return {
    checkedExchange: 1,
    value: plan.facts.value,
    ...(plan.facts.divisor !== undefined ? { divisor: plan.facts.divisor } : {}),
    example: plan.facts.example,
    show: leadsWithBoard(plan),
    ...(shared ? { shared: true as const } : {}),
    ...(plan.prompt ? { prompt: true } : {}),
    ...(plan.instruction ? { instruction: plan.instruction } : {}),
    ...(afterFailure ? { afterFailure: true } : {}),
  };
}

export function checkedExchangeWaitingForBoard(s: Session): boolean {
  if (s.checkedMultiply) return multiplyWaitingForBoard(multiplyHost(s));
  const turn = s.turn;
  const text = turn?.text.trim() ?? "";
  return !!turn && !turn.uncertain && tutorTeachingNow(s) &&
    !!s.checkedExchange?.turns.at(-1)?.actions.some(action => !action.fate) &&
    (s.checkedExchange?.kind === "divide"
      ? divisionWaitingForBoard(text)
      : (CHILD_EXCHANGE_REQUEST.test(text) || EXCHANGE_REQUEST.test(text)));
}

export function checkedExchangePlan(s: Session, afterFailure: boolean): ExchangeTurn | null {
  const lesson = s.checkedExchange;
  const pkg = s.package;
  if (lesson?.kind === "divide") return divisionLessonPlan(s, divisionDeps(s), afterFailure);
  if (lesson?.progression && pkg?.operation.kind === "subtract" && lesson.transfer && tutorTeachingNow(s) && !s.noBoard &&
    s.turn && !s.stopRequested && s.solved !== null) {
    if (lesson.transfer.state === "started") return relatedPlan(s);
    if (transferOfferPending(s) && !s.scopeDue && !s.turn.uncertain && !hasTranscriptAlternatives(s)) return offerReplyPlan(s);
    return null;
  }
  if (lesson?.version !== 1 || pkg?.operation.kind !== "subtract" || !tutorTeachingNow(s) || s.scopeDue || s.noBoard ||
    s.solved !== null || !s.turn || s.turn.uncertain || hasTranscriptAlternatives(s) || s.stopRequested) return null;
  const text = s.turn.text.trim();
  const [before, bottom] = pkg.operation.operands;
  const turns = lesson.turns;
  const previous = turns.at(-1);
  const choice = lesson.progression ? regroupingChoice(s, previous, before, bottom) : undefined;
  // #1144: a solved question gets the optional related question when time allows and one qualifies.
  if (choice?.step === "correct" && transferFor(s)) choice.step = "offer";
  const step = choice?.step;
  if (!step && (s.done.includes("ones") || turns.some((turn) => turn.childAction))) return null;
  const prompt = step
    ? regroupingOffersAction({ step })
    : CHILD_EXCHANGE_REQUEST.test(text);
  if (!step && !prompt && !EXCHANGE_REQUEST.test(text) && !(afterFailure && SUBTRACTION_HELP.test(text))) return null;
  const withBoard = !step || prompt;
  const held = turns.flatMap((t) => t.actions).filter((action) => action.fate === "shown");
  // An unknown delivery may have reached the board. Wait for its fate before trying it again.
  if (withBoard && (turns.some((t) => t.actions.some((action) => !action.fate)) || held.some((action) => action.kind === "exchange"))) return null;
  const shown = held.find((action) => action.kind === "show");
  const instruction: RegroupingInstruction | undefined = step ? { step, ...((s.grade ?? 0) >= 5 ? { usePlaceValueTerms: true } : {}) } : undefined;
  // A worked example uses a different number if any speech or block quantity would disclose the target.
  const facts = (previous ? [previous.facts.value] : [before, 52, 63, 74, 85])
    .map((value) => exchangeFacts(value, value !== before))
    .find((candidate) => {
      if (!candidate) return false;
      const board = (withBoard || step === "check_place") ? [...exchangeCommands("show", candidate), ...exchangeCommands("exchange", candidate)] : [];
      const words = [
        ...(regroupingWords(candidate, instruction, true) ?? []),
        ...(withBoard || step === "check_place" ? [...exchangePromptWords(candidate, true), ...exchangeWords(candidate, true)] : []),
      ];
      return !tellsAnswer(s, pkg, [...words, ...board.flatMap((command) => boardTexts(command))], [], false);
    });
  if (!facts) return null;
  const batchId = (offset: number) => `${s.callId}-b${s.batches + offset}`;
  const action = (kind: ExchangeAction["kind"], id: string, after?: string): ExchangeAction => ({
    kind, id: `${lesson.id}:${kind}`, batchId: id, delivery: "generated", ...(after ? { after } : {}),
  });
  const show = shown ?? action("show", batchId(1));
  const id = `${lesson.id}:${turns.length + 1}`;
  if (instruction && !facts.example && (step === "connect" || step === "ones" || step === "recheck_ones" || step === "tens")) {
    const explicit = { ...instruction, subtrahend: bottom };
    if (!tellsAnswer(s, pkg, regroupingWords(facts, explicit, false) ?? [], [], false)) instruction.subtrahend = bottom;
  }
  return {
    id,
    facts,
    actions: withBoard ? [...(shown ? [] : [show]), ...(prompt ? [] : [action("exchange", batchId(shown ? 1 : 2), show.batchId)])] : [],
    ...(prompt ? { prompt: { lessonId: lesson.id, turnId: id, objectId: EXCHANGE_OBJECT, batchId: show.batchId, boardRevision: s.batches + (shown ? 0 : 1) } } : {}),
    ...(instruction ? { instruction } : {}),
    ...(choice?.observation ? { observation: choice.observation } : {}),
  };
}

/** The screen offers this target once it has drawn its show batch. */
export function childExchangeTarget(s: Session): ExchangeTarget | undefined {
  if (s.checkedMultiply) return childMultiplyTarget(multiplyHost(s));
  const prompt = s.checkedExchange?.turns.at(-1)?.prompt;
  if (!prompt || prompt.boardRevision !== s.batches || s.outcome || s.safety.flagged || s.sensitiveHold || s.stopRequested ||
    s.solved !== null || s.done.includes("ones") || s.noBoard || !isTeaching(s.state) || s.expect !== "child" || s.turn) return;
  const show = s.checkedExchange!.turns.flatMap((turn) => turn.actions).find((action) => action.batchId === prompt.batchId);
  if (show?.delivery === "sent" && show.fate !== "cancelled" && show.fate !== "skipped") return prompt;
}

export function childExchangePlan(s: Session, target: ExchangeTarget): ExchangeTurn | null {
  const offered = childExchangeTarget(s);
  if (!s.package || !offered || !sameExchangeTarget(offered, target) ||
    !s.checkedExchange!.turns.some((turn) => turn.actions.some((action) => action.batchId === target.batchId && action.fate === "shown"))) return null;
  const lesson = s.checkedExchange!;
  if (lesson.kind === "divide") return childDivisionPlan(s, divisionDeps(s), target, offered);
  const previous = lesson.turns.at(-1)!;
  const facts = previous.facts;
  const operation = s.package.operation;
  const instruction: RegroupingInstruction | undefined = lesson.progression && operation.kind === "subtract"
    ? { step: "connect", ...((s.grade ?? 0) >= 5 ? { usePlaceValueTerms: true } : {}) }
    : undefined;
  if (instruction && !facts.example && operation.kind === "subtract") {
    const explicit = { ...instruction, subtrahend: operation.operands[1] };
    if (!tellsAnswer(s, s.package, regroupingWords(facts, explicit, false) ?? [], [], false)) instruction.subtrahend = operation.operands[1];
  }
  const words = regroupingWords(facts, instruction, false) ?? exchangeChildWords(facts);
  if (tellsAnswer(s, s.package, [...words, ...exchangeCommands("exchange", facts).flatMap((command) => boardTexts(command))], [], false)) return null;
  return {
    id: `${lesson.id}:${lesson.turns.length + 1}`,
    facts,
    actions: [{ kind: "exchange", id: `${lesson.id}:exchange`, batchId: `${s.callId}-b${s.batches + 1}`, after: target.batchId, delivery: "generated" }],
    childAction: offered,
    ...(instruction ? { instruction, observation: regroupingObservation(s, "perform_exchange", "correct") } : {}),
  };
}

export function childExchangeProposal(s: Session, target: ExchangeTarget, at: number): ExchangeProposal | MultiplyProposal | null {
  if (s.startedAt === null || at - s.startedAt >= limitsOf(s).closingAtMs) return null;
  if (s.checkedMultiply) {
    const plan = planMultiplyChildAction(multiplyHost(s), target);
    return plan ? multiplyProposalOf(plan) : null;
  }
  const plan = childExchangePlan(s, target);
  if (!plan) return null;
  const shared = plan.facts.divisor !== undefined && divisionSharedBefore(s.checkedExchange!.turns);
  return {
    checkedExchange: 1,
    value: plan.facts.value,
    ...(plan.facts.divisor !== undefined ? { divisor: plan.facts.divisor } : {}),
    example: plan.facts.example,
    show: false,
    ...(shared ? { shared: true as const } : {}),
    ...(plan.prompt ? { prompt: true } : {}),
    childAction: plan.childAction,
    ...(plan.instruction ? { instruction: plan.instruction } : {}),
  };
}

/** The turn first shows a board: the exchange blocks, or the related question (#1144). */
export const leadsWithBoard = (plan: ExchangeTurn) => plan.actions[0]?.kind === "show" || plan.actions[0]?.kind === "question";

export function deliverExchange(s: Session, plan: ExchangeTurn, effects: Effect[]): StepResult {
  const show = leadsWithBoard(plan);
  const lesson = s.checkedExchange!;
  const isDiv = lesson.kind === "divide";
  const words = isDiv
    ? divisionTurnWords(plan, show, divisionSharedBefore(lesson.turns))
    : (regroupingWords(plan.facts, plan.instruction, show) ??
      (plan.prompt ? exchangePromptWords(plan.facts, show) : plan.childAction ? exchangeChildWords(plan.facts) : exchangeWords(plan.facts, show)));
  const text = words.join(" ");
  const step = plan.instruction?.step;
  if (step === "correct" || step === "div_correct" || step === "offer") {
    s.solved = "child";
    s.lastResult = "right";
  }
  if (step === "offer") lesson.transfer = { operands: (isDiv ? divisionTransferFor(s, divisionDeps(s)) : transferFor(s))!, state: "offered", done: [] };
  if (step === "decline" && lesson.transfer!.state === "offered") lesson.transfer!.state = "declined";
  if (step === "transfer") Object.assign(lesson.transfer!, { state: "started", startedAt: s.now!, eventKey: transferEventKey(s.callId) });
  if (step === "transfer_correct") lesson.transfer!.state = "finished";
  const observed = plan.observation;
  if (observed?.result === "correct") {
    const column = observed.skill === "subtract_ones" || observed.skill === "share_ones" ? "ones"
      : observed.skill === "subtract_tens" || observed.skill === "share_tens" || observed.skill === "perform_share" ? "tens" : null;
    const done = plan.transfer ? lesson.transfer!.done : s.done;
    if (column && !done.includes(column)) done.push(column);
  }
  if (plan.childAction) {
    recordExchangeHelp(s, "guided");
    effects.push({ kind: "cancel_output" });
  }
  s.checkedExchange!.turns.push(plan);
  s.batches += plan.actions.length;
  const closes = step === "decline" || step === "transfer_correct";
  effects.push({ kind: "say", act: closes ? "close" : "guide", text, exchangeTurnId: plan.id });
  if (closes) {
    s.turns.push({ at: s.now!, speaker: "maya", text, state: "CLOSE", act: "close" });
    delete s.tutor!.offer;
    delete s.mathClaim;
    end(s, closeCause(s), effects, false);
    return { session: s, effects, refusal: null };
  }
  for (const [index, action] of plan.actions.entries()) {
    const sentence = isDiv
      ? divisionBatchSentence(action.kind, index, plan)
      : (action.kind === "show" && plan.instruction?.step === "reversal" ? 2 : index);
    effects.push({
      kind: "board", sentence,
      batch: {
        transactionId: action.batchId,
        commands: isDiv
          ? divisionTurnCommands(action.kind, plan, lesson.transfer?.operands)
          : (action.kind === "question" ? transferBoard(lesson.transfer!.operands) : exchangeCommands(action.kind as "show" | "exchange", plan.facts)),
        ...(action.after ? { after: [action.after] } : {}),
      },
    });
  }
  s.turns.push({ at: s.now!, speaker: "maya", text, state: s.state, act: "guide" });
  s.turn = null;
  delete s.tutor!.offer;
  delete s.mathClaim;
  waitForChild(s);
  return { session: s, effects, refusal: null };
}

export function exchangeDelivery(session: Session, event: Extract<SessionEvent, { type: "exchange_sent" | "exchange_playback" | "exchange_presented" }>): StepResult {
  const s = structuredClone(session);
  if (s.checkedMultiply) {
    multiplyDelivery(s.checkedMultiply, event, s.channel === "chat", multiplyHelpPort(s));
    return { session: s, effects: [], refusal: null };
  }
  if (event.type === "exchange_presented") {
    const action = s.checkedExchange?.turns.flatMap((turn) => turn.actions).find((action) => action.batchId === event.batchId);
    if (action?.fate === "shown") action.presented = true;
  } else {
    const turn = s.checkedExchange?.turns.find((turn) => turn.id === event.turnId);
    if (event.type === "exchange_sent" && turn) {
      turn.sent = true;
      for (const action of turn.actions) action.delivery = "sent";
      if (s.checkedExchange?.progression && s.channel === "chat") recordRegroupingDelivery(s, turn);
    }
    if (event.type === "exchange_playback" && turn && !turn.playback && turn.actions.every((action) => action.delivery === "sent")) {
      turn.playback = event.playback;
      if (event.playback === "finished") recordRegroupingDelivery(s, turn);
    }
  }
  return { session: s, effects: [], refusal: null };
}

export function recordExchangeHelp(s: Session, kind: "hint" | "guided") {
  if (!s.assistance.includes(kind)) s.assistance.push(kind);
  s.stuckStep ??= s.checkedExchange?.kind === "divide" ? "tens" : "ones";
}

export function recordRegroupingSupport(s: Session, turn: ExchangeTurn, support: "hinted" | "demonstrated") {
  // #1144: help on the related question stays on its own turns; the original question's help is unchanged.
  if (turn.transfer) {
    if (turn.support !== "demonstrated") turn.support = support;
    return;
  }
  if (!s.checkedExchange?.progression) {
    recordExchangeHelp(s, "guided");
    return;
  }
  if (turn.support === "demonstrated" || turn.support === support) return;
  turn.support = support;
  if (support === "hinted") s.hints += 1;
  recordExchangeHelp(s, support === "hinted" ? "hint" : "guided");
}

function regroupingHelp(turn: ExchangeTurn): ExchangeTurn["support"] {
  if (turn.facts.divisor !== undefined) return divisionHelp(turn);
  const step = turn.instruction?.step;
  if (turn.transfer && (step === "check_exchange" || step === "combine")) return "hinted";
  if (step === "connect" || (!step && !turn.prompt)) return "demonstrated";
  if (turn.prompt || step === "ones" || step === "recheck_ones" || step === "tens") return "hinted";
}

/** The original question's help that was sent but that the child may not have heard (voice playback not finished). */
function unconfirmedRegroupingHelp(s: Session): NonNullable<ExchangeTurn["support"]>[] {
  const lesson = s.checkedExchange;
  if (lesson?.progression !== 1) return [];
  return lesson.turns.filter((turn) => !turn.transfer).map(unconfirmedHelp).filter((help) => help !== undefined);
}

/**
 * Help a sent reply may have given beyond what is confirmed, while its voice playback has not finished. A shown board
 * batch confirms only its own part: the starting blocks confirm a hint, not the trade drawing the child cut off.
 */
function unconfirmedHelp(turn: ExchangeTurn): ExchangeTurn["support"] {
  if (!turn.sent || turn.playback === "finished") return undefined;
  const help = regroupingHelp(turn);
  return help && (!turn.support || (turn.support === "hinted" && help === "demonstrated")) ? help : undefined;
}

/**
 * The outcome cannot name the original question's help: help the child may not have heard is the only help, or it is a
 * demonstration after no more than a hint.
 */
export function helpUnconfirmed(s: Session, assistance: Assistance): boolean {
  if (s.checkedMultiply) return multiplyAssistance(s.checkedMultiply, s.assistance) === "uncertain";
  const unconfirmed = unconfirmedRegroupingHelp(s);
  return assistance === "independent" ? unconfirmed.length > 0 : assistance === "hint" && unconfirmed.includes("demonstrated");
}

/** #1144/#1154: the related question's package once it started, else null. */
export function transferNow(s: Session): OperationPackage | null {
  const mTransfer = s.checkedMultiply?.transfer;
  if (mTransfer?.state === "started" && s.package) return multiplyTransferPackage(s.package, mTransfer.operands);
  const transfer = s.checkedExchange?.transfer;
  if (transfer?.state !== "started" || !s.package) return null;
  return s.package.operation.kind === "divide"
    ? divisionTransferPackage(s.package, transfer.operands)
    : transferPackage(s.package, transfer.operands);
}

/** #1144: the related question Maya may offer now: time is left before closing and nothing said gives its answer away. */
function transferFor(s: Session): TransferOperands | null {
  const lesson = s.checkedExchange;
  const pkg = s.package;
  if (!lesson?.progression || lesson.transfers !== 1 || lesson.transfer || pkg?.operation.kind !== "subtract" || s.startedAt === null || s.now === null ||
    s.now - s.startedAt > limitsOf(s).closingAtMs - TRANSFER_MIN_MS) return null;
  const said = s.turns.filter((turn) => turn.speaker === "maya").map((turn) => turn.text);
  return chooseTransfer(pkg.operation.operands, lesson.turns.map((turn) => turn.facts.value),
    (operands) => tellsAnswer(s, transferPackage(pkg, operands), said, [], false));
}

function transferOfferPending(s: Session): boolean {
  // A patient line ("Take your time.") or a silence check-in keeps the offer open: neither asks anything new.
  const last = s.turns.findLast((turn) => turn.speaker === "maya" && turn.act !== "wait" && turn.act !== "check_in");
  return s.checkedExchange?.transfer?.state === "offered" && s.lastResult === "right" && !!last?.text.endsWith(TRANSFER_OFFER);
}

/** A yes starts the related question; a no closes the call as before. Any other reply keeps the existing path. */
function offerReplyPlan(s: Session): ExchangeTurn | null {
  const lesson = s.checkedExchange!;
  const transfer = lesson.transfer!;
  const text = s.turn!.text;
  const step = yesReply(text) ? "transfer" : doneReply(text) ? "decline" : null;
  if (!step) return null;
  return {
    id: `${lesson.id}:${lesson.turns.length + 1}`,
    facts: step === "transfer" ? exchangeFacts(transfer.operands[0], false)! : lesson.turns.at(-1)!.facts,
    actions: step === "transfer" ? [transferQuestionAction(s)] : [],
    instruction: { step, ...(step === "transfer" ? { transfer: transfer.operands } : {}) },
    ...(step === "transfer" ? { transfer: true as const } : {}),
  };
}

/** Every turn of a started related question is code's own: the model brief knows only the original question. */
function relatedPlan(s: Session): ExchangeTurn {
  const lesson = s.checkedExchange!;
  const transfer = lesson.transfer!;
  const [top, bottom] = transfer.operands;
  const pkg = transferPackage(s.package!, transfer.operands);
  const view: Session = { ...s, package: pkg, done: [...transfer.done], solved: null, lastResult: null, passed: [] };
  const text = s.turn!.text.trim();
  const body = wholeTurn(text);
  const count = (place: "one" | "ten") => body === null ? null :
    wholeValue(body.replace(/^(?:there (?:are|is)|i have) /, "").replace(new RegExp(` ${place}s?$`), ""));
  const unclear = s.turn!.uncertain || hasTranscriptAlternatives(s);
  const heard = unclear || s.scopeDue ? [] : heardAnswers(view);
  const right = (step: string) => heard.some((a) => a.step === step && a.verdict === "right");
  const said = body === null || saysGuess(text) ? null : wholeValue(body.replace(/^(?:my (?:final )?answer is|i got|it'?s|it is) /, ""));
  const previous = lesson.turns.filter((turn) => turn.transfer).at(-1)?.instruction?.step ?? "transfer";
  // "I'm done" ends the call as after the offer; the related question stays unfinished. A bare "no" may answer a hint.
  const done = !unclear && doneReply(text) && !/^(?:no|nope|nah)[.!]*$/i.test(text);
  const choice: { step: RelatedStep | "decline"; observation?: [RegroupingObservation["skill"], RegroupingObservation["result"]] } = done ? { step: "decline" } : unclear
    ? { step: previous === "transfer" ? "transfer_retry" as const : previous as RelatedStep }
    : relatedChoice({
      previous,
      reversal: regroupingReversal(text, top, bottom),
      repeat: REPEAT_REGROUPING.test(text),
      asksExchange: EXCHANGE_REQUEST.test(text) || CHILD_EXCHANGE_REQUEST.test(text),
      knowsExchange: !!body && KNOWS_EXCHANGE.test(body),
      stuck: REGROUPING_START.test(text) || SUBTRACTION_HELP.test(text),
      rightWhole: right("result") && !childSaysFalse(text),
      saysWhole: /\b(?:my (?:final )?answer|(?:whole|final) (?:answer|difference))\b/i.test(text),
      wrongWhole: !s.scopeDue && said !== null && said !== top - bottom,
      ones: count("one"), tens: count("ten"), heardOnes: right("ones"), heardTens: right("tens"),
    }, transfer.operands);
  const facts = exchangeFacts(top, false)!;
  let instruction: RegroupingInstruction = { step: choice.step, ...((s.grade ?? 0) >= 5 ? { usePlaceValueTerms: true } : {}), transfer: transfer.operands };
  const tells = (words: string[] | null) => tellsAnswer(view, pkg, words ?? [], [], false);
  if (["connect", "ones", "recheck_ones", "tens"].includes(choice.step) && !tells(regroupingWords(facts, { ...instruction, subtrahend: bottom }, false))) {
    instruction.subtrahend = bottom;
  }
  if (tells(regroupingWords(facts, instruction, false))) instruction = { step: "transfer_retry", transfer: transfer.operands };
  // A related question the board skipped or cancelled (a reconnect, a closed tab) goes out again with this turn.
  const question = lesson.turns.flatMap((turn) => turn.actions).findLast((action) => action.kind === "question");
  // Only a turn that keeps the related question open draws it again: a close sends no board.
  const closes = instruction.step === "decline" || instruction.step === "transfer_correct";
  const missed = !closes && (question?.fate === "cancelled" || question?.fate === "skipped");
  return {
    id: `${lesson.id}:${lesson.turns.length + 1}`,
    facts,
    actions: missed ? [transferQuestionAction(s)] : [],
    instruction,
    transfer: true,
    ...(choice.observation && instruction.step === choice.step
      ? { observation: { skill: choice.observation[0], result: choice.observation[1], assistance: transferAssistance(s), at: s.now! } }
      : {}),
  };
}

/** The related question's board batch, tracked through delivery like the exchange. */
function transferQuestionAction(s: Session): ExchangeAction {
  return { kind: "question", id: `${s.checkedExchange!.id}:question`, batchId: `${s.callId}-b${s.batches + 1}`, delivery: "generated" };
}

/** The help the related question had so far, from its own turns only. */
function transferAssistance(s: Session): RegroupingObservation["assistance"] {
  const turns = s.checkedExchange?.turns.filter((turn) => turn.transfer) ?? [];
  if (turns.some((turn) => turn.support === "demonstrated")) return "demonstrated";
  const unconfirmed = turns.map(unconfirmedHelp);
  // A demonstration the child may have heard part of is stronger help than a finished hint: the help is unknown.
  if (unconfirmed.includes("demonstrated")) return "uncertain";
  if (turns.some((turn) => turn.support === "hinted")) return "hinted";
  return unconfirmed.some(Boolean) ? "uncertain" : "independent";
}

export function transferOutcome(s: Session): Pick<Outcome, "transfer"> {
  if (s.checkedMultiply?.transfer) return multiplyTransferOutcome(s.checkedMultiply);
  const transfer = s.checkedExchange?.transfer;
  if (transfer?.state !== "started" && transfer?.state !== "finished") return {};
  const solved = s.checkedExchange!.turns.find((turn) => turn.transfer &&
    (turn.observation?.skill === "difference" || turn.observation?.skill === "quotient") && turn.observation.result === "correct");
  return { transfer: { result: solved ? "right" : "unfinished", assistance: solved?.observation?.assistance ?? transferAssistance(s) } };
}

function recordRegroupingDelivery(s: Session, turn: ExchangeTurn) {
  const support = regroupingHelp(turn);
  if (support) recordRegroupingSupport(s, turn, support);
}
