// The checked exchange of a subtraction that regroups and of an addition that carries (#1144, #1153 and the teaching
// rebuild): code's own plan for each Maya turn that trades ten ones on the board, the child's regrouping steps, the
// optional related question, and the help each turn gave. session.ts drives it; everything here works on a Session value.
import type { OperationPackage } from "@/lib/question-package";
import { exchangeChildWords, exchangeCommands, exchangeObject, exchangePromptWords, exchangeWords, factCandidates, lessonKind, observedColumn, regroupingOffersAction, regroupingWords, relatedFacts, sameExchangeTarget, type ExchangeAction, type ExchangeProposal, type ExchangeTarget, type ExchangeTurn, type RegroupingInstruction, type RegroupingObservation } from "./checked-exchange";
import { additionChoice } from "./checked-addition";
import { plainNumber, saysGuess, wholeTurn, wholeValue } from "./numbers";
import { asksChildExchange, asksExchange, asksHelp, asksRepeat, carryMistake, columnCount, knowsExchange, namesWhole, regroupingReversal, regroupingStart } from "./regrouping-reads";
import { recordExchangeHelp, recordRegroupingDelivery, regroupingObservation, transferAssistance } from "./regrouping-help";
import { scopeReason, type ScopeReading } from "./scope";
import { doneReply, yesReply } from "./teaching-reads";
import { chooseTransfer, relatedChoice, TRANSFER_MIN_MS, TRANSFER_OFFER, transferBoard, transferPackage, type RelatedStep, type TransferOperands } from "./transfer";
import { childSaysFalse } from "./tutor";
import { boardTexts, closeCause, end, hasTranscriptAlternatives, heardAnswers, isObject, isTeaching, limitsOf, tellsAnswer, transferEventKey, tutorTeachingNow, waitForChild, type Effect, type Session, type SessionEvent, type StepResult } from "./session";

export function sessionScopeReason(s: Session, original: OperationPackage, text: string, reading?: ScopeReading) {
  // #1144: during the related question, its own numbers are in scope.
  const pkg = transferNow(s) ?? original;
  const reason = scopeReason(pkg, text, s.exampleIntroduced === true || s.exampleShown > 0, reading);
  const { operation } = pkg;
  return reason === "changed_problem" && s.checkedExchange?.progression && operation.kind === "subtract" &&
    regroupingReversal(text, ...operation.operands) ? null : reason;
}

export function matchesRegroupingInstruction(value: unknown, expected: RegroupingInstruction | undefined): boolean {
  if (!expected) return value === undefined;
  return isObject(value) && value.step === expected.step && value.usePlaceValueTerms === expected.usePlaceValueTerms &&
    value.subtrahend === expected.subtrahend && JSON.stringify(value.transfer) === JSON.stringify(expected.transfer);
}

type RegroupingChoice = { step: RegroupingInstruction["step"]; observation?: RegroupingObservation };

function regroupingChoice(s: Session, previous: ExchangeTurn | undefined, top: number, bottom: number): RegroupingChoice | undefined {
  const kind = lessonKind(s.package)!;
  const text = s.turn!.text.trim();
  const body = wholeTurn(text);
  const step = previous?.instruction?.step;
  const count = (place: "one" | "ten") => columnCount(body, place);
  const stuck = regroupingStart(kind, text) || asksHelp(text);
  const observed = (next: RegroupingChoice["step"], skill: RegroupingObservation["skill"], result: RegroupingObservation["result"] = "correct") =>
    ({ step: next, observation: regroupingObservation(s, skill, result) });
  const exchanged = s.checkedExchange!.turns.some((turn) =>
    !turn.facts.example && (turn.childAction || turn.actions.some((action) => action.kind === "exchange" && action.fate === "shown")));
  const repeat = !!previous?.instruction && asksRepeat(text) && (step === "connect" ? previous.support === "demonstrated" : step !== "correct");
  const heard = (id: string) => heardAnswers(s).some((a) => a.step === id && a.verdict === "right");
  const rightWhole = !childSaysFalse(text) && heard("result");
  if (kind === "add") {
    const mistake = carryMistake(text, top, bottom);
    if (!mistake && repeat) return { step: step! };
    const choice = additionChoice({
      step, previous: !!previous, example: !!previous?.facts.example, exchanged, mistake, stuck, rightWhole,
      demonstrated: !!previous && !step && !previous.prompt && !previous.childAction && previous.support === "demonstrated",
      knowsExchange: !!body && knowsExchange(kind, body), start: regroupingStart(kind, text), saysWhole: namesWhole(text),
      ones: count("one"), tens: count("ten"), heardTens: heard("tens"),
    }, [top, bottom]);
    return choice && (choice.observation ? observed(choice.step, ...choice.observation) : { step: choice.step });
  }
  if (regroupingReversal(text, top, bottom)) return observed(exchanged ? "recheck_ones" : "reversal", "reversal", "incorrect");
  if (repeat) return { step: step! };

  const stepQuestion = step === "check_place" || step === "check_exchange" || step === "ones" || step === "recheck_ones" ||
    step === "tens" || (step === "connect" && !previous?.facts.example);
  if ((!stepQuestion || namesWhole(text)) && rightWhole) return observed("correct", "difference");
  if (step === "check_place") {
    const tens = count("ten");
    if (tens === previous!.facts.before.tens) return observed("check_exchange", "identify_tens");
    if (tens !== null) return observed("place_gap", "identify_tens", "incorrect");
    if (stuck) return { step: "place_gap" };
  }
  if (step === "check_exchange" || !previous) {
    if (body && knowsExchange(kind, body)) return observed("independent", "explain_exchange");
    if (step === "check_exchange" && stuck) return { step: "guide_exchange" };
  }
  if (step === "independent" && stuck) return { step: "guide_exchange" };
  if (previous && !step && !previous.prompt && !previous.childAction && previous.support === "demonstrated" && body) {
    const groups = /^(.+) tens? and (.+) ones?$/.exec(body);
    const equivalent = groups && plainNumber(groups[1]) === previous.facts.after.tens && plainNumber(groups[2]) === previous.facts.after.ones;
    if (equivalent || knowsExchange(kind, body)) {
      return observed(previous.facts.example ? "independent" : "ones", "explain_exchange");
    }
  }
  if ((step === "connect" && !previous!.facts.example) || step === "ones" || step === "recheck_ones") {
    const ones = count("one");
    if (ones === top % 10 + 10 - bottom % 10 || heard("ones")) {
      return observed("tens", "subtract_ones");
    }
    if (ones !== null) return observed("ones", "subtract_ones", "incorrect");
    if (stuck) return { step: "ones" };
  }
  if (step === "tens") {
    const tens = count("ten");
    if (tens === Math.floor(top / 10) - 1 - Math.floor(bottom / 10) || heard("tens")) {
      return observed("combine", "subtract_tens");
    }
    if (tens !== null) return observed("tens", "subtract_tens", "incorrect");
    if (stuck) return { step: "tens" };
  }
  if (!previous && regroupingStart(kind, text)) return { step: "check_place" };
}

export function checkedExchangeProposal(s: Session, afterFailure = false): ExchangeProposal | null {
  const plan = checkedExchangePlan(s, afterFailure);
  if (!plan) return null;
  return { checkedExchange: 1, value: plan.facts.value, ...addendOf(plan), example: plan.facts.example, show: leadsWithBoard(plan), ...(plan.prompt ? { prompt: true } : {}), ...(plan.instruction ? { instruction: plan.instruction } : {}), ...(afterFailure ? { afterFailure: true } : {}) };
}

const addendOf = (plan: ExchangeTurn) => plan.facts.add === undefined ? {} : { add: plan.facts.add };

export function checkedExchangeWaitingForBoard(s: Session): boolean {
  const turn = s.turn;
  const kind = lessonKind(s.package);
  return !!turn && !!kind && !turn.uncertain && tutorTeachingNow(s) &&
    !!s.checkedExchange?.turns.at(-1)?.actions.some(action => !action.fate) &&
    (asksChildExchange(kind, turn.text.trim()) || asksExchange(kind, turn.text.trim()));
}

export function checkedExchangePlan(s: Session, afterFailure: boolean): ExchangeTurn | null {
  const lesson = s.checkedExchange;
  const pkg = s.package;
  const kind = lessonKind(pkg);
  if (lesson?.progression && kind && lesson.transfer && tutorTeachingNow(s) && !s.noBoard &&
    s.turn && !s.stopRequested && s.solved !== null) {
    if (lesson.transfer.state === "started") return relatedPlan(s);
    if (transferOfferPending(s) && !s.scopeDue && !s.turn.uncertain && !hasTranscriptAlternatives(s)) return offerReplyPlan(s);
    return null;
  }
  if (lesson?.version !== 1 || !kind || !pkg || !tutorTeachingNow(s) || s.scopeDue || s.noBoard ||
    s.solved !== null || !s.turn || s.turn.uncertain || hasTranscriptAlternatives(s) || s.stopRequested) return null;
  const text = s.turn.text.trim();
  const [before, bottom] = pkg.operation.operands as [number, number];
  const turns = lesson.turns;
  const previous = turns.at(-1);
  const choice = lesson.progression ? regroupingChoice(s, previous, before, bottom) : undefined;
  // #1144: a solved question gets the optional related question when time allows and one qualifies.
  if (choice?.step === "correct" && transferFor(s)) choice.step = "offer";
  const step = choice?.step;
  if (!step && (s.done.includes("ones") || turns.some((turn) => turn.childAction))) return null;
  const prompt = step
    ? regroupingOffersAction({ step })
    : asksChildExchange(kind, text);
  if (!step && !prompt && !asksExchange(kind, text) && !(afterFailure && asksHelp(text))) return null;
  const withBoard = !step || prompt;
  const held = turns.flatMap((t) => t.actions).filter((action) => action.fate === "shown");
  // An unknown delivery may have reached the board. Wait for its fate before trying it again.
  if (withBoard && (turns.some((t) => t.actions.some((action) => !action.fate)) || held.some((action) => action.kind === "exchange"))) return null;
  const shown = held.find((action) => action.kind === "show");
  const instruction: RegroupingInstruction | undefined = step ? { step, ...((s.grade ?? 0) >= 5 ? { usePlaceValueTerms: true } : {}) } : undefined;
  // A worked example uses a different number if any speech or block quantity would disclose the target.
  const facts = factCandidates(kind, [before, bottom], previous?.facts)
    .find((candidate) => {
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
  if (instruction && !facts.example && (step === "connect" || step === "ones" || step === "recheck_ones" || step === "tens" || step === "recheck_tens")) {
    const explicit = { ...instruction, subtrahend: bottom };
    if (!tellsAnswer(s, pkg, regroupingWords(facts, explicit, false) ?? [], [], false)) instruction.subtrahend = bottom;
  }
  return {
    id,
    facts,
    actions: withBoard ? [...(shown ? [] : [show]), ...(prompt ? [] : [action("exchange", batchId(shown ? 1 : 2), show.batchId)])] : [],
    ...(prompt ? { prompt: { lessonId: lesson.id, turnId: id, objectId: exchangeObject(facts), batchId: show.batchId, boardRevision: s.batches + (shown ? 0 : 1) } } : {}),
    ...(instruction ? { instruction } : {}),
    ...(choice?.observation ? { observation: choice.observation } : {}),
  };
}

/** The screen offers this target once it has drawn its show batch. */
export function childExchangeTarget(s: Session): ExchangeTarget | undefined {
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
  const previous = lesson.turns.at(-1)!;
  const facts = previous.facts;
  const second = (s.package.operation.operands as number[])[1];
  const instruction: RegroupingInstruction | undefined = lesson.progression && lessonKind(s.package)
    ? { step: "connect", ...((s.grade ?? 0) >= 5 ? { usePlaceValueTerms: true } : {}) }
    : undefined;
  if (instruction && !facts.example) {
    const explicit = { ...instruction, subtrahend: second };
    if (!tellsAnswer(s, s.package, regroupingWords(facts, explicit, false) ?? [], [], false)) instruction.subtrahend = second;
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

export function childExchangeProposal(s: Session, target: ExchangeTarget, at: number): ExchangeProposal | null {
  if (s.startedAt === null || at - s.startedAt >= limitsOf(s).closingAtMs) return null;
  const plan = childExchangePlan(s, target);
  return plan ? { checkedExchange: 1, value: plan.facts.value, ...addendOf(plan), example: plan.facts.example, show: false, childAction: plan.childAction, ...(plan.instruction ? { instruction: plan.instruction } : {}) } : null;
}

/** The turn first shows a board: the exchange blocks, or the related question (#1144). */
export const leadsWithBoard = (plan: ExchangeTurn) => plan.actions[0]?.kind === "show" || plan.actions[0]?.kind === "question";

export function deliverExchange(s: Session, plan: ExchangeTurn, effects: Effect[]): StepResult {
  const show = leadsWithBoard(plan);
  const words = regroupingWords(plan.facts, plan.instruction, show) ??
    (plan.prompt ? exchangePromptWords(plan.facts, show) : plan.childAction ? exchangeChildWords(plan.facts) : exchangeWords(plan.facts, show));
  const text = words.join(" ");
  const step = plan.instruction?.step;
  const lesson = s.checkedExchange!;
  if (step === "correct" || step === "offer") {
    s.solved = "child";
    s.lastResult = "right";
  }
  if (step === "offer") lesson.transfer = { operands: transferFor(s)!, state: "offered", done: [] };
  if (step === "decline" && lesson.transfer!.state === "offered") lesson.transfer!.state = "declined";
  if (step === "transfer") Object.assign(lesson.transfer!, { state: "started", startedAt: s.now!, eventKey: transferEventKey(s.callId) });
  if (step === "transfer_correct") lesson.transfer!.state = "finished";
  const observed = plan.observation;
  if (observed?.result === "correct") {
    const column = observedColumn(observed.skill);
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
    const sentence = action.kind === "show" && plan.instruction?.step === "reversal" ? 2 : index;
    effects.push({
      kind: "board", sentence,
      batch: {
        transactionId: action.batchId,
        commands: action.kind === "question" ? transferBoard(lesson.transfer!.operands, lessonKind(s.package)!) : exchangeCommands(action.kind, plan.facts),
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

/** #1144: the related question's package once it started, else null. */
export function transferNow(s: Session): OperationPackage | null {
  const transfer = s.checkedExchange?.transfer;
  return transfer?.state === "started" && s.package ? transferPackage(s.package, transfer.operands) : null;
}

/** #1144: the related question Maya may offer now: time is left before closing and nothing said gives its answer away. */
function transferFor(s: Session): TransferOperands | null {
  const lesson = s.checkedExchange;
  const pkg = s.package;
  const kind = lessonKind(pkg);
  if (!lesson?.progression || lesson.transfers !== 1 || lesson.transfer || !kind || !pkg || s.startedAt === null || s.now === null ||
    s.now - s.startedAt > limitsOf(s).closingAtMs - TRANSFER_MIN_MS) return null;
  const said = s.turns.filter((turn) => turn.speaker === "maya").map((turn) => turn.text);
  return chooseTransfer(kind, pkg.operation.operands as [number, number], lesson.turns.map((turn) => turn.facts.value),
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
    facts: step === "transfer" ? relatedFacts(lessonKind(s.package)!, transfer.operands) : lesson.turns.at(-1)!.facts,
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
  const kind = lessonKind(s.package)!;
  const pkg = transferPackage(s.package!, transfer.operands);
  const view: Session = { ...s, package: pkg, done: [...transfer.done], solved: null, lastResult: null, passed: [] };
  const text = s.turn!.text.trim();
  const body = wholeTurn(text);
  const count = (place: "one" | "ten") => columnCount(body, place);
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
      reversal: kind === "add" ? carryMistake(text, top, bottom) !== null : regroupingReversal(text, top, bottom),
      repeat: asksRepeat(text),
      asksExchange: asksExchange(kind, text) || asksChildExchange(kind, text),
      knowsExchange: !!body && knowsExchange(kind, body),
      stuck: regroupingStart(kind, text) || asksHelp(text),
      rightWhole: right("result") && !childSaysFalse(text),
      saysWhole: namesWhole(text),
      wrongWhole: !s.scopeDue && said !== null && said !== (pkg.answer.value as { value: number }).value,
      // An addition's ones step also takes the ones total (13), which is not the ones to write.
      ones: count("one"), tens: count("ten"), heardOnes: kind === "subtract" && right("ones"), heardTens: right("tens"),
    }, kind, transfer.operands);
  const facts = relatedFacts(kind, transfer.operands);
  let instruction: RegroupingInstruction = { step: choice.step, ...((s.grade ?? 0) >= 5 ? { usePlaceValueTerms: true } : {}), transfer: transfer.operands };
  const tells = (words: string[] | null) => tellsAnswer(view, pkg, words ?? [], [], false);
  if (["connect", "ones", "recheck_ones", "tens", "recheck_tens"].includes(choice.step) && !tells(regroupingWords(facts, { ...instruction, subtrahend: bottom }, false))) {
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
