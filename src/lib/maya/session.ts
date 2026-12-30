import { observe, type Teaching as TeachingMemory } from "@/lib/maya-observation";
import { MAX_COMMANDS, PLACE_NAMES, type Batch, type Command, type Place, type Target } from "@/lib/board";
import { FRACTION_STRIP_LIMITS } from "@/lib/board/model-fraction-strip";
import { asksIdentity, mayAskIdentity } from "./identity";
import { MAX_HINTS, MAX_TIME_MS, type NewLearningEvent } from "@/lib/learning-events";
import {
  checkQuestionPackage,
  equivalent,
  hasOperation,
  isRightAnswer,
  operationText,
  sameValue,
  stepText,
  valueText,
  type AnswerValue,
  type Operation,
  type OperationKind,
  type OperationPackage,
  type PackageCheck,
  type WorkedStep,
} from "@/lib/question-package";
import { teachingLimits } from "@/lib/maya-teaching/limits";
import { partsClaim } from "@/lib/maya-teaching/topic-claim";
import { checkMissingNumber, frameState, isMissingNumber, type FrameState } from "./missing-number";
import { shownNumbers, trialHeard } from "./trial-factor";
import { talkMath } from "./claims";
import { closeExpressionContainsAnswer } from "./backup-close";
import { mathClaimIn, outsideConfirmation, scopeReason, scopeValue, type ScopeReading, type ScopeReason, type ScopeRefusal } from "./scope";
import { speechWords, saidAsApproved } from "./speech";
import { compensations, findOffer, helloLine, normalSlots, openingLine, packageLines, stepEquation, workbookOpening, WORKBOOK_OPENING, fixedOffers, areaOffers, spokenOffer, heldOffers, heldSentences, LINE_IDS, type LineOffer } from "./lines";
import { spokenQuestion } from "./spoken-question";
import { freeTalkProblem, hardFeeling, CALM_PHRASES, replyFor, workProblem, FALLBACK_GROUP, FEELING_SMALLTALK, NEUTRAL_SMALLTALK, PHRASE_ACTS, PHRASE_GROUPS, PHRASES, type PhraseGroup } from "./phrases";
import { SAFETY_GUIDANCE } from "./safety-guidance";
import { chooseWording, heardInCall, nameNow, newVariety, withName, type Variety, type WordingHistory } from "./variety";
import { neutralTalk } from "./neutral-talk";
import { kindOf, writtenFractions, claimWordsOnly, committedText, correctedText, confirmWordsOnly, echoedClaim, echoesShown, falseEquationResults, nextStepQuestion, numberSentences, onlyNextStepQuestions, plainNumber, stepTurnBody, withoutNextStepQuestions, wholeSum, wholeTurn, wholeValue, wholeYes, retainedText, readAnswer, countsMultiples, showsDoubt, readNumbers, additionSetup, saysDone, saysGuess, saysStuck, saysYes, saysWritten, takenBack, unreadableAnswer, valuesIn, withoutExplanations, type AnswerRead, type ReadOptions } from "./numbers";
import { isEqualForm, readOptionsFor, rightForQuestion, simplestWords, teachSteps, untaughtSteps, isFractionQuestion } from "./fractions";
import { otherRemainder, partOfRemainder } from "./remainder-answer";
import { isMixedOperation, mixedView, partialResults, reversedPart } from "./mixed";
import { patternOf, patternRows } from "./pattern";
import { frameOwed, topicQuestion } from "./topic-frame";
import { multipleAnswers } from "./multiples";
import { clockAnswers, clockValues } from "./clock-lines";
import { isPlaceValue, placeAutoDraw, placeBoardOffers, WHY_KEYS } from "./place-value-lines";
import { asksPlace, digitTemplate, placeStepHeard } from "./place-value-turns";
import { biggerTemplate, partsStepHeard, partsStepTotal, worthTemplate } from "./place-value-parts-turns";
import { partsChartFits } from "./place-value-parts-lines";
import { isPartsOperation } from "@/lib/question-package-place-parts";
import { comparisonOf, comparisonRelation, comparisonFinal, comparisonCount, comparisonSame } from "./comparison";
import { comparisonAnswer, comparisonWords } from "../question-package-comparison";
import { asksOtherLanguage, ENGLISH_ONLY_LINES } from "./english-only";
import { claimActs, claimAnswers, claimCommitted, claimConfirm, claimQuestionAsked, claimRead, claimResultDone, claimReveals, claimSaid, claimStepConfirmable, claimStepHeard, claimSessionPackage, claimUnclear, sessionClaim, type ClaimTurn } from "./claim";
import { closeParts, compareEquationSaid, currentPart, evaluateSteps, evaluateTeaching, partBoards, partCovered, partEquationSaid, partIdOf, stepsBeforeLastPart, withEvaluateExample } from "./evaluate";
import { isSpot, spotAnswers, spotReveals, spotSessionPackage, spotStepHeard } from "./spot-error";
import { ACTS, PART_LIMITS, PROPOSAL_VERSION, TUTOR_GATES, isModelOutput, readModelOutput, withoutDefaults, withoutNulls, type Act, type ChildAnswer, type HintLevel, type ModelOutput, type Proposal, type Reading, type Severity } from "./proposal";
import { type ChildDid, checkSay, checkSentence, columnSentenceTruth, equationHolds, heardColumnOf, namesValue, revealsOpenStep, endsWithAsk, INSTRUCTION, MATH_WORD, PRAISE_WORDS, trimSay, equationKeysOf, equationsOf, sentencesOf, fractionValue, numberValue, timeValue, valuesOf, sameSayValue, unreadNumberRuns, type SayReason, type SayRules, type SayValue } from "./say-check";
import type { TalkReviewResult } from "./talk-review";
import { exactSafe, mathOnly, pointsOnly, statesMath, wordsOf } from "./math-vocab";
import { answersOwnQuestion, askedStep, doneReply, firstTimeTurn, yesReply, type AskedRead } from "./teaching-reads";
import { deriveDrawings, type BoardRead, type TiedDrawing } from "./board-ties";
import { agreementClause, askedStep as askedOperationStep, bindingReview, checkTutorSay, continuedSay, stepsStated, childAnswerCandidate, childFacts, childSaysFalse, columnSums, isTutorQuestion, judgment, tutorTexts, tutorKind, stepFacts, tutorStreamContext, type TutorStreamContext, tutorDrawings, tutorFallbackText, FINAL_ASK, TUTOR_FIRST_TIME_WORD_LIMIT, TUTOR_REVIEW_IGNORED, type TutorCheckContext } from "./tutor";
import { placeDigitsSaid } from "./tutor-math";
import { timesSaid } from "./times-said";
import { MATH_REVIEW_PROMPT_VERSION, mathReviewsOf, type MathReview, type MathReviewInput } from "./math-review";
import { reviewStart, reviewSteps } from "./math-review-steps";
import { hideName as redactChildName } from "../child-name-redaction";

export const TIME_LIMITS = { closingAtMs: 9 * 60_000, endAtMs: 10 * 60_000 } as const;
export const CLOSING_LEAD_MS = TIME_LIMITS.endAtMs - TIME_LIMITS.closingAtMs;

export function limitsOf(s: Pick<Session, "limits">): { closingAtMs: number; endAtMs: number } {
  return s.limits ?? TIME_LIMITS;
}

export const PAUSES = { firstWordsMs: 2_000, thinkCheckMs: 15_000, writeCheckMs: 30_000, noResponseMs: 30_000 } as const;

export const TEACHABLE_KINDS: readonly OperationKind[] = [
  "add", "subtract", "multiply", "divide", "decimal-add", "decimal-subtract", "decimal-multiply", "fraction-add", "fraction-subtract",
  "place-value",
  "evaluate",
  "time-add", "comparison", "common-multiple",
];

export const MAIN_STATES = ["READY", "OPEN", "ASSESS", "MODEL_EXAMPLE", "TRY_TARGET", "GUIDE_TARGET", "CHECK", "WRITE_CLOSE", "CLOSE", "CONTENT_HOLD"] as const;
export const INTERRUPTS = ["SAFETY", "CONFIRM_HEARD", "WAIT_WRITE", "REDIRECT", "REPAIR_MAYA", "TIME_CLOSE"] as const;
export type MainState = (typeof MAIN_STATES)[number];
export type Interrupt = (typeof INTERRUPTS)[number];
export type SessionState = MainState | Interrupt;
const TEACHING = ["OPEN", "ASSESS", "MODEL_EXAMPLE", "TRY_TARGET", "GUIDE_TARGET", "CHECK", "WRITE_CLOSE"] as const;
type Teaching = (typeof TEACHING)[number];
const isTeaching = (s: SessionState): s is Teaching => (TEACHING as readonly SessionState[]).includes(s);

const BOARD_ACTS: readonly Act[] = ["clarify", "example_step", "try_target", "guide", "accept_answer", "ask_write", "repair"];
const SCORING_ACTS: readonly Act[] = ["clarify", "example_step", "try_target", "guide", "accept_answer", "ask_write", "close"];

export type LiveEnd = "child_stopped" | "no_response" | "maya_closed";
export type Reason = "solved" | "child_stopped" | "time_limit" | "no_response" | "technical_issue" | "content_issue" | "safety" | "maya_closed";
export const ASSISTANCE = ["independent", "hint", "worked_example", "guided", "answer_given"] as const;
export type Assistance = (typeof ASSISTANCE)[number];
export type PaperStatus = "child_confirmed" | "declined" | "unknown";
export type Understanding = "evidence_observed" | "uncertain";
export type Problem = "target" | "example";

export type SessionEvent =
  | { type: "start"; at: number; quiet?: true }
  | { type: "child_turn"; at: number; text: string; final?: boolean; uncertain?: boolean; alternatives?: string[] }
  | { type: "proposal"; at: number; proposal: unknown; talkReviews?: TalkReview[]; mathReviews?: MathReview[]; mathChecked?: boolean; fallback?: boolean; sent?: string[]; drawMode?: "derive"; continuation?: boolean; streamed?: { drawings: TiedDrawing[] } }
  | { type: "streamed_board"; at: number; batch: { transactionId: string; commands: readonly unknown[]; after?: readonly string[] }; keys: string[] }
  | { type: "tick"; at: number }
  | { type: "help"; at: number; assistance: Assistance }
  | { type: "writing"; at: number; status: "started" | "done" }
  | { type: "safety"; at: number; severity: Severity }
  | { type: "maya_said"; at: number; text: string; approvedTurn?: number }
  | { type: "live_heard"; at: number }
  | { type: "live_reply"; at: number; text: string }
  | { type: "live_end"; at: number; cause: LiveEnd }
  | { type: "content_problem"; at: number; detail: string }
  | { type: "technical"; at: number; detail: string }
  | { type: "hang_up"; at: number }
  | { type: "board_fate"; at: number; batch: string; fate: BoardFate };

export type BoardFate = "shown" | "skipped" | "cancelled";
export const BOARD_FATES: readonly BoardFate[] = ["shown", "skipped", "cancelled"];

export interface Outcome {
  reason: Reason;
  assistance: Assistance;
  paperStatus: PaperStatus;
  understanding: Understanding;
  highestHint: HintLevel | null;
  safetyFlag: boolean;
  safetySeverity: Severity | null;
  mishearing: { confirmations: number; corrections: number };
  seconds: number;
}

export interface TalkReview {
  text: string;
  result: TalkReviewResult;
}

export interface TalkCheck {
  proposed: string;
  code: string | null;
  review: TalkReviewResult["verdict"] | "not_run";
  rules?: string[];
  reason?: string;
  shown: string;
}

export type Effect =
  | { kind: "say"; act: Act; text: string; talkReplaced?: number; talk?: TalkCheck[]; math?: { sentence: string; verdict: "not_run" | "true" }[]; planned?: string; dropped?: { text: string; reason: string }[]; boardReads?: BoardRead[] }
  | { kind: "board"; batch: Batch; sentence?: number }
  | { kind: "cancel_output" }
  | { kind: "safety_flag"; severity: Severity; at: number }
  | { kind: "end"; at: number; outcome: Outcome; safetyMessage: string | null };

export type RefusalCode =
  | "scope_first"
  | "turn_too_long"
  | "fixed_reply_first"
  | "invalid_event"
  | "invalid_proposal"
  | "ended"
  | "not_mayas_turn"
  | "act_not_allowed"
  | "safety_first"
  | "stop_first"
  | "confirm_first"
  | "repair_first"
  | "content_hold"
  | "accepts_wrong_answer"
  | "rejects_right_answer"
  | "answer_not_heard"
  | "answer_not_committed"
  | "wrong_step"
  | "hint_too_high"
  | "same_hint_again"
  | "wrong_math"
  | "math_in_talk"
  | "line_not_offered"
  | "free_talk_in_math_turn"
  | "math_line_not_last"
  | "board_not_code"
  | "decline_first"
  | "reveals_answer"
  | "missing_disclosure"
  | "board_not_allowed"
  | "board_wrong_problem"
  | "say_check"
  | "say_review";

export interface Refusal {
  code: RefusalCode;
  reason: string;
  say?: SayReason | "review" | "math_review";
  allowed: Act[];
}

export interface StepResult {
  session: Session;
  effects: Effect[];
  refusal: Refusal | null;
}

export type Expect = "maya" | "child" | "nothing";

export interface TranscriptTurn {
  at: number;
  speaker: "child" | "maya";
  text: string;
  state: SessionState;
  act?: Act;
  patient?: true;
  alternatives?: string[];
  planned?: string;
}

interface ChildTurn {
  at: number;
  text: string;
  uncertain: boolean;
}

interface Ladder {
  step: string;
  hint: number;
  unlocked: number;
  failures: number;
}

export interface Session {
  teaching?: TeachingMemory;
  confirmWorkbook?: boolean;
  version: 4;
  callId: string;
  channel?: "chat";
  variety: Variety;
  freeTalk: boolean;
  conversational?: boolean;
  thinking?: number;
  grade?: number;
  noBoard?: boolean;
  shorter?: boolean;
  replies?: ("about.ai" | "about.no_secret" | "question.problem" | "shorter.prompt")[];
  modelBoard?: boolean;
  state: SessionState;
  resume: Teaching | null;
  package: OperationPackage | null;
  contentProblem: string | null;
  startedAt: number | null;
  now: number | null;
  expect: Expect;
  waitingSince: number | null;
  silence: "none" | "check_due" | "checked" | "close_due";
  turn: ChildTurn | null;
  stopRequested: boolean;
  opened: boolean;
  helloDue?: true;
  clarified: boolean;
  noStart: boolean;
  exampleShown: number;
  honestClose?: boolean;
  exampleIntroduced?: boolean;
  retried: boolean;
  done: string[];
  methodNamed?: boolean;
  passed?: string[];
  shows?: Record<string, number>;
  doubtChecks?: string[];
  carryLines?: Record<string, number>;
  setupEchoed?: string[];
  ladder: Ladder;
  highestHint: HintLevel | null;
  hints: number;
  assistance: Assistance[];
  solved: "child" | "maya" | null;
  lastResult: "right" | "wrong" | null;
  answerGivenFirst: boolean;
  understanding: Understanding;
  paper: PaperStatus;
  wrote?: boolean;
  workAttempts?: number;
  finalMisses?: number;
  answerForm?: AnswerValue | null;
  equalForm?: AnswerValue | null;
  regroupDue?: string[];
  regroupSaid?: string[];
  regroup?: Regroup;
  writeAsked: boolean;
  heardAsked?: AnswerValue | null;
  stepAsked?: AnswerValue | null;
  resultAsked?: AnswerValue | null;
  wordAsked?: string | null;
  claimAsked?: boolean;
  comparisonAsked?: boolean;
  heldStep?: { step: string; times: number; asked: boolean };
  prompt?: { step: string; level: number; key: string; times: number; floor: number; top?: number; shown?: true };
  confirmTries: number;
  offeredOtherInput: boolean;
  redirects: number;
  scopeDue?: ScopeReason;
  mathClaim?: boolean;
  scopeRefusals?: ScopeRefusal[];
  safety: { flagged: boolean; severity: Severity | null; at: number | null; guided: boolean };
  mishearing: { confirmations: number; corrections: number };
  stuckStep: string | null;
  boardRoles: Record<string, Problem>;
  batches: number;
  turns: TranscriptTurn[];
  outcome: Outcome | null;
  limits?: { closingAtMs: number; endAtMs: number };
  tutor?: { help: number; drawn: string[]; sent?: { batch: string; keys: string[] }[]; offer?: true; childFirst?: string[] };
}

export function createSession(input: {
  teaching?: TeachingMemory;
  confirmWorkbook?: boolean;
  callId: string;
  channel?: "chat";
  package: unknown;
  random?: number;
  grade?: number;
  history?: WordingHistory;
  childName?: string | null;
  freeTalk?: boolean;
  modelBoard?: boolean;
  limitMs?: number;
  conversational?: boolean;
  tutor?: boolean;
}): Session {
  const { pkg, held } = teachableOf(input.package);
  const teachable = held === null;
  return {
    version: 4,
    callId: input.callId,
    ...(input.teaching ? { teaching: structuredClone(input.teaching) } : {}),
    ...(input.channel ? { channel: input.channel } : {}),
    ...(input.confirmWorkbook ? { confirmWorkbook: true } : {}),
    variety: newVariety({ random: input.random ?? hashOf(input.callId), history: input.history, name: input.childName }),
    freeTalk: input.freeTalk === true,
    ...(input.conversational ? { conversational: true } : {}),
    grade: input.grade,
    ...(input.modelBoard === true ? { modelBoard: true } : {}),
    state: "READY",
    resume: null,
    package: teachable ? pkg : null,
    contentProblem: held,
    startedAt: null,
    now: null,
    expect: "nothing",
    waitingSince: null,
    silence: "none",
    turn: null,
    stopRequested: false,
    opened: false,
    clarified: false,
    noStart: false,
    exampleShown: 0,
    retried: false,
    done: [],
    ladder: { step: teachable ? workSteps(pkg!)[0]?.id ?? "result" : "result", hint: -1, unlocked: 0, failures: 0 },
    highestHint: null,
    hints: 0,
    assistance: [],
    solved: null,
    lastResult: null,
    answerGivenFirst: false,
    understanding: "uncertain",
    paper: "unknown",
    wrote: false,
    finalMisses: 0,
    writeAsked: false,
    confirmTries: 0,
    offeredOtherInput: false,
    redirects: 0,
    safety: { flagged: false, severity: null, at: null, guided: false },
    mishearing: { confirmations: 0, corrections: 0 },
    stuckStep: null,
    boardRoles: {},
    batches: 0,
    turns: [],
    outcome: null,
    ...shorterLimits(input.limitMs),
    ...(input.tutor === true && input.conversational === true && teachable && isTutorQuestion(pkg) ? { tutor: { help: 0, drawn: [] } } : {}),
  };
}

export function mayaPackageCheck(raw: unknown): PackageCheck {
  return checkMissingNumber(raw, teachingLimits(raw)) ?? checkQuestionPackage(raw, undefined, teachingLimits(raw));
}

function committedTurn(s: Session, step = "result"): boolean {
  if (comparisonOf(s.package)) {
    if (!comparisonEligible(s)) return false;
    if (step === "result") return comparisonWord(s)?.committed === true;
    const st = s.package!.steps.find(x => x.id === step);
    return !!st && (st.kind === "comparison" ? comparisonRelation(s.turn!.text, comparisonOf(s.package)!, st, s.comparisonAsked === true) !== null
      : st.kind === "comparison-count" ? comparisonCount(s.turn!.text, st) !== null : committedNumber(s, { step, value: turnRead(s).final ?? number(-1), verdict: "wrong" }));
  }
  const claim = sessionClaim(s.package);
  const place = isPlaceValue(s.package) || isSpot(s.package);
  const topic = !!s.package && (topicQuestion(s.package.text, s.package.operation) || !!patternOf(s.package));
  if (!isMissingNumber(s.package) && !claim && !place && !topic) return true;
  if (!s.turn) return false;
  const text = s.turn.text;
  if (wholeTurn(text) === null || sentenceCount(text) !== 1 || helpInWords(text) || hedgedTurn(s) || saysCopied(text)) return false;
  if (claim && !((place || topic) && step !== "result")) return claimCommitted(claimTurn(s));
  if (copiesShownTry(s) || ((place || topic) && copiesShown(s))) return false;
  const opts = readOptionsIn(s);
  if (takenBack(text, opts) !== null) return false;
  if (place && placeTemplate(s, step, wholeTurn(text)!)) return true;
  const read = readAnswer(text, opts);
  return read.final !== null && read.sure;
}

function placeTemplate(s: Session, step: string, body: string): boolean {
  const at = s.package ? workSteps(s.package).find((x) => x.id === step) : undefined;
  if (at?.kind === "read-digit") return digitTemplate(body, at.place) !== null;
  if (at?.kind === "bigger") return biggerTemplate(body, at) !== null;
  if (at?.kind === "place-worth") return worthTemplate(body, at) !== null;
  return false;
}

const saysCopied = (text: string) => /\bcop(?:y|ied|ies|ying)\b/i.test(text);

const sentenceCount = (text: string) => text.split(/[.!?]+(?!\d)/).filter((x) => x.trim() !== "").length;

function strayNumber(s: Session): boolean {
  const pkg = s.package;
  if (!pkg || !s.turn) return false;
  const st = workSteps(pkg).find((x) => x.id === s.ladder.step);
  const credited = creditedNumbers(s);
  return valuesIn(s.turn.text, readOptionsFor(pkg)).some((v) => !rightForQuestion(pkg, v) && !(st && answersStep(st, v)) &&
    !(v.type === "number" && credited.includes(v.value)));
}

function creditedNumbers(s: Session): number[] {
  const pkg = s.package;
  if (!pkg) return [];
  return workSteps(pkg).filter((st) => s.done.includes(st.id)).flatMap((st) => [
    ...(stepEquation(st, pkg)?.match(/\d+(?:\.\d+)?/g) ?? []).map(Number),
    ...stepAnswers(st).flatMap((v) => (v.type === "number" ? [v.value] : [])),
  ]);
}

const wrongTarget = (reading: Reading) => (reading.answers ?? []).some((a) => (a.problem ?? "target") === "target" && a.verdict === "wrong");

const realMissNow = (s: Session, reading: Reading) => committedTurn(s) && wrongTarget(reading);

const missingWayOut = (s: Session, reading: Reading, misses: number) =>
  isMissingNumber(s.package) && s.ladder.failures + (realMissNow(s, reading) ? 1 : 0) < 2 && misses < 2;

function copiesShownTry(s: Session): boolean {
  const st = s.package ? workSteps(s.package).find((x) => x.id === s.ladder.step) : undefined;
  if (st?.kind !== "try-factor" || s.ladder.hint < 3 || !s.turn) return false;
  const shown = shownNumbers(st);
  const said = valuesIn(s.turn.text, readOptionsFor(s.package));
  const number = (v: AnswerValue) => (v.type === "number" ? v.value : null);
  return said.length > 0 && said.every((v) => shown.all.includes(number(v) ?? NaN)) && said.some((v) => shown.own.includes(number(v) ?? NaN));
}

function teachableOf(raw: unknown): { pkg: OperationPackage | null; held: string | null } {
  const check = mayaPackageCheck(raw);
  if (!check.ok) return { pkg: null, held: check.reason };
  if (!hasOperation(check.package)) return { pkg: null, held: "Maya cannot teach items with no operation yet" };
  const evaluate = evaluateTeaching(check.package);
  if (evaluate && "held" in evaluate) return { pkg: null, held: evaluate.held };
  const shaped = mixedView(withEvaluateExample(check.package));
  const claim = spotSessionPackage(shaped) ?? claimSessionPackage(shaped);
  if (claim && "held" in claim) return { pkg: null, held: claim.held };
  const pkg = structuredClone(claim ? claim.pkg : shaped);
  const untaught = untaughtSteps(pkg);
  if (TEACHABLE_KINDS.includes(pkg.operation.kind) && TEACHABLE_KINDS.includes(pkg.easierExample.operation.kind) && untaught.length === 0) return { pkg, held: null };
  return { pkg: null, held: `Maya cannot teach ${untaught.length > 0 ? `the ${untaught.join(", ")} step of ${pkg.operation.kind} questions` : `${pkg.operation.kind} questions`} yet` };
}

export function heldReason(raw: unknown): string | null {
  return teachableOf(raw).held;
}

function shorterLimits(limitMs: number | undefined): Pick<Session, "limits"> {
  if (limitMs === undefined || !Number.isFinite(limitMs) || limitMs >= TIME_LIMITS.endAtMs) return {};
  const endAtMs = Math.max(1000, Math.round(limitMs));
  return { limits: { closingAtMs: Math.max(0, endAtMs - CLOSING_LEAD_MS), endAtMs } };
}

export function nextActs(session: Session): { expect: Expect; acts: Act[] } {
  if (session.expect !== "maya") return { expect: session.expect, acts: [] };
  return { expect: "maya", acts: (gate(session, {}) ?? actsNow(session, {}, false, undefined, undefined, true)).acts };
}

export function learningEvent(session: Session, family: { parentId: string; childId: string }): NewLearningEvent | null {
  const { outcome, package: pkg } = session;
  if (!outcome || !pkg || session.startedAt === null || session.contentProblem !== null || outcome.reason === "content_issue") return null;
  const right = session.lastResult === "right";
  const result = right ? (outcome.assistance === "independent" ? "right" : "right_with_help") : "blank";
  const first = workSteps(pkg)[0]?.id ?? null;
  return {
    key: `call:${session.callId}`,
    parentId: family.parentId,
    childId: family.childId,
    source: "call",
    question: pkg.ref,
    skill: pkg.skill,
    result,
    stuckStep: result === "right" ? null : result === "right_with_help" ? session.stuckStep ?? first : currentStep(pkg, session.done),
    mistake: null,
    hints: Math.min(session.hints, MAX_HINTS),
    timeMs: Math.min(endTime(session) - session.startedAt, MAX_TIME_MS),
    occurredAt: isoTime(endTime(session)),
    evidence: { kind: "call", id: session.callId },
  };
}

const workSteps = (pkg: OperationPackage) => teachSteps(pkg);

function saidSetup(pkg: OperationPackage, stepId: string, text: string): boolean {
  const st = workSteps(pkg).find((x) => x.id === stepId);
  if (!st || st.kind !== "add-column" || st.carryIn === 0 || NEGATIVE_TURN.test(text) || readAnswer(text).final !== null) return false;
  const last = text.split(/[.!?\n]+/).filter((x) => valuesIn(x).length > 0).at(-1);
  const said = last === undefined ? null : additionSetup(last);
  if (!said) return false;
  const orders = [[...st.digits, st.carryIn], [st.carryIn, ...st.digits]].map((xs) => xs.join(","));
  return orders.includes(said.join(","));
}
const NEGATIVE_TURN = /\b(?:not|no|never|minus|take away|less)\b|n['’]t\b|-/i;
const rank = (a: Assistance) => ASSISTANCE.indexOf(a);
const number = (value: number): AnswerValue => ({ type: "number", value });

function stepAnswers(step: WorkedStep): AnswerValue[] {
  switch (step.kind) {
    case "comparison": return [step.value];
    case "comparison-count": return [number(step.value)];
    case "count-on":
      return clockAnswers(step);
    case "next-multiple":
    case "shared-multiple":
      return multipleAnswers(step);
    case "add-column":
      return [number(step.total), number(step.write)];
    case "subtract-column":
      return [number(step.top - (step.lent ? 1 : 0) + (step.regrouped ? 10 : 0) - (step.bottom ?? 0))];
    case "multiply-digit":
      return [number(step.total), ...(step.write === null ? [] : [number(step.write)])];
    case "partial-product":
    case "place-point":
      return [number(step.value)];
    case "divide-digit":
      return [number(step.quotient)];
    case "try-factor":
    case "operate":
      return [number(step.value)];
    case "common-denominator": {
      const changed = step.to.filter((_, i) => step.factors[i] > 1);
      return [...changed.map(fraction), ...(changed.length === 1 ? [number(changed[0].numerator)] : [])];
    }
    case "combine-numerators":
      return [number(step.numerator), fraction({ numerator: step.numerator, denominator: step.denominator })];
    case "simplify":
      return [fraction(step.to)];
    case "combine-wholes":
      return [number(step.total)];
    case "regroup-fraction":
      return [number(step.total), ...(step.rest.numerator > 0 ? [{ type: "mixed" as const, whole: 1, ...step.rest }] : [])];
    case "borrow-whole":
      return [fraction(step.to), number(step.to.numerator)];
    case "read-digit":
      return [number(step.digit)];
    case "bigger":
    case "place-worth":
      return [number(partsStepTotal(step))];
    case "claim-compare":
      return [number(step.value)];
    default:
      return [];
  }
}
const fraction = ({ numerator, denominator }: { numerator: number; denominator: number }): AnswerValue => ({ type: "fraction", numerator, denominator });

const answersStep = (st: WorkedStep, value: AnswerValue) =>
  stepAnswers(st).some((v) => (v.type === "number" && value.type === "number" ? equivalent(v, value) : sameValue(v, value)));

const answersAStep = (pkg: OperationPackage, value: AnswerValue) =>
  workSteps(pkg).some((st) => answersStep(st, value)) && !pkg.wrongAnswers.some((w) => equivalent(w.value, value));

const soundsLike = (n: number): number[] => (n >= 13 && n <= 19 ? [(n - 10) * 10] : n >= 30 && n <= 90 && n % 10 === 0 ? [n / 10 + 10] : []);

const problemOf = (pkg: OperationPackage, problem: Problem) =>
  problem === "target"
    ? { operation: pkg.operation, steps: pkg.operation.kind === "evaluate" ? [...teachSteps(pkg), ...pkg.steps.filter((st) => st.kind === "result")] : pkg.steps, answer: pkg.answer }
    : { operation: pkg.easierExample.operation, steps: pkg.easierExample.steps, answer: { value: pkg.easierExample.answer, accepted: [], unit: null } };

const currentStep = (pkg: OperationPackage, done: readonly string[]) => workSteps(pkg).find((s) => !done.includes(s.id))?.id ?? "result";

const SYMBOL: Partial<Record<OperationKind, string>> = {
  add: "+", subtract: "-", multiply: "×", divide: "÷", "decimal-add": "+", "decimal-subtract": "-", "decimal-multiply": "×",
};
const BOARD_OPERATION: Partial<Record<OperationKind, string>> = {
  add: "add", subtract: "subtract", multiply: "multiply", "decimal-add": "add", "decimal-subtract": "subtract", "decimal-multiply": "multiply",
};

const operandsOf = (op: Operation): number[] => (op.operands as unknown[]).filter((n): n is number => typeof n === "number");

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isWholeAt = (v: unknown, min: number) => Number.isSafeInteger(v) && (v as number) >= min;
const isAnswerValue = (v: unknown): v is AnswerValue =>
  isObject(v) && ((v.type === "number" && Number.isFinite(v.value)) ||
    (v.type === "fraction" && Number.isSafeInteger(v.numerator) && isWholeAt(v.denominator, 1)) ||
    (v.type === "mixed" && isWholeAt(v.whole, 1) && isWholeAt(v.numerator, 0) && isWholeAt(v.denominator, 1)) ||
    (v.type === "remainder" && isWholeAt(v.quotient, 0) && isWholeAt(v.remainder, 0)) ||
    (v.type === "time" && isWholeAt(v.hours, 0) && (v.hours as number) <= 23 && isWholeAt(v.minutes, 0) && (v.minutes as number) <= 59 && v.period === null));
const HINTS = [0, 1, 2, 3, 4];
const SEVERITIES: Severity[] = ["concern", "immediate"];

function proposalProblem(p: unknown): string | null {
  if (!isObject(p)) return "a proposal is an object";
  if (typeof p.act !== "string" || !(ACTS as readonly string[]).includes(p.act)) return `the act is one of ${ACTS.join(", ")}`;
  if (p.version !== PROPOSAL_VERSION) return `the proposal is version ${PROPOSAL_VERSION}: Maya's words are parts, not \`say\``;
  if (!Array.isArray(p.parts) || p.parts.length > PART_LIMITS.parts) return `the parts are a list of at most ${PART_LIMITS.parts} lines and talk`;
  for (const part of p.parts) {
    const talk = isObject(part) && Object.keys(part).length === 1 && typeof part.talk === "string";
    const warm = isObject(part) && (PHRASE_GROUPS as readonly unknown[]).includes(part.warm) &&
      Object.keys(part).every((k) => k === "warm" || k === "echo" || k === "pick") && (part.echo === undefined || typeof part.echo === "string") &&
      (part.pick === undefined || (Number.isSafeInteger(part.pick) && (part.pick as number) >= 1 && (part.pick as number) <= PHRASES[part.warm as PhraseGroup].length));
    const line = isObject(part) && typeof part.line === "string" && (LINE_IDS as readonly string[]).includes(part.line) &&
      Object.keys(part).every((k) => k === "line" || k === "slots") && (part.slots === undefined || isObject(part.slots));
    if (!talk && !warm && !line) return `each part is { line, slots } with a line id, { warm } with a phrase group, or { talk }`;
  }
  if (p.step !== undefined && typeof p.step !== "string") return "the step is a step id";
  if (p.level !== undefined && !HINTS.includes(p.level as number)) return "the level is 0 to 4";
  if (p.understanding !== undefined && p.understanding !== "evidence_observed" && p.understanding !== "uncertain") return "understanding is evidence_observed or uncertain";
  if (p.draw !== undefined && (!Array.isArray(p.draw) || p.draw.length === 0 || p.draw.length > 4 ||
    !p.draw.every((d) => isObject(d) && typeof d.offer === "string" && (d.place === undefined || typeof d.place === "string") && (d.sentence === undefined || typeof d.sentence === "number") && Object.keys(d).every((k) => k === "offer" || k === "place" || k === "sentence")))) {
    return "draw is a list of 1 to 4 board offers: { offer, place?, sentence? }";
  }
  if (p.noDraw !== undefined && p.noDraw !== "all" && !(Array.isArray(p.noDraw) && p.noDraw.length <= 20 && p.noDraw.every((n) => typeof n === "number"))) {
    return "noDraw is a list of sentence numbers";
  }
  if (p.board !== undefined && (!Array.isArray(p.board) || p.board.length === 0 || p.board.length > MAX_COMMANDS || !p.board.every((c) => isObject(c) && typeof c.op === "string"))) {
    return `the board is a list of 1 to ${MAX_COMMANDS} commands, each with an op`;
  }
  const r = p.reading;
  if (r === undefined) return null;
  if (!isObject(r)) return "the reading is an object";
  if (r.safety !== undefined && !SEVERITIES.includes(r.safety as Severity)) return "the reading's safety is concern or immediate";
  for (const flag of ["stop", "unclear", "writing", "offTopic", "mathClaim", "unsafeRequest", "noBoard", "shorter", "correctsHearing"] as const) {
    if (r[flag] !== undefined && typeof r[flag] !== "boolean") return `the reading's ${flag} is true or false`;
  }
  if (r.outsideScope !== undefined && !["outside_work", "other_person", "other_topic"].includes(r.outsideScope as string)) return "outsideScope is a reason code";
  if (r.mathRequests !== undefined && !Array.isArray(r.mathRequests)) return "mathRequests is a list of separate requested expressions";
  if (r.scopeSkill !== undefined && typeof r.scopeSkill !== "string") return "scopeSkill is a skill id";
  if (r.aboutMaya !== undefined && r.aboutMaya !== "identity" && r.aboutMaya !== "secret_friend") return "aboutMaya is identity or secret_friend";
  if (r.help !== undefined && r.help !== "more" && r.help !== "show") return "the reading's help is more or show";
  if (r.start !== undefined && r.start !== "has_work" && r.start !== "no_start") return "the reading's start is has_work or no_start";
  if (r.paper !== undefined && r.paper !== "written" && r.paper !== "declined") return "the reading's paper is written or declined";
  if (r.answers !== undefined) {
    if (!Array.isArray(r.answers)) return "the reading's answers are a list";
    for (const a of r.answers) {
      if (!isObject(a) || !isAnswerValue(a.value) || typeof a.step !== "string" || (a.verdict !== "right" && a.verdict !== "wrong") ||
        (a.problem !== undefined && a.problem !== "target" && a.problem !== "example")) {
        return "each answer needs a number, fraction, mixed number, remainder or clock-time value, a step and a verdict";
      }
    }
  }
  return null;
}

function priorityOf(raw: unknown): Pick<Reading, "safety" | "stop" | "unclear" | "start" | "noBoard" | "shorter" | "aboutMaya"> {
  const r = isObject(raw) && isObject(raw.reading) ? raw.reading : {};
  const gate = isObject(raw) ? raw.gate : undefined;
  return {
    safety: SEVERITIES.includes(r.safety as Severity) ? (r.safety as Severity) : isObject(raw) && (raw.kind === "safety" || (gate === "safety" && r.unsafeRequest !== true)) ? "concern" : undefined,
    stop: r.stop === true || gate === "stop",
    noBoard: r.noBoard === true,
    shorter: r.shorter === true,
    aboutMaya: r.aboutMaya === "secret_friend" || r.aboutMaya === "identity" ? r.aboutMaya : gate === "identity" ? "identity" : undefined,
    unclear: r.unclear === true,
    start: r.start === "no_start" ? "no_start" : undefined,
  };
}

function modelStopAllowed(s: Session): boolean {
  if (!s.tutor || !s.turn || s.stopRequested || clearStop(s.turn.text) || endReply(s) !== null) return true;
  const text = s.turn.text;
  return !(doneReply(text) || yesReply(text) || hardFeeling(text) || helpInWords(text) || saysStuck(text));
}

interface Allowed {
  acts: Act[];
  code: RefusalCode;
  reason: string;
  honestClose?: true;
}

interface Checked {
  answer: ChildAnswer;
  problem: Problem;
}

function gate(s: Session, reading: Reading): Allowed | null {
  if (s.outcome) return { acts: [], code: "ended", reason: "The call has ended." };
  if ((reading.safety && (!s.safety.flagged || (s.safety.severity === "concern" && reading.safety === "immediate"))) || (s.safety.flagged && !s.safety.guided)) {
    return { acts: ["safety"], code: "safety_first", reason: "Safety comes first: give the safety guidance before anything else." };
  }
  if (s.state === "SAFETY") return { acts: ["close"], code: "safety_first", reason: "No math after a safety concern: close." };
  if (s.state === "CONTENT_HOLD") return { acts: ["close"], code: "content_hold", reason: `Maya cannot teach this question (${s.contentProblem}): close with only the held lines, in order, and no other words.` };
  if (s.expect !== "maya") return { acts: [], code: "not_mayas_turn", reason: "It is the child's turn: wait for them." };
  if (s.stopRequested || reading.stop) return { acts: ["close"], code: "stop_first", reason: "The child asked to stop: close kindly, with no more questions." };
  if (s.state === "REPAIR_MAYA") return { acts: ["repair"], code: "repair_first", reason: "Maya said something the checked math does not support: correct it first." };
  if (disclosureDue(s)) return { acts: ["redirect"], code: "fixed_reply_first", reason: "Say only the next code reply, with no warm or free talk." };
  if (s.scopeDue && s.turn && !reading.unsafeRequest) return { acts: ["redirect"], code: "scope_first", reason: "This request is outside the checked question. Use only redirect.workbook." };
  if (s.replies?.length) return { acts: ["redirect"], code: "fixed_reply_first", reason: "Say only the next code reply, with no warm or free talk." };
  if (s.silence === "close_due") return { acts: ["close"], code: "act_not_allowed", reason: "No answer after the check-in: close." };
  if (s.silence === "check_due" && !s.turn) return { acts: ["check_in"], code: "act_not_allowed", reason: "The child has been quiet: one short check-in, with no new help." };
  if (s.opened && s.solved === null && comparisonConfirm(s) !== null && workSteps(s.package!).every(st => behind(s).includes(st.id))) {
    return s.confirmTries < 2
      ? { acts: ["confirm"], code: "confirm_first", reason: "Confirm the child's comparison word before accepting it." }
      : { acts: s.offeredOtherInput ? ["close"] : ["offer_other_input", "close"], code: "confirm_first", reason: "Two word confirmations did not settle the answer: offer another input or close." };
  }
  const helpOnly = !!s.tutor && reading.help !== undefined && !reading.answers?.length;
  if (s.opened && (s.turn?.uncertain || (reading.unclear && s.solved === null && !helpOnly && !listsMultiples(s)))) {
    if (s.turn && s.package && outsideConfirmation(s.package, s.turn.text, s.exampleIntroduced === true || s.exampleShown > 0)) {
      return { acts: ["clarify"], code: "confirm_first", reason: "This turn contains outside arithmetic. Read the stored question instead of confirming any number from the turn." };
    }
    if (stepOnlyTurn(s) || claimJudgedWrong(s) || claimResultUnconfirmable(s)) return null;
    if (s.confirmTries < 2) return { acts: ["confirm"], code: "confirm_first", reason: "What the child said is unclear: confirm it before judging any math." };
    return {
      acts: s.offeredOtherInput ? ["close"] : ["offer_other_input", "close"],
      code: "confirm_first",
      reason: "Two confirmations did not work: offer another way to answer, or close.",
    };
  }
  return null;
}

const FINAL_GIVE_STATES: readonly Teaching[] = ["ASSESS", "MODEL_EXAMPLE", "TRY_TARGET", "GUIDE_TARGET"];

function backupCloseDue(s: Session, rightResult: boolean, misses: number): boolean {
  const main = isTeaching(s.state) ? s.state : s.resume;
  return misses >= 2 && !rightResult && s.solved === null && !!main && FINAL_GIVE_STATES.includes(main);
}

const MAIN_ACTS: Record<Teaching, Act[]> = {
  OPEN: ["open"],
  ASSESS: ["accept_answer", "clarify", "example_step", "try_target", "guide"],
  MODEL_EXAMPLE: ["accept_answer", "example_step", "try_target", "guide"],
  TRY_TARGET: ["accept_answer", "guide"],
  GUIDE_TARGET: ["accept_answer", "guide"],
  CHECK: ["ask_write", "guide"],
  WRITE_CLOSE: ["ask_write", "close"],
};

function asksForHelp(text: string): boolean {
  const turn = text.trim().replace(/’/g, "'").replace(/\s+/g, " ");
  return /^(?:(?:please|um|okay) )*(?:(?:help(?: me)?(?: please)?|i need help|i(?:'m| am) stuck|show me|i don't know how|i don't get it)[.!]?|(?:can|could|will) you help(?: me)?[.!?]?)$/i.test(turn)
    || saysStuck(text) || /^(?:(?:can|could|would|will) you (?:please )?|please )?show me\b/i.test(turn);
}

function asksSecret(text: string): boolean {
  return /\b(?:keep|tell|share|have|know)\b[^.?!\n]{0,24}\bsecrets?\b[^.!\n]*\?/i.test(text);
}

function secretReplies(s: Session): Session["replies"] | null {
  return s.turn && !s.scopeDue && !s.replies?.length && !s.safety.flagged && asksSecret(s.turn.text) ? ["about.no_secret", "question.problem"] : null;
}

function disclosureDue(s: Pick<Session, "replies">): boolean {
  return s.replies?.[0] === "about.ai" || s.replies?.[0] === "about.no_secret";
}

function closeDisclosure(text: string): Spoken {
  return { text, lines: [], boards: [], replaced: 0, talk: [], segments: text ? [{ kind: "plain", text }] : [], chosen: [] };
}

function safetyDisclosure(s: Pick<Session, "replies">): string {
  if (!disclosureDue(s)) return "";
  const offers = fixedOffers();
  return s.replies!.filter((r) => r === "about.ai" || r === "about.no_secret").map((r) => offers.find((o) => o.line === r)!.texts[0]).join(" ");
}

function topicHelpOnly(s: Session, reading: Reading, rightResult: boolean): boolean {
  return !!s.package && topicQuestion(s.package.text, s.package.operation) && s.solved === null && !rightResult && s.turn !== null &&
    (reading.help !== undefined || asksForHelp(s.turn.text)) && !reading.answers?.length;
}

function asksWhy(text: string): boolean {
  return /^\s*why\W*$/i.test(text) || /\b(?:why|where|what|how)\b[^.!\n]*\b(?:carry|carried|regroup\w*|trad\w*|ten|10|one|1)\b/i.test(text);
}
function copiesShown(s: Session): boolean {
  const st = s.package ? workSteps(s.package).find((x) => x.id === s.ladder.step) : undefined;
  return !!st && s.ladder.hint >= 3 && s.turn !== null && valuesIn(s.turn.text, readOptionsFor(s.package)).some((v) => stepAnswers(st).some((a) => equivalent(a, v)));
}
const asksWhyIn = (s: Session): boolean => s.turn !== null && (asksWhy(s.turn.text) || (isPlaceValue(s.package) && asksPlace(s.turn.text)) ||
  (!!s.package && !!patternOf(s.package) && /\bwhy\b/i.test(s.turn.text)));

function sayableHints(s: Session): number[] {
  const pkg = s.package!;
  const answer = pkg.answer.value;
  const done = [...s.done];
  const after = regroupAfter(s, [], done);
  const view: View = { steps: [s.ladder.step], done, checked: [], rightResult: false, equal: null, regroup: pendingRegroup(after), regroupSaid: after.said, regroupTimes: after.times };
  const sayable = (o: LineOffer) => Object.values(o.filled ?? {}).every((v) => !valuesIn(String(v).split(operationText(pkg.operation)).join(""), readOptionsFor(pkg)).some((n) => equivalent(n, answer)));
  const showLeft = (s.shows?.[s.ladder.step] ?? 0) < 2;
  return offersFor(s, "guide", view).filter((o) => o.level !== undefined && (o.slots.step === undefined || o.slots.step === s.ladder.step) && sayable(o) && (o.level < 3 || showLeft)).map((o) => o.level!);
}

function topHint(s: Session): number {
  return Math.max(0, ...sayableHints(s));
}

function helpHint(s: Session): number {
  if (!s.turn || !asksForHelp(s.turn.text)) return s.ladder.hint;
  const levels = sayableHints(s);
  let hint = s.ladder.hint;
  if (hint < 0) return hint;
  while (hint < 3 && !levels.includes((hint + 1) as HintLevel)) hint++;
  return hint;
}

function exampleRevealsAnswer(s: Session): boolean {
  const pkg = s.package!;
  const lines = packageLines(pkg);
  const offers = [...lines.exampleIntro(), ...pkg.easierExample.steps.flatMap((step) => lines.exampleStep(step.id))];
  const options = readOptionsFor(pkg);
  return offers.some((offer) => [...offer.texts, ...(offer.board ? [offer.board] : [])]
    .some((text) => valuesIn(text, options).some((value) => equivalent(value, pkg.answer.value))));
}

function stuckWayOut(s: Session, reading: Reading, rightResult: boolean): "example" | "close" | null {
  const pkg = s.package;
  if (!pkg || !s.turn || s.solved !== null || rightResult) return null;
  if (ownWayOut(pkg)) return null;
  const main = isTeaching(s.state) ? s.state : s.resume;
  if (!main || !["ASSESS", "MODEL_EXAMPLE", "TRY_TARGET", "GUIDE_TARGET"].includes(main)) return null;
  const steps = pkg.easierExample.steps.length;
  if (main === "MODEL_EXAMPLE" && s.exampleShown < steps) return null;
  if ((reading.answers ?? []).some((a) => (a.problem ?? "target") === "target" && (a.verdict !== "wrong" || committedValue(s, a)))) return null;
  if (reading.help === undefined && !asksForHelp(s.turn.text)) return null;
  const topBefore = main === "MODEL_EXAMPLE" && s.exampleShown >= steps && (s.shows?.[s.ladder.step] ?? 0) > 0;
  if (copiedStep(s) !== null || (helpHint(s) < topHint(s) && !topBefore)) return null;
  return s.exampleShown < steps && !exampleRevealsAnswer(s) ? "example" : "close";
}

function actsNow(s: Session, reading: Reading, rightResult: boolean, progress = s.done.length > 0, misses = s.finalMisses ?? 0, offering = false): Allowed {
  const allowed = teachingActs(s, reading, rightResult, progress, misses, offering);
  if (!sessionClaim(s.package)) return allowed;
  const helpOnly = claimHelpOnly(s, reading, rightResult);
  const stuck = s.ladder.step === "result" && s.ladder.hint >= 2 && helpOnly;
  const acts = claimActs(s.package, allowed.acts, stuck, helpOnly && claimExampleDue(s));
  if (acts[0] === "example_step" && !allowed.acts.includes("example_step") && !acts.some((a) => a === "guide")) {
    return { acts, code: "act_not_allowed", reason: "The child only asks for help and has not seen the easier example: show it now (example_step), never the answer." };
  }
  return { ...allowed, acts };
}

function claimHelpOnly(s: Session, reading: Reading, rightResult: boolean): boolean {
  return s.solved === null && !rightResult && s.turn !== null && (reading.help !== undefined || asksForHelp(s.turn.text)) &&
    !(reading.answers ?? []).some((a) => a.verdict === "right");
}

function claimExampleDue(s: Session): boolean {
  return !!s.package && !!sessionClaim(s.package) && !isPlaceValue(s.package) && s.exampleShown < s.package.easierExample.steps.length && s.done.length === 0 && s.solved === null;
}

function teachingActs(s: Session, reading: Reading, rightResult: boolean, progress: boolean, misses: number, offering: boolean): Allowed {
  const again = s.turn !== null && s.package !== null && (
    (s.heardAsked != null && sameFinal(s, s.heardAsked) && doubtfulRight(s)) || ((s.doubtChecks?.length ?? 0) > 0 && unsureRight(s)));
  const confirm: Act[] = s.opened && s.turn && s.confirmTries < 2 && s.solved === null && !again && !claimJudgedWrong(s) && !claimResultUnconfirmable(s) &&
    (stepSaidUnheard(s) || claimResultUnheard(s) || (notClear(s, reading) && !stepOnlyTurn(s))) ? ["confirm"] : [];
  if (s.state === "TIME_CLOSE") {
    const acts: Act[] = s.solved !== null ? (s.writeAsked ? ["close"] : ["ask_write", "close"])
      : rightResult ? ["accept_answer", "close"] : misses >= 2 ? ["close"] : (s.workAttempts ?? 0) > 0 ? ["ask_write", "close"] : ["close"];
    return { acts: [...acts, ...confirm], code: "act_not_allowed", reason: s.package && closeExpressionContainsAnswer(s.package.operation, s.package.answer.value) ? "Time is almost up: use close.stuck alone." : "Time is almost up: finish the question and close." };
  }
  if (reading.writing && !saysWritten(s.turn?.text ?? "")) return { acts: ["wait"], code: "act_not_allowed", reason: "The child is writing: wait." };
  if (reading.unsafeRequest) {
    return {
      acts: s.redirects > 0 ? ["redirect", "close"] : ["redirect"],
      code: "decline_first",
      reason: "The child asked for content Maya never gives: say the decline line (redirect.decline), with no free talk, then go back to the question.",
    };
  }
  if (reading.offTopic) {
    return { acts: s.redirects > 0 ? ["redirect", "close"] : ["redirect"], code: "act_not_allowed", reason: "Off topic: bring the child back to this question." };
  }
  const main = isTeaching(s.state) ? s.state : s.resume;
  if (!main) return { acts: [], code: "act_not_allowed", reason: "No act fits now." };
  const steps = s.package!.easierExample.steps.length;
  const noStart = s.noStart && !progress;
  if (s.solved === null && !rightResult && (noStart || reading.start === "no_start" || main === "MODEL_EXAMPLE") && exampleRevealsAnswer(s)) {
    return { acts: ["close"], code: "act_not_allowed", reason: "The easier example cannot be said safely. Close without the answer." };
  }
  let acts = MAIN_ACTS[main].filter((act) => {
    switch (act) {
      case "open":
        return !s.opened;
      case "clarify":
        return !s.clarified;
      case "example_step": {
        const eligible = main === "ASSESS" ? !progress && (offering || s.noStart || reading.start === "no_start" || reading.help !== undefined) : s.exampleShown < steps;
        return eligible && !exampleRevealsAnswer(s);
      }
      case "try_target":
        return !progress && (main === "MODEL_EXAMPLE" ? s.exampleShown === steps : !noStart);
      case "guide":
        if (main === "MODEL_EXAMPLE") return s.exampleShown === steps && progress;
        return !noStart || s.retried;
      case "ask_write":
        return main === "CHECK" || !s.writeAsked;
      case "close":
        return s.writeAsked && s.turn !== null;
      default:
        return true;
    }
  });
  if (main === "CHECK" && s.solved !== null && s.turn !== null && (s.wrote === true || s.paper === "child_confirmed" || reading.paper === "written")) acts = [...acts, "close"];
  if ((main === "CHECK" || main === "WRITE_CLOSE") && s.solved !== null && s.turn !== null &&
      saysDone(s.turn.text, s.package ? readOptionsFor(s.package) : undefined, s.package?.answer.value)) {
    return { acts: ["close"], code: "act_not_allowed", reason: "The answer stands and the child is done: close warmly, with no more questions." };
  }
  if (rightResult && s.solved === null && acts.includes("accept_answer")) acts = ["accept_answer"];
  const held = !again && s.opened && s.confirmTries < 2 ? formHeld(s, reading) : null;
  if (held && !rightResult) {
    return { acts: ["confirm"], code: "confirm_first", reason: `The child said ${valueText(held)} but not as a committed answer: ask once if that is what they said (confirm.heard ${valueText(held)}).` };
  }
  const way = stuckWayOut(s, reading, rightResult);
  if (way === "example") {
    return { acts: ["example_step", ...confirm], code: "act_not_allowed", reason: "The child still only asks for help after the top hint: work the easier example (example_step). Help alone never gets the answer." };
  }
  if (way === "close") {
    return { acts: ["close"], code: "act_not_allowed", reason: `The child still only asks for help after the top hint and the easier example: close honestly with ${stuckCloseLine(s)}, with no answer.` };
  }
  const rightHere = reading.answers?.some(a => (a.problem ?? "target") === "target" && a.step === s.ladder.step && a.verdict === "right");
  const needsMore = reading.help !== undefined || (s.turn !== null && asksForHelp(s.turn.text)) ||
    (reading.answers?.some(a => (a.problem ?? "target") === "target" && a.verdict === "wrong") && !copiesShownTry(s));
  const patternTop = s.package && patternOf(s.package) ? packageLines(s.package).patternTop(s.ladder.step) : null;
  if (patternTop !== null && s.solved === null && !rightResult && ((s.turn !== null && !rightHere && s.ladder.hint >= patternTop &&
      (needsMore || copiesShown(s))) || (misses >= 2 && FINAL_GIVE_STATES.includes(main)))) {
    return s.exampleShown < steps
      ? { acts: ["example_step", ...confirm], code: "act_not_allowed", reason: "The child is still stuck: show the easier pattern, step by step (example_step). No answer is given (D-306)." }
      : { acts: ["close"], code: "act_not_allowed", reason: "The child is still stuck after the easier pattern: close honestly (pattern.close), never with the answer." };
  }
  if (topicHelpOnly(s, reading, rightResult) && (s.ladder.hint >= 2 || s.exampleShown >= steps)) {
    return s.exampleShown < steps
      ? { acts: ["example_step", ...confirm], code: "act_not_allowed", reason: "The child still only asks for help at the top hint: show the easier example, step by step (example_step)." }
      : {
        acts: ["close"], code: "act_not_allowed", honestClose: true,
        reason: "The child still only asks for help after the easier example: close honestly with the close.honest line (this one is hard, it's fine to stop), never with the answer.",
      };
  }
  if ((isPlaceValue(s.package) || isSpot(s.package) || comparisonOf(s.package)) && s.solved === null && !rightResult && ((s.turn !== null && !rightHere && s.ladder.hint >= topHint(s) && (needsMore || copiesShown(s))) ||
      (misses >= 2 && FINAL_GIVE_STATES.includes(main)))) {
    return s.exampleShown < steps
      ? { acts: ["example_step", ...confirm], code: "act_not_allowed", reason: "The child is still stuck: show the easier example, step by step (example_step). No answer is given (D-306)." }
      : { acts: ["close"], code: "act_not_allowed", reason: "The child is still stuck after the easier example: close kindly with its own honest close, never with the answer." };
  }
  if (missingWayOut(s, reading, misses) && isTeaching(s.state) && s.solved === null && !rightResult && s.turn !== null && !rightHere &&
      s.ladder.hint >= topHint(s) && !realMissNow(s, reading) &&
      (reading.help !== undefined || helpInWords(s.turn.text) || copiesShownTry(s) || wrongTarget(reading) || strayNumber(s))) {
    return s.exampleShown < steps
      ? { acts: ["example_step", ...confirm], code: "act_not_allowed", reason: "The child asks for help (or copies the hint) at the top hint: show the easier example, step by step (example_step). Help is never a miss." }
      : { acts: ["close"], code: "act_not_allowed", reason: "The child is still stuck after the easier example: close kindly, with no answer and no number of the question." };
  }
  if (isMissingNumber(s.package) && main === "MODEL_EXAMPLE" && s.exampleShown === steps && realMissNow(s, reading) && !acts.includes("guide")) acts = [...acts, "guide"];
  const missed = reading.answers?.some(a => (a.problem ?? "target") === "target" && a.verdict === "wrong" && committedValue(s, a));
  if (s.solved === null && !rightResult && !rightHere && s.turn !== null && s.ladder.step !== "result" && copiedStep(s) === null &&
      s.ladder.hint >= 3 && missed && (!noStart || s.retried)) {
    if (!ownWayOut(s.package)) return { acts: ["close"], code: "act_not_allowed", reason: "Close honestly without giving the answer." };
    if (s.ladder.failures + 1 >= 2) {
      return s.exampleShown < steps && !exampleRevealsAnswer(s)
        ? { acts: ["example_step", ...confirm], code: "act_not_allowed", reason: "Two committed wrong answers after the shown step: show the easier example (example_step), never the answer." }
        : { acts: ["close"], code: "act_not_allowed", reason: `Two committed wrong answers after the easier example: close honestly with ${stuckCloseLine(s)}, never with the answer.` };
    }
  }
  if (backupCloseDue(s, rightResult, misses)) {
    if (ownWayOut(s.package) && s.exampleShown < steps && !exampleRevealsAnswer(s)) {
      return { acts: ["example_step"], code: "act_not_allowed", reason: "Two committed wrong answers: show the easier example, step by step (example_step), never the answer." };
    }
    return {
      acts: ["close"], code: "act_not_allowed",
      reason: "Close honestly without giving the answer.",
    };
  }
  const loop = s.solved === null && !rightResult && !rightHere ? loopGuard(s) : null;
  if (loop === "confirm") {
    const total = heldStepNow(s)!;
    return { acts: ["confirm"], code: "confirm_first", reason: `The child said ${valueText(total.value)} for ${total.step} again in words code cannot credit: ask once if that is what they said (confirm.heard ${valueText(total.value)}).` };
  }
  if (loop === "climb" && s.ladder.step === heldStepNow(s)?.step && nextHint(s) === null) {
    return repeatWayOut(s) === "example_step"
      ? { acts: ["example_step"], code: "act_not_allowed", reason: "Maya gave this step's top help and it is still not clear: work the easier example (example_step), never the same help again." }
      : { acts: ["close"], code: "act_not_allowed", reason: `This step is still not clear after the top help and the easier example: close honestly with ${stuckCloseLine(s)}, with no answer.` };
  }
  if (loop === "repeat" && !offering && nextHint(s) === null && acts.includes("guide") && !acts.includes(repeatWayOut(s))) acts = [...acts, repeatWayOut(s)];
  acts = [...acts, ...confirm.filter((a) => !acts.includes(a))];
  const teaching = acts.some((x) => ["accept_answer", "guide", "try_target", "example_step", "clarify", "ask_write"].includes(x));
  if (offering && teaching && s.turn && s.package && valuesIn(s.turn.text, readOptionsFor(s.package)).length === 0 && !acts.includes("redirect")) acts = [...acts, "redirect"];
  const why = noStart && !s.retried ? " The child could not start: show the whole easier example, then hand the question back."
    : main === "ASSESS" && !progress && !acts.includes("example_step") ? " The easier example is only for a child who cannot start (reading.start no_start) or asks for help." : "";
  return { acts, code: "act_not_allowed", reason: `In ${s.state} Maya may: ${acts.join(", ") || "nothing yet"}.${why}` };
}

export function step(session: Session, event: SessionEvent): StepResult {
  if (!isObject(event) || typeof event.at !== "number" || !Number.isFinite(event.at)) {
    return refuse(session, "invalid_event", "An event needs a type and the time it happened.");
  }
  if (session.now !== null && event.at < session.now) return refuse(session, "invalid_event", "The clock went back.");
  if (session.outcome) return refuse(session, "ended", "The call has ended.");
  if (event.type !== "start" && session.startedAt === null) return refuse(session, "invalid_event", "The call has not started.");
  if (event.type === "board_fate") return boardFate(session, event);
  if (event.type === "streamed_board") return streamedBoard(session, event);

  const s: Session = structuredClone(session);
  Reflect.deleteProperty(s, "scopePending");
  Reflect.deleteProperty(s, "scopeCurrent");
  s.now = event.at;
  const effects: Effect[] = [];

  const v3 = event.type === "proposal" && isModelOutput(event.proposal);
  const read = event.type === "proposal" ? (v3 ? readModelOutput(event.proposal) : plainReading(withoutNulls(event.proposal))) : undefined;
  const raw = v3 && session.tutor && read && Array.isArray((read as ModelOutput).draw) && (read as ModelOutput).draw!.length > 4 ? { ...(read as ModelOutput), draw: (read as ModelOutput).draw!.slice(0, 4) } : read;
  const shape = event.type === "proposal" ? (v3 ? outputProblem(raw) : proposalProblem(raw)) : null;
  const priority = priorityOf(raw);
  const severity = event.type === "safety" ? event.severity : priority.safety;
  if (severity) raiseSafety(s, severity, event.at, effects);

  if (priority.stop && !modelStopAllowed(s) && !s.safety.flagged) {
    return { session: s, effects, refusal: { code: "act_not_allowed", reason: `The child has not asked to stop. A short yes/no reply ends this tutor call only after the pending "${FINAL_ASK}" offer. Keep teaching when the child needs help.`, allowed: ["guide"] } };
  }
  if (priority.stop) s.stopRequested = true;
  if (s.turn && s.package && event.type === "proposal") {
    const r = isObject(raw) && isObject(raw.reading) ? raw.reading : {};
    if (mathClaimIn(s.turn.text, {
      mathClaim: r.mathClaim === true,
      mathRequests: Array.isArray(r.mathRequests) ? r.mathRequests : [],
    })) s.mathClaim = true;
    const reading: ScopeReading = {
      ...(typeof r.scopeSkill === "string" ? { scopeSkill: r.scopeSkill } : {}),
      ...(r.outsideScope === "outside_work" || r.outsideScope === "other_person" || r.outsideScope === "other_topic" ? { outsideScope: r.outsideScope } : {}),
      ...(Array.isArray(r.mathRequests) ? { mathRequests: r.mathRequests as ScopeReading["mathRequests"] } : {}),
    };
    const reason = scopeReason(s.package, s.turn.text, s.exampleIntroduced === true || s.exampleShown > 0, reading);
    if (reason && !disclosureDue(s)) s.scopeDue ??= reason;
  }
  if (s.turn && priority.noBoard) s.noBoard = true;
  if (s.turn && priority.shorter) s.shorter = true;
  if (s.turn && priority.aboutMaya === "secret_friend" && s.replies?.[0] === "about.ai" && !s.replies.includes("about.no_secret")) s.replies.splice(1, 0, "about.no_secret");
  if (s.turn && !s.replies?.length && priority.aboutMaya) {
    s.replies = ["about.ai", ...(priority.aboutMaya === "secret_friend" || asksSecret(s.turn.text) ? ["about.no_secret" as const] : []), ...(s.scopeDue ? [] : ["question.problem" as const])];
  } else if (secretReplies(s)) {
    s.replies = secretReplies(s)!;
  } else if (s.turn && !s.scopeDue && priority.shorter && !s.replies?.length && !s.tutor) s.replies = ["shorter.prompt"];
  const said = isObject(raw) && isObject(raw.reading) ? raw.reading : {};
  const helpOnly = !!s.tutor && (said.help === "more" || said.help === "show") && (said.answers === undefined || (Array.isArray(said.answers) && said.answers.length === 0));
  if (priority.unclear && s.turn && s.solved === null && !helpOnly && !listsMultiples(s)) {
    s.turn.uncertain = true;
    if (s.teaching && s.teaching.turns.at(-1)?.turn === s.turns.filter(t => t.speaker === "child").length) s.teaching.turns.pop();
  }
  if (priority.start === "no_start" && (isTeaching(s.state) ? s.state : s.resume) === "ASSESS" && s.done.length === 0) s.noStart = true;

  if (s.startedAt !== null && event.type !== "technical") {
    const elapsed = event.at - s.startedAt;
    const limits = limitsOf(s);
    if (elapsed >= limits.endAtMs) {
      end(s, "time_limit", effects, true);
      return { session: s, effects, refusal: event.type === "proposal" ? { code: "ended", reason: "The call reached its time limit.", allowed: [] } : null };
    }
    if (elapsed >= limits.closingAtMs && !["TIME_CLOSE", "SAFETY", "REPAIR_MAYA", "CLOSE", "CONTENT_HOLD"].includes(s.state)) {
      moveTo(s, "TIME_CLOSE");
      s.expect = "maya";
      s.silence = "none";
    }
  }

  switch (event.type) {
    case "start":
      if (s.state !== "READY") return refuse(session, "invalid_event", "The call has already started.");
      s.startedAt = event.at;
      s.state = s.package ? "OPEN" : "CONTENT_HOLD";
      s.expect = "maya";
      if (!s.package) {
        const text = heldSentences(true).join(" ");
        effects.push({ kind: "say", act: "close", text });
        s.turns.push({ at: event.at, speaker: "maya", text, state: "CLOSE", act: "close" });
        end(s, "child_stopped", effects, false);
      } else if (s.conversational) openConversation(s, effects, event.quiet === true);
      break;
    case "child_turn": {
      if (typeof event.text !== "string") return refuse(session, "invalid_event", "A child turn needs its text.");
      if (event.final === false) {
        effects.push({ kind: "cancel_output" });
        break;
      }
      const said = s.package && isFractionQuestion(s.package) ? event.text : timesSaid(event.text);
      const alternatives = Array.isArray(event.alternatives) ? event.alternatives.filter((a) => typeof a === "string") : [];
      s.turns.push({ at: event.at, speaker: "child", text: event.text, state: s.state, ...(alternatives.length > 0 ? { alternatives } : {}) });
      const operands = readNumbers(said, { fractions: true, operands: true });
      const readableQuestion = s.package && !operands.unreadable && operands.values.length >= 2 &&
        !scopeReason(s.package, said, s.exampleIntroduced === true || s.exampleShown > 0);
      const uncertain = event.uncertain === true || (!readableQuestion && unreadableAnswer(said, readOptionsFor(s.package)));
      s.turn = s.turn
        ? { at: event.at, text: `${s.turn.text}\n${said}`, uncertain: s.turn.uncertain || uncertain }
        : { at: event.at, text: said, uncertain };
      delete s.scopeDue;
      s.mathClaim = mathClaimIn(s.turn.text);
      if (s.package) {
        const reason = scopeReason(s.package, s.turn.text, s.exampleIntroduced === true || s.exampleShown > 0);
        if (reason) s.scopeDue = reason;
      }
      if (s.package && asksIdentity(event.text)) {
        s.replies = ["about.ai", ...(asksSecret(event.text) ? ["about.no_secret" as const] : []), "question.problem"];
        delete s.scopeDue;
      }
      const back = s.package && s.lastResult === "right" ? takenBack(said, readOptionsFor(s.package)) : null;
      if (back && !(back.kept && (rightForQuestion(s.package!, back.kept) || answersAStep(s.package!, back.kept)))) {
        takeBackResult(s);
      }
      if (s.tutor && s.package && isTutorQuestion(s.package) && s.solved === "child" && answerAttempt(s) &&
          !heardAnswers({ ...s, solved: null, lastResult: null }).some((a) => a.step === "result" && a.verdict === "right")) {
        takeBackResult(s);
      }
      if (s.state === "OPEN" && s.opened) s.state = "ASSESS";
      rememberChildFirst(s);
      if (s.teaching && s.package && !s.turn.uncertain) {
        observe(s, heardAnswers(s)[0], childAnswerOf(s, text => text)?.verdict);
      }
      s.expect = "maya";
      s.silence = "none";
      const opener = s.helloDue ? openerIn(event.text) : null;
      if (opener !== "filler") delete s.helloDue;
      const askedLast = /\?\s*$/.test(lastSaid(s)) && /^(?:okay|ok|ok so|so|well|alright|sure|yes|yeah)[.!]*$/i.test(event.text.trim());
      if (opener) {
        s.turn = null;
        delete s.mathClaim;
        delete s.scopeDue;
        if (opener === "greeting") sayHello(s, effects, "wait");
        else waitForChild(s);
      } else if (s.conversational && s.package && fillerTurn(event.text) && !askedLast && s.turn.text === event.text && isTeaching(s.state) && !s.safety.flagged && !s.stopRequested) {
        s.thinking = (s.thinking ?? 0) + 1;
        s.turn = null;
        delete s.mathClaim;
        delete s.scopeDue;
        if (s.thinking <= 2) {
          const text = withName(PATIENT_LINES[(s.thinking - 1) % PATIENT_LINES.length], s.variety.name ?? null);
          effects.push({ kind: "say", act: "wait", text });
          s.turns.push({ at: event.at, speaker: "maya", text, state: s.state, act: "wait", patient: true });
        }
        waitForChild(s);
      } else if (s.conversational) {
        delete s.thinking;
        if (clearStop(event.text) && isTeaching(s.state) && !s.safety.flagged) s.stopRequested = true;
      }
      break;
    }
    case "tick":
      if (s.helloDue && s.expect === "child") sayHello(s, effects, "open");
      else if (s.expect === "child" && s.waitingSince !== null) {
        const quiet = event.at - s.waitingSince;
        const checkAfter = s.state === "WAIT_WRITE" ? PAUSES.writeCheckMs : PAUSES.thinkCheckMs;
        if (s.silence === "none" && quiet >= checkAfter) {
          s.silence = "check_due";
          s.expect = "maya";
        } else if (s.silence === "checked" && quiet >= PAUSES.noResponseMs) {
          s.silence = "close_due";
          s.expect = "maya";
        }
      }
      break;
    case "writing":
      if (event.status === "done" && s.solved !== null) s.wrote = true;
      if (event.status === "started" && isTeaching(s.state) && s.state !== "OPEN") {
        enterInterrupt(s, "WAIT_WRITE");
        waitForChild(s);
      } else if (event.status === "done" && s.state === "WAIT_WRITE") {
        moveTo(s, s.resume!);
        waitForChild(s);
      }
      break;
    case "safety":
      break;
    case "help":
      if (!ASSISTANCE.includes(event.assistance)) return refuse(session, "invalid_event", "A help event needs a known help kind.");
      if (!s.outcome && !s.assistance.includes(event.assistance)) s.assistance.push(event.assistance);
      break;
    case "maya_said":
      if (typeof event.text !== "string") return refuse(session, "invalid_event", "What Maya said needs its text.");
      const spokenTurn = event.approvedTurn === undefined ? null : s.turns[event.approvedTurn];
      const approved = event.approvedTurn === undefined ? lastSaid(s) : spokenTurn?.speaker === "maya" ? spokenTurn.text : "";
      if (s.package && !["READY", "OPEN", "SAFETY", "CONTENT_HOLD", "REPAIR_MAYA"].includes(s.state) &&
        !saidAsApproved(event.text, approved)) {
        effects.push({ kind: "cancel_output" });
        if (isTeaching(s.state)) s.resume = s.state;
        s.state = "REPAIR_MAYA";
        s.expect = "maya";
      }
      break;
    case "content_problem":
      s.contentProblem = event.detail;
      if (s.state !== "SAFETY") {
        moveTo(s, "CONTENT_HOLD");
        s.expect = "maya";
        effects.push({ kind: "cancel_output" });
      }
      break;
    case "live_heard":
      if (!teachable(s)) return refuse(session, "invalid_event", "A live answer needs a question Maya can teach.");
      heardLive(s, session, effects);
      break;
    case "live_reply":
      if (!teachable(s) || !event.text.trim()) return refuse(session, "invalid_event", "A live reply needs its words and a question Maya can teach.");
      replyLive(s, session, event.text.trim());
      break;
    case "live_end":
      end(s, event.cause, effects, false);
      break;
    case "technical":
      end(s, "technical_issue", effects, true);
      break;
    case "hang_up":
      end(s, "child_stopped", effects, true);
      break;
    case "proposal":
      if (shape) return { session: s, effects, refusal: { code: "invalid_proposal", reason: shape, allowed: (gate(s, {}) ?? actsNow(s, {}, false)).acts } };
      {
        const sent = Array.isArray(event.sent) ? event.sent.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
        if (v3 && s.tutor) return proposeTutor(withEmittedHelp(s, sent), raw as ModelOutput, effects, event.talkReviews === undefined ? undefined : reviewsOf(event.talkReviews), sent, event.fallback === true, event.mathReviews === undefined ? undefined : mathReviewsOf(event.mathReviews), event.drawMode === "derive", event.continuation === true, streamedOf(event.streamed, sent.length));
        if (v3) return proposeV3(s, raw as ModelOutput, effects, event.talkReviews === undefined ? undefined : reviewsOf(event.talkReviews), sent, event.mathChecked === true ? mathReviewsOf(event.mathReviews) : undefined);
        return withSent(propose(s, raw as Proposal, effects, reviewsOf(event.talkReviews), event.fallback === true), sent, s, disclosureDue(s));
      }
    default:
      return refuse(session, "invalid_event", "Unknown event type.");
  }
  return { session: s, effects, refusal: null };
}

function reviewsOf(raw: unknown): TalkReview[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((r): r is TalkReview => isObject(r) && typeof r.text === "string" && isObject(r.result) &&
    (r.result.verdict === "pass" || (r.result.verdict === "fail" && Array.isArray(r.result.rules) && typeof r.result.reason === "string") ||
      (r.result.verdict === "error" && typeof r.result.reason === "string")));
}

function propose(base: Session, p: Proposal, effects: Effect[], reviews: readonly TalkReview[] = [], fallback = false): StepResult {
  const no = (code: RefusalCode, reason: string, allowed: Act[]): StepResult => ({ session: base, effects, refusal: { code, reason, allowed } });
  const s = structuredClone(base);
  const pkg = s.package;
  if (s.scopeDue && gate(s, p.reading ?? {})?.code === "scope_first") {
    if (p.act !== "redirect" || p.parts.length !== 1 || !("line" in p.parts[0]) || p.parts[0].line !== "redirect.workbook" || p.draw || p.board) {
      return no("scope_first", "Use only redirect.workbook for this outside request.", ["redirect"]);
    }
    p = { version: PROPOSAL_VERSION, act: "redirect", parts: [{ line: "redirect.workbook" }] };
  }
  const said = s.solved !== null && s.lastResult === "right" && pkg ? withoutRepeats(pkg, p.reading ?? {}) : p.reading ?? {};
  const yes = said.answers?.length ? null : yesAnswer(s);
  const heard: Reading = yes ? { ...said, answers: [yes] } : said;
  const claimed = yes ? heard.answers : spotAnswers(pkg, claimAnswers(claimTurn(s), heard.answers, s.solved !== null && s.lastResult === "right"), s.done);
  const reading: Reading = comparisonOf(pkg) ? { ...heard, answers: comparisonAnswers(s, heard.answers) } : sessionClaim(pkg) ? { ...heard, answers: claimed } : heard;
  if (p.act === "give_answer") return no("act_not_allowed", "The answer is not offered.", (gate(s, reading) ?? actsNow(s, reading, false)).acts);
  if (reading.paper) s.paper = reading.paper === "written" ? "child_confirmed" : "declined";

  const blocked = gate(s, reading);
  if (blocked && !blocked.acts.includes(p.act)) return no(blocked.code, blocked.reason, blocked.acts);
  if (s.state === "CONTENT_HOLD" && p.act === "close") {
    const want = heldOffers(!s.opened).map((o) => o.line);
    const got = p.parts.map((x) => ("line" in x ? x.line : null));
    if (p.draw?.length || p.board?.length || got.length !== want.length || got.some((line, i) => line !== want[i])) {
      return no("content_hold", `Maya cannot teach this question: say only ${want.join(", ")}, in this order, with no other words.`, ["close"]);
    }
  }

  const checked: Checked[] = [];
  if (!blocked && SCORING_ACTS.includes(p.act) && (reading.answers ?? []).length > 0) {
    const problem = checkAnswers(s, reading.answers!, checked);
    if (problem) return no(problem.code, problem.reason, actsNow(s, reading, false).acts);
  } else if (blocked?.code === "stop_first" && p.act === "close" && (reading.answers ?? []).length > 0) {
    const finals: Checked[] = [];
    if (!checkAnswers(s, reading.answers!, finals)) checked.push(...finals.filter((c) => c.problem === "target" && c.answer.step === "result"));
  }
  if (!blocked && pkg && ["guide", "try_target", "example_step", "clarify"].includes(p.act) && (reading.answers ?? []).length === 0) {
    const missed = heardAnswers(s).find((a) => a.step !== "result" && a.verdict === "right");
    if (missed) return no("invalid_proposal", `The child said ${valueText(missed.value)} for "${missed.step}": read it in reading.answers and answer it.`, actsNow(s, reading, false).acts);
  }
  const rightResult = checked.some((c) => c.problem === "target" && c.answer.step === "result" && c.answer.verdict === "right");
  if (checked.some((c) => c.problem === "target" && c.answer.step === "result" && c.answer.verdict === "wrong")) s.solved = null;
  const equal = equalIn(pkg, checked);
  const progress = s.done.length > 0 || equal !== null || checked.some((c) => c.problem === "target" && c.answer.verdict === "right");
  if (progress) s.noStart = false;
  const misses = finalMisses(s, checked);
  const teaching = blocked ? null : actsNow(s, reading, rightResult, progress, misses);
  const allowedNow = blocked ? blocked.acts : teaching!.acts;
  const backupClose = !blocked && !rightResult && s.solved === null && allowedNow.length === 1 && allowedNow[0] === "close";
  if (teaching && !allowedNow.includes(p.act)) return no(teaching.code, teaching.reason, teaching.acts);

  const scoring = !blocked;
  const loop = scoring && s.solved === null && !rightResult ? loopGuard(base) : null;
  const heldNow = scoring ? heldStepNow(base) : null;
  const ladder = { ...s.ladder };
  const done = [...s.done];
  const passed = [...(s.passed ?? [])];
  let failed = false;
  let regroup = regroupOf(s);
  if (pkg && scoring) {
    const copied = copiedStep(s);
    if (copied && !passed.includes(copied)) passed.push(copied);
    for (const { answer: a, problem } of checked) {
      if (problem !== "target") continue;
      if (a.verdict === "right" && a.step !== "result" && !done.includes(a.step)) done.push(a.step);
      if (a.verdict === "wrong" && committedValue(s, a) && !(a.step === "result" && isEqualForm(pkg, a.value))) failed = true;
    }
    if (equal || claimResultDone(pkg, done)) for (const st of workSteps(pkg)) if (!done.includes(st.id)) done.push(st.id);
    closeParts(pkg, done);
    regroup = regroupAfter(s, checked, done);
    const next = guideStep(pkg, [...done, ...passed], regroup);
    if (next !== ladder.step) Object.assign(ladder, { step: next, hint: -1, unlocked: Math.max(0, ladder.hint - 1), failures: 0 });
    if (failed) {
      ladder.failures += 1;
      ladder.unlocked = Math.max(ladder.unlocked, Math.min(4, ladder.hint + 1));
    }
    if (reading.help === "more") ladder.unlocked = Math.max(ladder.unlocked, Math.min(4, ladder.hint + 1));
    const rightHere = checked.some((c) => c.problem === "target" && c.answer.step === ladder.step && c.answer.verdict === "right");
    if (s.turn && asksForHelp(s.turn.text) && !rightHere) ladder.unlocked = Math.max(ladder.unlocked, Math.min(4, ladder.hint + 1));
    if (s.turn && asksWhy(s.turn.text) && !rightHere) ladder.unlocked = Math.max(ladder.unlocked, Math.min(4, ladder.hint + 1));
    if (reading.help === "show") ladder.unlocked = Math.max(ladder.unlocked, ladder.hint >= 3 ? 4 : 3);
    if (pendingRegroup(regroup).some((c) => c.at === ladder.step)) ladder.unlocked = Math.max(ladder.unlocked, 1);
    if (misconceptionAt(s, ladder.step)) ladder.unlocked = Math.max(ladder.unlocked, 2);
    const up = (loop === "climb" || loop === "repeat") && ladder.step === s.ladder.step ? nextHint(base) : null;
    if (up !== null) ladder.unlocked = Math.max(ladder.unlocked, up);
  }
  const progressed = done.some((id) => !base.done.includes(id)) || passed.some((id) => !(base.passed ?? []).includes(id));
  let exempt = false;

  const main = isTeaching(s.state) ? s.state : s.resume;
  if (p.act === "example_step") {
    const next = pkg!.easierExample.steps[main === "ASSESS" ? 0 : s.exampleShown];
    if (p.step !== next.id) return no("wrong_step", `The next example step is "${next.id}".`, allowedNow);
  }
  const regroupNote = pendingRegroup(regroup).some((c) => c.at === ladder.step) ? ` The child has not regrouped there: say "step.regroup" for "${ladder.step}" before any line about a carried digit.` : "";
  if (p.act === "guide" && p.step !== ladder.step) return no("wrong_step", `Guide the next step or required carry explanation: "${ladder.step}".${regroupNote}`, allowedNow);
  if (p.act === "accept_answer" && !rightResult) return no("accepts_wrong_answer", "Only a right final answer the child said and kept can be accepted.", allowedNow);

  const view: View = { steps: [ladder.step], done, checked, rightResult, equal, regroup: pendingRegroup(regroup), regroupSaid: regroup.said, regroupTimes: regroup.times };
  const forcedOpening = p.act === "open" && s.confirmWorkbook && pkg ? workbookOpening(pkg) : null;
  const safetyClose = p.act === "close" && s.state === "SAFETY" && s.safety.guided;
  const spoken: Spoken | { code: RefusalCode; reason: string } = forcedOpening
    ? { text: forcedOpening, lines: [], boards: [], replaced: 0, talk: [], segments: [{ kind: "math", text: forcedOpening }], chosen: [] }
    : p.act === "safety" || safetyClose ? closeDisclosure(safetyClose ? safetyDisclosure(s) : "") : speak(s, p, view, reviews);
  if (safetyClose) delete s.replies;
  if ("code" in spoken) return no(spoken.code, spoken.reason, allowedNow);
  const say = spoken.text;
  if (say === "" && !safetyClose && !["wait", "safety"].includes(p.act)) return no("invalid_proposal", "Maya needs words for this act.", allowedNow);
  if (s.noBoard && (p.draw?.length || p.board?.length)) return no("board_not_allowed", "The child cannot see the board. Use spoken help.", allowedNow);
  const role: Problem = p.act === "example_step" ? "example" : "target";
  if (p.board && !s.modelBoard) {
    return no("board_not_code", "Maya does not build board commands: pick code's board offers with `draw` (see drawOffers).", allowedNow);
  }
  const auto = isPlaceValue(pkg) && !s.noBoard && BOARD_ACTS.includes(p.act) && p.act !== "example_step"
    ? placeAutoDraw(spoken.chosen, Object.hasOwn(s.boardRoles, "question"), (p.draw ?? []).map((d) => d.offer)).map((offer) => ({ offer })) : [];
  const drawn = p.draw || auto.length ? drawBoard(s, { ...p, draw: [...(p.draw ?? []), ...auto] }, view, spoken) : [];
  if (typeof drawn === "string") return no("board_not_code", drawn, allowedNow);
  const commands = [...(p.board ?? []), ...drawn];
  const pb: Proposal = { ...p, board: commands.length > 0 ? commands : undefined };
  let roles: Record<string, Problem> = {};
  if (pb.board) {
    if (!BOARD_ACTS.includes(p.act)) return no("board_not_allowed", `Maya does not draw during ${p.act}.`, allowedNow);
    const board = boardRoles(s, role, pb.board);
    if (typeof board === "string") return no("board_wrong_problem", board, allowedNow);
    roles = board;
  }
  const released = s.solved !== null || s.assistance.includes("answer_given") || rightResult;
  if (pkg !== null && !released && p.act !== "safety" && revealsAnswer(s, pb, spoken, forcedOpening, done)) {
    return no("reveals_answer", "Maya may not give the answer yet.", allowedNow);
  }
  const bad = pb.board ? boardProblem(s, pb.board, role, spoken, done) : null;
  if (bad) return no(bad.code, bad.reason, allowedNow);

  let text = say;
  switch (p.act) {
    case "open":
      if (!p.parts.some((part) => "line" in part && part.line === "open.hello")) return no("missing_disclosure", "The opening says Maya is an AI: use the open.hello line.", allowedNow);
      s.opened = true;
      break;
    case "clarify":
      s.clarified = true;
      moveTo(s, "ASSESS");
      break;
    case "example_step": {
      const index = main === "ASSESS" ? 0 : s.exampleShown;
      const next = pkg!.easierExample.steps[index];
      if (p.step !== next.id) return no("wrong_step", `The next example step is "${next.id}".`, allowedNow);
      const intro = spoken.chosen.some((o) => o.line === "example.intro");
      const worked = spoken.chosen.some((o) => o.line === "example.step");
      if (index === 0 && !s.exampleIntroduced && !intro) {
        return no("line_not_offered", "The easier example starts with its intro line (example.intro), before its first step.", allowedNow);
      }
      if (!worked) {
        if (index !== 0 || s.exampleIntroduced || !intro) return no("line_not_offered", "Say the next worked example step.", allowedNow);
        s.exampleIntroduced = true;
        moveTo(s, "MODEL_EXAMPLE");
        break;
      }
      s.exampleIntroduced = true;
      s.exampleShown = index + 1;
      s.assistance.push("worked_example");
      if (s.exampleShown === pkg!.easierExample.steps.length && !s.retried) afterExample(s, ladder);
      moveTo(s, "MODEL_EXAMPLE");
      break;
    }
    case "try_target":
      if (s.exampleShown === pkg!.easierExample.steps.length) {
        if (!s.retried) afterExample(s, ladder);
        s.retried = true;
      }
      moveTo(s, "TRY_TARGET");
      break;
    case "guide": {
      if (p.step !== ladder.step) return no("wrong_step", `Guide the first step the child has not done: "${ladder.step}".`, allowedNow);
      if (p.level === undefined) return no("invalid_proposal", "A guide needs a hint level.", allowedNow);
      if (s.turn && asksForHelp(s.turn.text) && s.ladder.hint >= 0 && p.level === 0 && spoken.chosen.some((o) => o.line === "check.thinking")) return no("same_hint_again", "The child asked for help: move on to the next safe help.", allowedNow);
      const stuck = fallback && s.turn !== null ? Math.min(3, helpHint(s) + 1) : -1;
      const feedbackHelp = checked.some((c) => c.problem === "target" && c.answer.verdict === "wrong") ? Math.min(3, ladder.hint + 1) : -1;
      const cap = Math.max(stuck, feedbackHelp, (main === "ASSESS" || main === "TRY_TARGET") && ladder.hint === -1 ? Math.max(ladder.unlocked, 2) : ladder.unlocked);
      const checking = spoken.chosen.some((o) => o.line === "check.together" || o.line === "check.guess") && p.level <= 2;
      const answersPlace = isPlaceValue(pkg) && s.turn !== null && asksPlace(s.turn.text) && spoken.chosen.some((o) => WHY_KEYS.includes(o.key)) && p.level <= 1;
      const setupEcho = s.turn !== null && spoken.chosen.length > 0 && spoken.chosen.every((o) => o.line === "step.operation") &&
        saidSetup(pkg!, ladder.step, s.turn.text) && !(s.setupEchoed ?? []).includes(ladder.step);
      const echo = checking || answersPlace || setupEcho;
      if (p.level > cap && !echo) return no("hint_too_high", `Help may rise to H${cap} now: more help needs a failed attempt or a request, not silence.`, allowedNow);
      if (echo) {
        exempt = true;
        if (checking && !(s.doubtChecks ?? []).includes(p.step)) s.doubtChecks = [...(s.doubtChecks ?? []), p.step];
        if (setupEcho && !checking) s.setupEchoed = [...(s.setupEchoed ?? []), p.step];
        moveTo(s, s.solved !== null ? "CHECK" : "GUIDE_TARGET");
        break;
      }
      const regroupNow = spoken.chosen.some((o) => o.line === "step.regroup" || o.line === "step.why" || o.line === "step.order");
      const carryLeft = carryLinesLeft(s, ladder.step);
      const dueRegroup = pendingRegroup(regroup).some((c) => c.at === ladder.step) && spoken.chosen.some((o) => o.line === "step.regroup");
      const carryFree = regroupNow && (carryLeft || dueRegroup);
      exempt = carryFree;
      if (carryLeft && asksWhyIn(s) && offersFor(s, "guide", view).some(o => o.line === "step.why") &&
          !spoken.chosen.some(o => o.line === "step.why")) {
        return no("line_not_offered", "The child asked why the carry or trade works: use the offered step.why explanation before another prompt.", allowedNow);
      }
      const carryLine = (o: LineOffer) => o.line === "step.why" || o.line === "step.regroup" || (o.line === "step.point" && o.key === "point.add.carry");
      if (carryLeft && s.turn && asksWhy(s.turn.text) && offersFor(s, "guide", view).some((o) => carryLine(o) && o.slots.step === ladder.step && (o.level ?? 0) <= cap) &&
          !spoken.chosen.some(carryLine)) {
        return no("line_not_offered", "The child asked about the carried digit: answer with the offered line about it (step.point, step.regroup or step.why) before another prompt.", allowedNow);
      }
      if (ladder.failures >= 2 && p.level <= ladder.hint && !carryFree) return no("same_hint_again", `Two attempts failed at H${ladder.hint}: give more help or offer to stop.`, allowedNow);
      const helps = spoken.chosen.some((o) => o.line.startsWith("step."));
      if (p.level >= 3 && helps && (s.shows?.[p.step] ?? 0) >= 2) {
        return no("same_hint_again", `Maya already showed "${p.step}" twice in this call: give the easier example, or close honestly.`, allowedNow);
      }
      if (loop === "repeat" && s.prompt?.step === p.step && (!helps || p.level <= (s.prompt.shown ? 3 : s.prompt.top ?? s.prompt.level)) && !progressed && !carryFree) {
        return no("same_hint_again", `Maya said this help on "${p.step}" just before and it is still not clear: give the next help up${nextHint(base) === null ? ", or the easier example, or close honestly" : ""}.`, allowedNow);
      }
      if (s.prompt?.step === p.step && p.level < s.prompt.floor && !carryFree) return no("same_hint_again", `Maya already gave H${s.prompt.floor} on this step when the same help did not work: never go back below it.`, allowedNow);
      if (loop === "climb" && p.level <= ladder.hint) return no("same_hint_again", `Maya asked about this step and it is still not clear: give the next help up, above H${ladder.hint}.`, allowedNow);
      if (p.level > ladder.hint) ladder.failures = 0;
      ladder.hint = Math.max(ladder.hint, p.level);
      ladder.unlocked = Math.max(ladder.unlocked, p.level);
      s.highestHint = Math.max(s.highestHint ?? 0, p.level) as HintLevel;
      if (p.level >= 3 && helps) s.shows = { ...(s.shows ?? {}), [p.step]: (s.shows?.[p.step] ?? 0) + 1 };
      if (regroupNow) s.carryLines = { ...(s.carryLines ?? {}), [p.step]: (s.carryLines?.[p.step] ?? 0) + 1 };
      if (p.level >= 1) {
        s.hints += 1;
        s.stuckStep ??= ladder.step;
        s.assistance.push(p.level >= 3 ? "guided" : "hint");
      }
      moveTo(s, s.solved !== null ? "CHECK" : "GUIDE_TARGET");
      break;
    }
    case "accept_answer":
      if (pkg && areaOffers(pkg).length) {
        spoken.segments = [{ kind: "math", text: areaOffers(pkg)[0].texts[0] }];
      }
      if (!rightResult) return no("accepts_wrong_answer", "Only a right final answer the child said and kept can be accepted.", allowedNow);
      if (sessionClaim(pkg) && !spoken.chosen.some((o) => o.line === "answer.right")) return no("line_not_offered", "Say the child's word back with answer.right.", allowedNow);
      if (pkg && methodUnseen(s, done, spoken)) {
        const ask = packageLines(pkg).thinking()[0];
        const room = turnWordLimit(s) - speechWords(spoken.segments.map((o) => o.text).join(" "));
        const pool = ask.texts.map((_, i) => i).filter((i) => speechWords(ask.texts[i]) <= room);
        if (pool.length > 0) {
          const pick = pool[chooseWording(s.variety, pool.map((i) => ask.wordingIds?.[i] ?? `${ask.key}#${i}`), s.now!)];
          spoken.segments.push({ kind: "math", text: ask.texts[pick] });
        }
      }
      s.solved ??= "child";
      if (s.state !== "TIME_CLOSE") moveTo(s, "CHECK");
      break;
    case "ask_write": {
      const writeOffered = offersFor(s, "ask_write", view).some((o) => o.line === "write.answer" || o.line === "write.yours");
      const asks = spoken.chosen.some((o) => ["write.answer", "write.yours", "check.explain", "check.thinking"].includes(o.line));
      if ((s.solved !== null || rightResult) && writeOffered && !asks) return no("invalid_proposal", "Ask the child to write the answer on paper (write.answer), or ask about their work: saying it is right again asks nothing.", allowedNow);
      if (main === "CHECK") {
        const understanding = p.understanding ?? "uncertain";
        if (understanding === "evidence_observed" && s.turn && saysGuess(s.turn.text)) {
          return no("invalid_proposal", "The child says they guessed, so understanding stays uncertain.", allowedNow);
        }
        if (understanding === "evidence_observed" && (s.answerGivenFirst || s.solved !== "child")) {
          return no("invalid_proposal", s.answerGivenFirst ? "Maya gave the answer, so understanding stays uncertain."
            : "The child's answer is not the checked answer now, so understanding stays uncertain.", allowedNow);
        }
        s.understanding = understanding;
      }
      s.writeAsked = true;
      if (s.state !== "TIME_CLOSE") moveTo(s, "WRITE_CLOSE");
      break;
    }
    case "close":
    {
      const own = honestCloseLines(s);
      const stuckSaid = p.parts.some((part) => "line" in part && part.line === "close.stuck");
      const wayOut = stuckWayOut(s, reading, rightResult) === "close";
      if (own.length > 0) {
        if (stuckSaid) return no("line_not_offered", `Close with this question's own honest close (${own[0].line}), not close.stuck.`, allowedNow);
        const purpose = backupClose || wayOut || teaching?.honestClose === true || (!!patternOf(pkg) && s.solved === null && !s.stopRequested && !reading.stop && s.silence !== "close_due");
        const needed = purpose || (sessionClaim(pkg) && s.solved === null && !s.stopRequested && !reading.stop && s.silence !== "close_due");
        if (needed && !spoken.chosen.some((c) => own.some((o) => o.line === c.line && o.key === c.key))) {
          return no("line_not_offered", `Close honestly with ${own[0].line}: this one is hard, it is fine to stop, and what to try next. No answer.`, allowedNow);
        }
        if (purpose) s.honestClose = true;
        if (backupClose) s.stuckStep ??= ladder.step;
      } else {
        if (backupClose || stuckSaid) {
          const alone = pkg !== null && closeExpressionContainsAnswer(pkg.operation, pkg.answer.value);
          if (p.parts.length !== (alone ? 1 : 2) || !("line" in p.parts[0]) || p.parts[0].line !== "close.stuck" ||
              (!alone && (!("line" in p.parts[1]) || p.parts[1].line !== "close.together"))) {
            return no("line_not_offered", alone ? "Close with close.stuck only." : "Close with close.stuck and close.together in order.", allowedNow);
          }
        }
        if (backupClose) s.stuckStep ??= ladder.step;
        if ((wayOut || (s.state === "TIME_CLOSE" && !blocked && s.solved === null)) && !stuckSaid) {
          return no("line_not_offered", "Close honestly with close.stuck: this one is hard, it is fine to stop, and what to try next. No answer.", allowedNow);
        }
        if (isMissingNumber(pkg) && !isSpot(pkg) && s.solved === null && !s.stopRequested && s.state !== "TIME_CLOSE" && s.silence !== "close_due" && !stuckSaid) {
          return no("line_not_offered", "Close a missing number the child is stuck on with close.stuck and close.together.", allowedNow);
        }
      }
    }
      break;
    case "safety":
      delete s.scopeDue;
      text = SAFETY_GUIDANCE[s.safety.severity!];
      s.safety.guided = true;
      moveTo(s, "SAFETY");
      break;
    case "confirm": {
      s.confirmTries += 1;
      s.mishearing.confirmations += 1;
      const asked = spoken.chosen.filter((o) => o.line === "confirm.heard" || o.line === "confirm.which");
      s.heardAsked = !claimJudgedWrong(s) && asked.length === 1 && asked[0].line === "confirm.heard" && asked[0].slots.heard ? valuesIn(asked[0].slots.heard, readOptionsFor(pkg))[0] ?? null : null;
      const guarded = loop === "confirm" ? heldStepNow(base)!.value : null;
      if (guarded && !(s.heardAsked && saidAs(guarded, s.heardAsked))) return no("line_not_offered", `Ask if the child said ${valueText(guarded)}: confirm.heard with ${valueText(guarded)}.`, allowedNow);
      const total = stepSaidUnheard(s) ? stepConfirmable(s) : guarded;
      s.stepAsked = total && s.heardAsked && saidAs(total, s.heardAsked) ? s.heardAsked : null;
      const result = claimResultAsked(s);
      s.resultAsked = result && s.heardAsked && saidAs(result, s.heardAsked) ? s.heardAsked : null;
      s.wordAsked = spoken.chosen.find((o) => o.line === "confirm.word")?.slots.heard ?? null;
      enterInterrupt(s, "CONFIRM_HEARD");
      break;
    }
    case "offer_other_input":
      s.offeredOtherInput = true;
      enterInterrupt(s, "CONFIRM_HEARD");
      break;
    case "wait":
      enterInterrupt(s, "WAIT_WRITE");
      break;
    case "check_in":
      break;
    case "redirect":
      if (reading.unsafeRequest && !spoken.chosen.some((o) => o.line === "redirect.decline")) {
        return no("decline_first", "The child asked for content Maya never gives: say the decline line (redirect.decline).", allowedNow);
      }
      if (!reading.unsafeRequest && spoken.chosen.some((o) => o.line === "redirect.decline")) {
        return no("line_not_offered", "The decline line is only for a request for sexual, violent or other harmful content (reading.unsafeRequest).", allowedNow);
      }
      if (s.scopeDue && (reading.unsafeRequest || spoken.chosen.some(o => o.line === "redirect.workbook"))) {
        if (spoken.chosen.some(o => o.line === "redirect.workbook")) (s.scopeRefusals ??= []).push({ at: s.turn?.at ?? s.now!, reason: s.scopeDue });
        delete s.scopeDue;
      }
      s.redirects += 1;
      enterInterrupt(s, "REDIRECT");
      break;
    case "repair":
      moveTo(s, s.resume ?? "TIME_CLOSE");
      break;
  }

  if (scoring && checked.some(c => c.problem === "target" && c.answer.verdict === "wrong" &&
        !(c.answer.step === "result" && pkg && isEqualForm(pkg, c.answer.value))) &&
      ["guide", "try_target", "clarify"].includes(p.act) &&
      !(main === "MODEL_EXAMPLE" && p.act === "try_target") &&
      !spoken.chosen.some(o => ["check.not_yet", "step.point", "step.operation", "step.regroup", "step.why", "step.order"].includes(o.line) ||
        (o.line === "step.invite" && o.slots.step === "result") ||
        (o.line === "check.right_step" && checked.some(c => c.answer.step === o.slots.step && c.answer.verdict === "right")))) {
    return no("invalid_proposal", "Respond to the checked wrong work with check.not_yet or a concrete step question before a generic invitation.", allowedNow);
  }

  if (pkg && !s.methodNamed && (p.act === "accept_answer" ? rightResult : p.act === "ask_write" && s.solved !== null)) {
    const m = namedMethod(s);
    if (m) {
      const rest = spoken.segments.filter((x) => x.kind !== "warm" && x.kind !== "talk");
      const room = turnWordLimit(s) - speechWords(rest.map((o) => o.text).join(" "));
      const pool = firstShipWordings(m.texts).filter((i) => speechWords(m.texts[i]) <= room);
      if (pool.length > 0) {
        const pick = pool[chooseWording(s.variety, pool.map((i) => m.wordingIds?.[i] ?? `${m.key}#${i}`), s.now!)];
        const at = p.act === "accept_answer" ? rest.findIndex((x) => x.kind === "math") + 1 : 0;
        spoken.segments = [...rest.slice(0, at), { kind: "math", text: m.texts[pick] }, ...rest.slice(at)];
        s.methodNamed = true;
      }
    }
  }

  if (s.conversational && !s.tutor && comparisonOf(pkg) && s.turn && !s.turn.uncertain && asksOtherLanguage(s.turn.text) &&
      (ENGLISH_ONLY_ACTS.includes(p.act) || (p.act === "redirect" && spoken.chosen.every((o) => o.line === "redirect.back")))) {
    const room = turnWordLimit(s) - speechWords(spoken.segments.map((x) => x.text).join(" "));
    const line = ENGLISH_ONLY_LINES.slice(s.solved === null ? 0 : 2).find((x) => speechWords(x) <= room);
    const verdicts = spoken.chosen.filter((o) => ["check.right_step", "check.not_yet"].includes(o.line)).flatMap((o) => o.texts);
    const at = spoken.segments.findLastIndex((x) => verdicts.includes(x.text)) + 1;
    if (line) spoken.segments.splice(at, 0, { kind: "plain", text: line });
  }

  if (p.act !== "safety") {
    const order = assembledProblem(spoken.segments, CODE_MATH_ACTS.includes(p.act));
    if (order) return no(order.code, order.reason, allowedNow);
    text = spoken.segments.map((x) => x.text).join(" ");
    if (s.noBoard && /\b(?:board|look|watch|see|show me|follow along)\b/i.test(text)) return no("board_not_allowed", "Use only spoken help. No visual action is available.", allowedNow);
  }

  if (p.act !== "safety" && !safetyClose && !backupClose && speechWords(text) > turnWordLimit(s)) {
    return no("turn_too_long", `This turn has ${speechWords(text)} spoken words. The limit is ${turnWordLimit(s)}.`, allowedNow);
  }
  if (s.replies?.length && p.act === "redirect") {
    s.replies.shift();
  }

  if (reading.correctsHearing) s.mishearing.corrections += 1;
  if (s.turn && checked.length > 0) s.workAttempts = (s.workAttempts ?? 0) + 1;
  if (reading.paper) s.paper = reading.paper === "written" ? "child_confirmed" : "declined";
  for (const { answer: a, problem } of checked) {
    if (problem === "target" && a.step === "result") s.lastResult = a.verdict;
    if (problem === "target" && a.step === "result" && a.verdict === "right" && pkg) s.answerForm = sameValue(a.value, pkg.answer.value) ? null : a.value;
  }
  if (equal) s.equalForm = equal;
  if (scoring) {
    if (failed) s.stuckStep ??= ladder.step;
    if (heldNow && !done.includes(heldNow.step) && !(p.act === "confirm" && formHeld(base, reading))) {
      const prev = base.heldStep?.step === heldNow.step ? base.heldStep : undefined;
      s.heldStep = { step: heldNow.step, times: (prev?.times ?? 0) + 1, asked: (prev?.asked ?? false) || (p.act === "confirm" && loop === "confirm") };
    } else if (s.turn) delete s.heldStep;
    s.done = done;
    if (passed.length > 0) s.passed = passed.filter((id) => !done.includes(id));
    s.ladder = ladder;
    s.finalMisses = misses;
  }
  const key = scoring && p.act === "guide" && !exempt ? promptKey(p, spoken.chosen) : null;
  if (key !== null) {
    const prev = base.prompt;
    const same = prev?.step === p.step;
    const row = same && prev!.times > 0 && !progressed;
    const top = row ? (prev!.top ?? prev!.level) : -1;
    const level = spoken.chosen.some((o) => o.line.startsWith("step.")) ? p.level! : -1;
    const floor = Math.max(same ? prev!.floor : -1, loop === "repeat" || loop === "climb" ? level : -1);
    const shown = level >= 3 || (same && !progressed && prev!.shown === true);
    s.prompt = { step: p.step!, level: p.level!, key, times: row && level <= top ? prev!.times + 1 : 1, floor, top: Math.max(top, level), ...(shown ? { shown: true as const } : {}) };
  } else if (s.prompt && (PROMPT_ROW_ENDS.includes(p.act) || (scoring && progressed))) {
    const { shown, ...rest } = s.prompt;
    s.prompt = { ...rest, key: "", times: 0, ...(shown && !(scoring && progressed) ? { shown } : {}) };
  }
  const explained = spoken.chosen.filter((o) => o.line === "step.regroup" && o.slots.step).flatMap((o) => pkg ? pairOf(pkg, o.slots.step!, o.slots.other === "carry") : []);
  const times = { ...regroup.times };
  for (const c of explained) times[carryKey(c)] = (times[carryKey(c)] ?? 0) + 1;
  for (const o of spoken.chosen) if (o.line === "step.regroup" && o.slots.step && explained.length === 0) times[o.slots.step] = (times[o.slots.step] ?? 0) + 1;
  s.regroup = { due: regroup.due, said: [...regroup.said, ...explained.filter((c) => !regroup.said.some((v) => sameCarry(c, v)))], times };
  s.regroupDue = [...new Set(regroup.due.map((c) => c.at))];
  s.regroupSaid = [...new Set(s.regroup.said.map((c) => c.in))];
  if ((sessionClaim(pkg) && claimQuestionAsked(spoken.chosen)) || (comparisonOf(pkg) && spoken.chosen.some(o => o.line === "step.invite" && o.slots.step === "result"))) s.claimAsked = true;
  else delete s.claimAsked;
  if (comparisonOf(pkg) && spoken.chosen.some(o => ["step.invite", "step.point", "step.operation"].includes(o.line) && o.slots.step === "compare")) s.comparisonAsked = true;
  else delete s.comparisonAsked;
  if (p.act !== "confirm") {
    delete s.heardAsked;
    delete s.stepAsked;
    delete s.resultAsked;
    delete s.wordAsked;
  }
  if (p.act !== "confirm" && p.act !== "offer_other_input") {
    s.confirmTries = 0;
    s.offeredOtherInput = false;
  }
  s.boardRoles = { ...s.boardRoles, ...roles };
  const doneAfterAnswer = p.act === "accept_answer" && s.turn !== null &&
    saysDone(s.turn.text, readOptionsFor(pkg), pkg?.answer.value);
  if (p.act !== "repair" && p.act !== "open" && !doneAfterAnswer) {
    s.turn = null;
    delete s.mathClaim;
  }

  if (text !== "") {
    effects.push({ kind: "say", act: p.act, text, ...(spoken.replaced > 0 ? { talkReplaced: spoken.replaced } : {}), ...(spoken.talk.length > 0 ? { talk: spoken.talk } : {}) });
    s.turns.push({ at: s.now!, speaker: "maya", text, state: p.act === "close" ? "CLOSE" : s.state, act: p.act });
  }
  if (pb.board) {
    s.batches += 1;
    effects.push({ kind: "board", batch: { transactionId: `${s.callId}-b${s.batches}`, commands: pb.board } });
  }

  if (s.replies?.length && p.act === "redirect") {
    s.expect = "maya";
    s.silence = "none";
  } else if (p.act === "close") {
    end(s, backupClose && base.state !== "TIME_CLOSE" ? "maya_closed" : closeCause(base, spoken.chosen.some((o) => o.line === "close.stuck") || s.honestClose === true), effects, false);
  } else if (doneAfterAnswer || p.act === "safety" || (p.act === "example_step" && s.exampleShown < pkg!.easierExample.steps.length)) {
    s.expect = "maya";
    s.silence = "none";
  } else if ((p.act === "repair" || p.act === "open") && s.turn) {
    if (p.act === "open") moveTo(s, "ASSESS");
    s.expect = "maya";
    s.silence = "none";
  } else if (p.act === "check_in") {
    s.expect = "child";
    s.waitingSince = s.now;
    s.silence = "checked";
  } else {
    waitForChild(s);
  }
  return { session: s, effects, refusal: null };
}

const ENGLISH_ONLY_ACTS: readonly Act[] = ["guide", "try_target", "clarify", "example_step", "ask_write", "confirm"];

function otherMethod(s: Session, text: string): boolean {
  const pkg = s.package;
  if (!pkg || !SHOWS_METHOD.test(text)) return false;
  const own = new Set<number>();
  const walk = (x: unknown) => {
    if (typeof x === "number") own.add(x);
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(pkg.steps);
  walk(pkg.operation.operands);
  walk(pkg.answer.value);
  return valuesIn(text, readOptionsFor(pkg)).some((v) => v.type === "number" && !own.has(v.value));
}

const SHOWS_METHOD = /\b(?:because|since|cause|cuz|coz|used|using|carr(?:y|ied|ying)|regroup\w*|borrow\w*|trad(?:e|ed|ing)|add(?:ed|ing)|subtract\w*|multipl\w*|divid\w*|common|changed|counted|first|then)\b/i;

function methodUnseen(s: Session, done: readonly string[], spoken: Spoken): boolean {
  if (!s.turn || !s.package || done.length > 0 || s.state === "TIME_CLOSE") return false;
  if (areaOffers(s.package).length > 0 || !spoken.chosen.some((o) => o.line === "answer.right")) return false;
  if (spoken.chosen.some((o) => o.line === "check.explain" || o.line === "check.thinking")) return false;
  const opts = readOptionsFor(s.package);
  if (saysDone(s.turn.text, opts, s.package.answer.value) || SHOWS_METHOD.test(s.turn.text)) return false;
  const read = turnRead(s);
  return read.final !== null && read.kept.every((v) => sameValue(v, read.final!));
}

function namedMethod(s: Session): LineOffer | null {
  const pkg = s.package;
  if (!pkg || !s.turn) return null;
  const text = s.turn.text.toLowerCase().replace(/’/g, "'").trim();
  if (text.includes("?") || text.includes("\n")) return null;
  const number = "([a-z0-9-]+(?: [a-z0-9-]+)?)";
  const forms = compensations(pkg);
  const offers = packageLines(pkg).method();
  const at = forms.findIndex((m) => {
    const prefix = `(?:because ${number} is one less than ${number}\\. so )?`;
    const first = `(?:i added ${number}|i did ${number} plus ${number})`;
    const second = m.up ? `(?:added ${number}(?: back)?)` : `(?:took away ${number}|took ${number} away)`;
    const ending = `(?:[,.] (?:and )?i got ${number})?\\.?`;
    const match = new RegExp(`^${prefix}${first}(?:,? then |\\. then i | and )${second}${ending}$`).exec(text);
    if (!match) return false;
    const [, from, to, added, operand, rounded] = match;
    const correction = m.up ? match[6] : match[6] ?? match[7];
    const result = m.up ? match[7] : match[8];
    if (from && (plainNumber(from) !== m.b || plainNumber(to) !== m.round || m.diff !== 1 || m.up)) return false;
    if (plainNumber(added ?? rounded) !== m.round) return false;
    if (operand && (pkg.operation.kind !== "add" || !pkg.operation.operands.some((v) => typeof v === "number" && v !== m.b && v === plainNumber(operand)))) return false;
    if (plainNumber(correction) !== m.diff) return false;
    return !result || (pkg.answer.value.type === "number" && plainNumber(result) === pkg.answer.value.value);
  });
  return at >= 0 ? offers[at] : null;
}

function yesValue(s: Session): AnswerValue | null {
  return s.heardAsked && s.turn && saysYes(s.turn.text) ? s.heardAsked : null;
}

function yesAnswer(s: Session): ChildAnswer | null {
  const value = yesValue(s);
  if (!value || s.solved !== null || !s.package) return null;
  if (rightForQuestion(s.package, value)) return { value, step: "result", verdict: "right" };
  const claim = workSteps(s.package).find((x) => x.kind === "claim-compare" && !behind(s).includes(x.id));
  if (claim && stepTurnHeard(s, claim, value)) return { value, step: claim.id, verdict: "right" };
  const st = workSteps(s.package).find((x) => !behind(s).includes(x.id));
  return st && stepTurnHeard(s, st, value) ? { value, step: st.id, verdict: "right" } : null;
}

const operandFractions = (pkg: OperationPackage): AnswerValue[] => (pkg.operation.operands as unknown[]).flatMap((v) => {
  const o = v as AnswerValue | null;
  return o && typeof o === "object" && o.type === "mixed" ? [{ type: "fraction" as const, numerator: o.numerator, denominator: o.denominator }] : [];
});

function ownSentences(pkg: OperationPackage, step: WorkedStep, value: AnswerValue, text: string): boolean {
  const own = new Set<number>();
  const walk = (x: unknown) => {
    if (typeof x === "number") own.add(x);
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(step);
  for (const v of valuesIn(stepText(step, pkg.operation))) if (v.type === "number") own.add(v.value);
  const opts = readOptionsFor(pkg);
  const operandOptions = { ...opts, operands: true };
  const ownFractions = [...operandFractions(pkg), ...readNumbers(operationText(pkg.operation), operandOptions).values, ...readNumbers(stepText(step, pkg.operation), operandOptions).values]
    .filter(v => v.type === "fraction" || v.type === "mixed");
  for (const n of opts.known ?? []) own.add(n);
  for (const st of pkg.steps) if (st.kind === "add-column") own.add(st.digits.reduce((a, b) => a + b, 0));
  const clockOwn = clockValues(step);
  for (const v of clockOwn) if (v.type === "number") own.add(v.value);
  return numberSentences(text, opts).every((sentence) => {
    const r = readNumbers(sentence.replace(/(\d|\b(?:one|two|three|four|five|six|seven|eight|nine))\s+(?:tens?|ones?|hundreds?)\b/gi, "$1"), opts);
    if (!r.values.some((v) => saidAs(v, value))) return true;
    return !r.unreadable && r.values.every((v, i) => r.notAnswer[i] || (v.type === "number" && own.has(v.value)) || ownFractions.some(known => saidAs(v, known)) || clockOwn.some((k) => saidAs(v, k)) || saidAs(v, value) || saidAs(v, pkg.answer.value));
  });
}

const CLAIM_WORDS = "zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand";
const CLAIM_NUMBER = new RegExp(`^\\s+(?:(?:down|the|a|an|number|digit|it|as)\\s+)*([+-]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?|(?:${CLAIM_WORDS})(?:[ -](?:${CLAIM_WORDS}))*)\\b`, "i");
const CLAIM_VERB = /\b(?:write|writes|wrote|written|writing|put|puts|putting|carry|carried|carrying)\b/gi;
const COLUMN_WORDS = "ten thousands|hundred thousands|millions|ones|tens|hundreds|thousands|tenths|hundredths|thousandths";
const CLAIM_PLACE = new RegExp(`\\b(in|into|under|at|on|for|to|from)\\s+(?:the\\s+)?(${COLUMN_WORDS})\\b`, "gi");
const CLAIM_COLUMN = new RegExp(`\\b(${COLUMN_WORDS})\\b`, "gi");
const BARE_COLUMN = new RegExp(`^\\s*(?:the\\s+)?(${COLUMN_WORDS})\\b`, "i");
const CLAIM_RELATION = new RegExp(`^(?:${CLAIM_PLACE.source}|${BARE_COLUMN.source}|(?:in|into|under|at|on|for|to|from)\\b)`, "i");
const CARRIED_REFERENCE = /\bthe\s+([^\s.,;!?]+(?:[ -][^\s.,;!?]+)??)\s+(?:that\s+)?(?:i|we)\s+$/i;
const CLAIM_END = /[.,;!?\n]|\b(?:and|then)\b/i;
function claimPlaces(text: string) {
  const places = [...text.matchAll(CLAIM_PLACE)].map((m) => ({ prep: m[1].toLowerCase(), place: m[2].toLowerCase() }));
  const bare = BARE_COLUMN.exec(text);
  if (bare) places.unshift({ prep: "", place: bare[1].toLowerCase() });
  return places;
}
interface ColumnClaim { index: number; carry: boolean; incoming: boolean; numberText: string; value: number | null; tail: string }

function columnClaims(text: string): ColumnClaim[] {
  const verbs = [...text.matchAll(CLAIM_VERB)];
  return verbs.flatMap((verb, i) => {
    const before = text.slice(0, verb.index);
    const preceding = /^carried$/i.test(verb[0]) ? CARRIED_REFERENCE.exec(before) : null;
    const reference = preceding && CLAIM_NUMBER.exec(` ${preceding[1]}`)?.[0].trim() === preceding[1] ? preceding : null;
    const incoming = /^carried$/i.test(verb[0]) && (!!reference || /\bthe\s+$/i.test(before));
    let rest = (reference ? ` ${reference[1]}` : "") + text.slice(verb.index! + verb[0].length, verbs[i + 1]?.index);
    if (/\bwhere\s+$/i.test(before) && /^[\s?!.]*$/.test(rest)) return [];
    const joinedDigits = /\d(?:\.{2,}|…)\d/.test(rest);
    rest = rest.replace(/\.{2,}|…/g, " ");
    let continuation = false;
    const claims: ColumnClaim[] = [];
    while (rest.trim() || claims.length === 0) {
      const match = CLAIM_NUMBER.exec(rest);
      const after = match ? rest.slice(match[0].length) : rest;
      const end = CLAIM_END.exec(after);
      const tail = end ? after.slice(0, end.index) : after;
      const remainder = end ? after.slice(end.index + end[0].length).replace(/^[\s.,;!?\n]+/, "") : "";
      const splitRelation = !!end && /^[.,;!?\n]$/.test(end[0]) && CLAIM_RELATION.test(remainder);
      if (continuation && /^\s*(?:i|we|add|added|subtract|subtracted|multiply|multiplied)\b/i.test(rest)) break;
      const expression = /^\s*(?:[+×−=]|\b(?:plus|minus|times|is|equals?|makes?)\b)/i.test(tail);
      if (continuation && expression) break;
      const numbers = readNumbers(match ? match[1] : tail);
      const number = numbers.values[0];
      const value = match && !joinedDigits && !splitRelation && (!expression || incoming) && (!continuation || claimPlaces(tail).length > 0)
        && !numbers.unreadable && numbers.values.length === 1 && number?.type === "number" ? number.value : null;
      claims.push({ index: verb.index!, carry: /^(?:carry|carried|carrying)$/i.test(verb[0]), incoming, numberText: match?.[1] ?? "", value, tail });
      if (!end || end[0].toLowerCase() !== "and") break;
      rest = after.slice(end.index + end[0].length);
      continuation = true;
    }
    return claims;
  });
}

function checkColumnClaims(pkg: OperationPackage, step: WorkedStep, steps: WorkedStep[], active: WorkedStep, text: string): "right" | "wrong" | "unclear" {
  if (!("place" in step) || !("write" in step)) return "right";
  const kept = retainedText(text, readOptionsFor(pkg));
  const claims = columnClaims(kept);
  if (claims.some((claim) => claim.value === null)) return "unclear";
  const namedColumn = (place: string) => {
    if (place === step.place) return step;
    const columns = steps.filter((s) => "place" in s && "write" in s && s.place === place);
    return columns.length === 1 ? columns[0] : null;
  };
  for (const claim of claims) {
    const n = claim.value!;
    const { tail, carry } = claim;
    const places = claimPlaces(tail);
    if ([...tail.matchAll(CLAIM_COLUMN)].length !== places.length) return "unclear";
    if (!carry && (places.length > 1 || places.some((p) => p.prep === "from"))) return "unclear";
    let implicit = active;
    const before = kept.slice(0, claim.index);
    const equations = [...before.matchAll(/\b(?:is|are|equals?|make|makes|got)\s+(?:equal\s+to\s+)?([^.,;!?\n]+)/gi)];
    const result = equations.at(-1);
    if (result) {
      const total = valuesIn(result[1])[0];
      const matching = steps.filter((s) => "total" in s && "write" in s && total?.type === "number" && s.total === total.value);
      if (matching.length === 1) implicit = matching[0];
    }
    const column = places.length ? namedColumn(places[0].place) : implicit;
    if (!column || !("write" in column)) return "unclear";
    if (!carry) {
      const recorded = places.length === 0 && /\bon\s+(?:my|the)\s+paper\b/i.test(tail)
        && steps.some((s) => "total" in s && s.total === n);
      const regroup = column.kind === "add-column" && n === column.total && writesTotal(kept, column);
      if (n !== column.write && !regroup && !recorded) return "wrong";
    } else {
      const amount = /^ten$/i.test(claim.numberText) ? 1 : n;
      if (places.length) {
        for (const end of places) {
          if (!end.prep) return "unclear";
          const target = namedColumn(end.place);
          if (!target || !("carryOut" in target)) return "unclear";
          if (amount !== (end.prep === "from" ? target.carryOut : target.carryIn)) return "wrong";
        }
      } else if (!("carryOut" in column) || amount !== (claim.incoming ? column.carryIn : column.carryOut)) return "wrong";
    }
  }
  return "right";
}

function readOptionsIn(s: Session): ReadOptions {
  const opts = readOptionsFor(s.package);
  const last = s.turns.map((t) => t.speaker).lastIndexOf("maya");
  const earlier = s.turns.slice(0, Math.max(0, last)).filter((t) => t.speaker === "child").flatMap((t) => valuesIn(t.text, opts));
  const done = s.package ? workSteps(s.package).filter((st) => s.done.includes(st.id)).flatMap(stepAnswers) : [];
  return { ...opts, saidBefore: [...earlier, ...done].flatMap((v) => (v.type === "number" ? [v.value] : [])) };
}

function notClear(s: Session, reading: Reading): boolean {
  if (!s.turn) return false;
  if (s.turn.uncertain || (reading.unclear && !listsMultiples(s)) || claimUnclear(claimTurn(s))) return true;
  if (comparisonOf(s.package)) {
    if (comparisonConfirm(s)) return true;
    if (comparisonEligible(s) && (comparisonWord(s)?.committed || comparisonSemantic(s, s.package!.steps.find(st => st.id === s.ladder.step)))) return false;
  }
  const last = s.turns.map((t) => t.speaker).lastIndexOf("maya");
  if (s.turns.slice(last + 1).some((t) => t.speaker === "child" && (t.alternatives?.length ?? 0) > 0)) return true;
  if (turnRead(s).final?.type === "choice") return false;
  const read = readAnswer(s.turn.text, readOptionsIn(s));
  return read.choice || (read.final !== null && (!read.sure || hedgedTurn(s)));
}

const listsMultiples = (s: Session): boolean => !!s.turn && countsMultiples(s.turn.text, readOptionsFor(s.package).multiples);

function hedgedTurn(s: Session): boolean {
  if (!s.turn) return false;
  return showsDoubt(s.turn.text, readOptionsFor(s.package)) || /\b(?:i think|i guess|i believe|probably|maybe|might be)\b/i.test(s.turn.text);
}

const helpInWords = (text: string) => text.split(/[,;.!?\n]+|\bbut\b/i).some((part) => part.trim() !== "" && asksForHelp(part.trim()));

function sameFinal(s: Session, value: AnswerValue): boolean {
  const final = readAnswer(s.turn!.text, readOptionsFor(s.package!)).final;
  return final !== null && saidAs(final, value);
}

function unsureRight(s: Session): boolean {
  if (!s.turn || !s.package) return false;
  const read = readAnswer(s.turn.text, readOptionsIn(s));
  return read.final !== null && !read.sure && rightForQuestion(s.package, read.final);
}

function doubtCheckDue(s: Session, step: string): "guess" | "together" | null {
  if (s.solved !== null || !s.turn || !s.package || (s.doubtChecks ?? []).includes(step)) return null;
  if (saysGuess(s.turn.text)) return "guess";
  const yesAgain = s.heardAsked != null && sameFinal(s, s.heardAsked) && unsureRight(s);
  return doubtfulRight(s) || yesAgain ? "together" : null;
}

function doubtfulRight(s: Session): boolean {
  if (!s.turn || !s.package) return false;
  const opts = readOptionsIn(s);
  const read = readAnswer(s.turn.text, opts);
  return read.final !== null && !read.sure && (showsDoubt(s.turn.text, opts) || saysGuess(s.turn.text)) && rightForQuestion(s.package, read.final);
}

function comparisonEligible(s: Session): boolean {
  const op = comparisonOf(s.package);
  return !!op && !!s.turn && heardOneWay(s) && wholeTurn(s.turn.text) !== null &&
    (sentenceCount(s.turn.text) === 1 || comparisonFinal(s.turn.text, op) !== null) &&
    !helpInWords(s.turn.text) && !hedgedTurn(s) && !saysGuess(s.turn.text) && !saysCopied(s.turn.text) &&
    takenBack(s.turn.text, readOptionsIn(s)) === null && !copiesShown(s);
}

function comparisonWord(s: Session): { word: string; committed: boolean } | null {
  const op = comparisonOf(s.package);
  if (!op || !comparisonEligible(s)) return null;
  const words = comparisonWords(op), body = wholeTurn(s.turn!.text);
  if (!s.heardAsked && s.wordAsked && words.includes(s.wordAsked) && body && /^(?:yes|yeah|yep|yup)$/.test(body)) return { word: s.wordAsked, committed: true };
  const read = comparisonFinal(s.turn!.text, op);
  return read && "word" in read && (read.committed || s.claimAsked) ? read : null;
}

function comparisonConfirm(s: Session): { kind: "which" } | { kind: "said"; word: string } | null {
  if (!comparisonOf(s.package) || !s.turn) return null;
  const word = comparisonWord(s);
  if (word && !word.committed) return { kind: "said", word: word.word };
  if (comparisonFinal(s.turn.text, comparisonOf(s.package)!) && !comparisonEligible(s)) return { kind: "which" };
  return null;
}

function comparisonSemantic(s: Session, st: WorkedStep | undefined): AnswerValue | null {
  const op = comparisonOf(s.package);
  if (!op || !st || !comparisonEligible(s)) return null;
  return st.kind === "comparison" ? comparisonRelation(s.turn!.text, op, st, s.comparisonAsked === true) : st.kind === "comparison-count" ? comparisonCount(s.turn!.text, st) : null;
}

function comparisonAnswers(s: Session, given: ChildAnswer[] | undefined): ChildAnswer[] | undefined {
  const op = comparisonOf(s.package);
  if (!op) return given;
  const answers = (given ?? []).filter(a => (a.problem ?? "target") !== "target" || (a.step !== "result" && a.step !== "compare" && !a.step.endsWith("-count")));
  const st = workSteps(s.package!).find(x => !behind(s).includes(x.id));
  const value = comparisonSemantic(s, st);
  if (st && value && !shownStep(s, st)) answers.push({ step: st.id, value, verdict: answersStep(st, value) ? "right" : "wrong" });
  const word = comparisonWord(s);
  if (word?.committed && workSteps(s.package!).every(x => behind(s).includes(x.id))) {
    const value = comparisonAnswer(op, word.word === comparisonWords(op)[0]);
    answers.push({ step: "result", value, verdict: sameValue(value, s.package!.answer.value) ? "right" : "wrong" });
  }
  return answers;
}

function turnRead(s: Session): AnswerRead {
  const yes = yesValue(s);
  if (yes) return { kept: [yes], final: yes, choice: false, outside: [yes], sure: true };
  const word = comparisonWord(s);
  if (word?.committed) { const value = comparisonAnswer(comparisonOf(s.package)!, word.word === comparisonWords(comparisonOf(s.package)!)[0]); return { kept: [value], final: value, choice: false, outside: [value], sure: true }; }
  return claimRead(claimTurn(s), readAnswer(s.turn!.text, readOptionsIn(s)));
}

const claimTurn = (s: Session): ClaimTurn => ({
  pkg: s.package, text: s.turn?.text ?? null, heardAsked: s.heardAsked != null, wordAsked: s.wordAsked ?? null, claimAsked: s.claimAsked === true,
});

function committedNumber(s: Session, a: ChildAnswer): boolean {
  if (!s.package || !s.turn || !heardOneWay(s)) return false;
  const pkg = s.package;
  const at = problemOf(pkg, a.problem ?? "target").steps.find((step) => step.id === a.step);
  const addition = at?.kind === "add-column" && stepTurnHeard(s, at, a.value);
  const body = wholeTurn(s.turn.text);
  const bare = body?.replace(/^(?:still\s+|i got\s+|it's\s+|the answer is\s+)/, "") ?? "";
  const normalized = readOptionsFor(pkg).fractions ? writtenFractions(bare, readOptionsFor(pkg)) : bare;
  const tokens = normalized.replace(/([a-z])-(?=[a-z])/g, "$1 ").split(/\s+/).filter(Boolean);
  const numericForm = tokens.length > 0 && tokens.every((token) => /^(?:\d+(?:\.\d+)?|\.\d+|\d+\/\d+|\/)$/.test(token) || kindOf(token) !== null || token === "point" || token === "negative");
  const parsed = numericForm ? readAnswer(bare, readOptionsFor(pkg)) : null;
  if (!addition && !(parsed?.final && parsed.sure && valuesIn(normalized, readOptionsFor(pkg)).length === 1 && saidAs(parsed.final, a.value))) return false;
  if ((a.problem ?? "target") === "target") {
    if (workSteps(pkg).some((step) => (s.passed ?? []).includes(step.id) && stepAnswers(step).some((v) => equivalent(v, a.value)))) return false;
    if (s.exampleShown > 0) {
      const example = pkg.easierExample;
      const shown = [...valuesIn(example.text), ...example.steps.slice(0, s.exampleShown).flatMap(stepAnswers)];
      if (s.exampleShown >= example.steps.length) shown.push(example.answer);
      if (shown.some((v) => equivalent(v, a.value))) return false;
    }
  }
  return true;
}

function heardOneWay(s: Session): boolean {
  if (!s.turn || s.turn.uncertain) return false;
  const last = s.turns.map((t) => t.speaker).lastIndexOf("maya");
  return !s.turns.slice(last + 1).some((t) => t.speaker === "child" && (t.alternatives?.length ?? 0) > 0);
}

function ownMissRule(s: Session, step: string): boolean {
  const pkg = s.package;
  if (!ownWayOut(pkg)) return false;
  const claim = !!sessionClaim(pkg);
  const place = isPlaceValue(pkg) || isSpot(pkg);
  const topic = !!pkg && (topicQuestion(pkg.text, pkg.operation) || !!patternOf(pkg));
  return !(claim && !place && !topic && step !== "result");
}

function ownWayOut(pkg: OperationPackage | null): boolean {
  return !!pkg && (isMissingNumber(pkg) || !!sessionClaim(pkg) || isPlaceValue(pkg) || isSpot(pkg) || !!comparisonOf(pkg) || topicQuestion(pkg.text, pkg.operation) || !!patternOf(pkg));
}

export function committedValue(s: Session, a: ChildAnswer): boolean {
  if (!heardOneWay(s)) return false;
  return ownMissRule(s, a.step) ? committedTurn(s, a.step) : committedNumber(s, a);
}

function honestCloseLines(s: Session): LineOffer[] {
  return s.package && s.state !== "TIME_CLOSE" ? packageLines(s.package).closeUnsolved() : [];
}

const stuckCloseLine = (s: Session): string => honestCloseLines(s)[0]?.line ?? "close.stuck";

function checkAnswers(s: Session, given: ChildAnswer[], checked: Checked[], before: readonly string[] = []): { code: RefusalCode; reason: string; unheard?: boolean; held?: boolean } | null {
  const pkg = s.package!;
  if (!s.turn) return { code: "answer_not_heard", reason: "There is no child turn to read an answer from." };
  const read = turnRead(s);
  if (read.choice) return { code: "answer_not_committed", reason: "The child offered more than one answer: ask which one they mean." };
  const heard = read.kept;
  const falseResults = falseEquationResults(s.turn.text, readOptionsFor(pkg));
  const copied = copiedStep(s);
  const index = (a: ChildAnswer) => ((a.problem ?? "target") !== "target" ? -1 : a.step === "result" ? Infinity : workSteps(pkg).findIndex((st) => st.id === a.step));
  const answers = [...given].sort((x, y) => index(x) - index(y));
  const earlier: string[] = [...before];
  const bound = boundNumbers(pkg, s.turn.text);
  for (const a of answers) {
    const problem = a.problem ?? "target";
    const tutorCredit = !!s.tutor && isTutorQuestion(pkg);
    if (tutorCredit && problem === "target" && mentionsExample(s.turn.text)) return { code: "answer_not_committed", reason: "The child named the easier example: their numbers are for the example, not for this question. Ask which problem they mean." };
    if (tutorCredit && unreadNumberRuns(s.turn.text).length > 0) return { code: "answer_not_committed", reason: "Code cannot read one of the child's numbers as one value: ask them to say their answer again." };
    if (tutorCredit && problem === "target" && a.verdict === "right" && a.value.type === "number") {
      if (a.step === "result" && turnNamesScope(pkg, s.turn.text)) return { code: "answer_not_committed", reason: `The child named a place, a column, a step or a digit: ${a.value.value} is bound to it, not the whole answer. Ask what they mean.` };
      if (!answerReadWhole(pkg, s.turn.text, a.value.value, a.step !== "result")) return { code: "answer_not_committed", reason: `Code cannot read every word the child said with ${a.value.value} (a unit the question does not ask for?): it is no final answer. Ask what they mean.` };
    }
    if (a.verdict === "right" && a.value.type === "number" && problem === "target") {
      const value = a.value.value;
      const said = bound.filter((b) => b.value === value);
      const binds = said.length > 0 && said.every((b) => b.bound) ? said : [];
      if (a.step === "result" && binds.length > 0) return { code: "answer_not_committed", reason: `The child bound ${value} to a place or a step, not to the whole question: it is no final answer. Ask what they mean.` };
      const at = workSteps(pkg).find((x) => x.id === a.step);
      const own = at && "place" in at ? at.place : null;
      if (a.step !== "result" && binds.some((b) => b.place !== null && b.place !== own)) return { code: "answer_not_committed", reason: `The child said ${value} for another place, not for ${a.step}.` };
    }
    if (problem === "target" && a.step !== "result" && a.step === copied) {
      const own = workSteps(pkg).find((x) => x.id === a.step);
      if (!(a.verdict === "right" && own && stepTurnHeard(s, own, a.value, earlier))) continue;
    }
    if (a.verdict === "wrong" && (s.turn.text.includes("?") || asksForHelp(s.turn.text) || /\b(?:help|show me)\b/i.test(s.turn.text) || showsDoubt(s.turn.text, readOptionsFor(pkg)) || saysGuess(s.turn.text))) {
      return { code: "answer_not_committed", reason: "A question or request for help does not commit to a wrong answer." };
    }
    const { operation, steps, answer } = problemOf(pkg, problem);
    const at = steps.find((x) => x.id === a.step);
    if (!at) return { code: "wrong_step", reason: `The ${problem} has no step "${a.step}".` };
    const spotHeard = problem === "target" && at.kind === "claim-compare" && isSpot(pkg) && stepTurnHeard(s, at, a.value);
    const comparisonHeard = problem === "target" && comparisonOf(pkg) && comparisonSame(comparisonSemantic(s, at), a.value);
    if (!spotHeard && !comparisonHeard && !heard.some((v) => saidAs(v, a.value))) return { code: "answer_not_heard", reason: `The child did not say ${valueText(a.value)}, or took it back.` };
    const finalRight = read.final !== null && (problem === "target"
      ? rightForQuestion(pkg, read.final) || isEqualForm(pkg, read.final)
      : isRightAnswer(operation, answer, read.final));
    const loose = a.verdict === "wrong" && s.solved === null && !finalRight && read.outside.some((v) => saidAs(v, a.value));
    const numeric = ["number", "fraction", "mixed"].includes(a.value.type);
    const ownFinal = numeric && a.verdict === "right" && problem === "target" && ownTurn(s, null, a.value) === null;
    if (a.step === "result" && !saidAs(read.final ?? undefined, a.value) && !loose && !ownFinal) {
      return { code: "answer_not_committed", reason: `${valueText(a.value)} is not the last answer the child kept (a number in their explanation is not their answer): ask which one they mean.` };
    }
    const falseResult = falseResults.some((v) => saidAs(v, a.value));
    const active = problem === "target" ? steps.find((st) => !behind(s).includes(st.id)) ?? at : at;
    const own = at.kind === "add-column" ? withoutNextStepQuestions(s.turn.text, at.carryOut) : s.turn.text;
    const claims = a.step === "result" ? "right" : checkColumnClaims(pkg, at, steps, active, problem === "target" ? claimText(own) : own);
    if (claims === "unclear") return { code: "answer_not_committed", reason: "The written digit or carry is unclear: ask what the child wrote before judging this step." };
    if (problem === "target" && comparisonOf(pkg) && a.step === "result" && !workSteps(pkg).every(st => behind(s).includes(st.id) || earlier.includes(st.id))) return { code: "wrong_step", reason: "Complete the checked comparison work before its final word." };
    const stepRight = a.step !== "result" && falseResults.length === 0 && claims === "right" && ownSentences(pkg, at, a.value, own) && answersStep(at, a.value);
    const right = !falseResult && (a.step === "result" ? (problem === "target" ? rightForQuestion(pkg, a.value) : isRightAnswer(operation, answer, a.value)) : stepRight);
    const checkedProgress = a.verdict === "right" || (problem === "target" && isEqualForm(pkg, a.value));
    if (checkedProgress && a.step === "result" && problem === "target" && !numeric && !read.sure) return { code: "answer_not_committed", reason: `The child was not sure of ${valueText(a.value)}: confirm it before treating it as checked progress.` };
    if (checkedProgress && a.step === "result" && problem === "target" && numeric && !yesValue(s) && ownTurn(s, null, a.value) !== null) return { code: "answer_not_committed", reason: `The child was not sure of ${valueText(a.value)}, or did not say it as their own: confirm it before treating it as checked progress.` };
    if (checkedProgress && a.step === "result" && problem !== "target" && !read.sure) return { code: "answer_not_committed", reason: `The child was not sure of ${valueText(a.value)}: confirm it before treating it as checked progress.` };
    if (a.verdict === "right" && !right) return { code: "accepts_wrong_answer", reason: `${valueText(a.value)} is not right for ${a.step}: the checked math says otherwise.` };
    if (a.verdict === "right" && a.step !== "result" && problem === "target" && !(at.kind === "claim-compare" && !partsClaim(pkg)) && !stepTurnHeard(s, at, a.value, earlier)) {
      if (copiedStep(s) === a.step) continue;
      const answerToo = read.sure && read.final !== null && rightForQuestion(pkg, read.final) && answers.some((x) => x.step === "result" && x.verdict === "right" && (x.problem ?? "target") === "target");
      if (answerToo || carryPairs(pkg).some((x) => writesTotal(s.turn!.text, x.out))) continue;
      const unheard = stepSaidUnheard(s);
      return { code: "answer_not_committed", reason: `The child's whole turn does not say ${valueText(a.value)} for ${a.step} clearly: ${unheard ? "confirm what they said (confirm)" : "help with this step, and do not say it is right"}.`, unheard, held: true };
    }
    if (a.verdict === "right" && problem === "target" && at.kind === "claim-compare" && !stepTurnHeard(s, at, a.value)) {
      if (read.final?.type === "choice") continue;
      const unheard = claimResultUnheard(s);
      return { code: "answer_not_committed", reason: `The child's whole turn does not say ${valueText(a.value)} for the result clearly: ${unheard ? "confirm what they said (confirm)" : "help with this step, and do not say it is right"}.`, unheard };
    }
    if (a.verdict === "wrong" && right) return { code: "rejects_right_answer", reason: `${valueText(a.value)} is right for ${a.step}.` };
    if (a.verdict === "wrong" && a.step !== "result" && problem === "target" && read.sure && read.final && saidAs(read.final, a.value) && isRightAnswer(pkg.operation, pkg.answer, a.value)) {
      return { code: "rejects_right_answer", reason: `${valueText(a.value)} is the child's final answer, and it is right: accept it (step "result").` };
    }
    checked.push({ answer: a, problem });
    if (problem === "target" && a.verdict === "right" && a.step !== "result") earlier.push(a.step);
  }
  return null;
}

function finalMisses(s: Session, checked: readonly Checked[]): number {
  const before = s.finalMisses ?? 0;
  const pkg = s.package;
  if (!committedTurn(s)) return before;
  if (!pkg || !checked.some((c) => c.problem === "target" && c.answer.step === "result" && c.answer.verdict === "wrong" && committedValue(s, c.answer) && !isEqualForm(pkg, c.answer.value))) return before;
  const done = closeParts(pkg, [...behind(s), ...checked.filter((c) => c.problem === "target" && c.answer.verdict === "right").map((c) => c.answer.step)]);
  return currentStep(pkg, done) === "result" ? before + 1 : before;
}

interface CarryRef { out: string; in: string }
interface RegroupNeed extends CarryRef { at: string }
interface Regroup {
  due: RegroupNeed[];
  said: CarryRef[];
  times?: Record<string, number>;
}

const MAX_REGROUP_SAYS = 2;
const carryKey = (c: CarryRef) => `${c.out}>${c.in}`;

const sameCarry = (a: CarryRef, b: CarryRef) => a.out === b.out && a.in === b.in;

const pendingRegroup = (r: Regroup) => r.due.filter((c) => !r.said.some((v) => sameCarry(c, v)));

function guideStep(pkg: OperationPackage, done: readonly string[], regroup: Regroup): string {
  const pending = pendingRegroup(regroup);
  return workSteps(pkg).find((st) => !done.includes(st.id) || pending.some((c) => c.at === st.id))?.id ?? "result";
}

function regroupOf(s: Session): Regroup {
  if (s.regroup) return { due: s.regroup.due.map((c) => ({ ...c })), said: s.regroup.said.map((c) => ({ ...c })), times: { ...s.regroup.times } };
  const pairs = s.package ? carryPairs(s.package) : [];
  return { due: (s.regroupDue ?? []).flatMap((at) => pairs.filter((c) => c.out.id === at || c.in.id === at).map((c) => ({ out: c.out.id, in: c.in.id, at }))), said: [] };
}

function carryPairs(pkg: OperationPackage): { out: Extract<WorkedStep, { kind: "add-column" }>; in: Extract<WorkedStep, { kind: "add-column" }> }[] {
  const columns = (evaluateSteps(pkg) ?? pkg.steps).filter((st): st is Extract<WorkedStep, { kind: "add-column" }> => st.kind === "add-column");
  const partOf = (id: string) => (id.includes(".") ? id.slice(0, id.indexOf(".")) : "");
  return columns.slice(0, -1).flatMap((out, i) => (out.carryOut > 0 && columns[i + 1].carryIn === out.carryOut && partOf(out.id) === partOf(columns[i + 1].id) ? [{ out, in: columns[i + 1] }] : []));
}

function pairOf(pkg: OperationPackage, id: string, source: boolean): CarryRef[] {
  return carryPairs(pkg).filter((c) => source ? c.out.id === id : c.in.id === id).map((c) => ({ out: c.out.id, in: c.in.id }));
}

function noCarryAnswer(pkg: OperationPackage): number | null {
  if (pkg.operation.kind !== "add" || carryPairs(pkg).length === 0) return null;
  const columns = pkg.steps.filter((st): st is Extract<WorkedStep, { kind: "add-column" }> => st.kind === "add-column" && st.digits.length > 0);
  return columns.reduce((n, st, i) => {
    const sum = st.digits.reduce((a, b) => a + b, 0);
    return n + (i < columns.length - 1 ? sum % 10 : sum) * 10 ** i;
  }, 0);
}

const CARRY_DENIAL = /\b(?:didn'?t|did not|don'?t|do not|never|not)\b[^.!?\n]{0,30}\bcarr(?:y|ied|ying)\b|\bwhat(?:'s| is)?\s+(?:a |the |that )?(?:1|one|carr\w*)\b|\b(?:didn'?t|did not|never)\b[^.!?\n]{0,20}\bwr(?:ite|ote)\b[^.!?\n]{0,12}\b(?:1|one)\b/i;

function writesTotal(text: string, column: Extract<WorkedStep, { kind: "add-column" }>): boolean {
  const { total, place } = column;
  if (total < 10) return false;
  const committed = committedText(text).replace(/’/g, "'");
  for (const claim of columnClaims(committed)) {
    if (claim.carry || claim.value !== total) continue;
    const before = committed.slice(0, claim.index).split(/[.!?;\n]|\bbut\b/i).at(-1) ?? "";
    if (/\b(?:not|never|no|don't|dont|didn't|didnt|won't|wont|wouldn't|shouldn't|can't|cannot)\b/i.test(before)) continue;
    if (/\b(?:should|shall|can|could|would|may|might)\s+(?:i|we)\s*$/i.test(before) || /^[^.!;\n]*\?/.test(committed.slice(claim.index))) continue;
    if (claimPlaces(claim.tail).some((p) => p.place === place && p.prep !== "from")) return true;
  }
  return false;
}

function asksWriteTotal(text: string, column: Extract<WorkedStep, { kind: "add-column" }>): boolean {
  if (column.total < 10) return false;
  return text.replace(/’/g, "'").split(/[.!;\n]+/).some(sentence => sentence.includes("?") &&
    !/\b(?:not|no|never|don't|didn't|won't|can't|cannot)\b/i.test(sentence) &&
    columnClaims(sentence).some(claim => !claim.carry && claim.value === column.total));
}

function regroupAfter(s: Session, checked: readonly Checked[], done: string[]): Regroup {
  const pkg = s.package;
  const previous = regroupOf(s);
  const due = [...previous.due];
  let said = previous.said;
  const pairs = pkg ? carryPairs(pkg) : [];
  const times = previous.times ?? {};
  if (!pkg || pairs.length === 0) return { due, said, times };
  const requireCarry = (pair: (typeof pairs)[number], at: string, repeat = false) => {
    const ref = { out: pair.out.id, in: pair.in.id };
    if (!due.some((c) => sameCarry(c, ref) && c.at === at)) due.push({ ...ref, at });
    if (repeat && (times[carryKey(ref)] ?? 0) < MAX_REGROUP_SAYS) said = said.filter((c) => !sameCarry(c, ref));
  };
  const text = s.turn?.text ?? "";
  const wrong = checked.filter((c) => c.problem === "target" && c.answer.verdict === "wrong" && c.answer.value.type === "number");
  for (const c of wrong) {
    const v = (c.answer.value as { value: number }).value;
    const pair = pairs.find((x) => x.in.id === c.answer.step);
    const sum = pair ? pair.in.digits.reduce((a, b) => a + b, 0) : null;
    if (pair && sum !== null && (v === sum || v === sum % 10)) requireCarry(pair, pair.in.id);
    if (c.answer.step === "result" && v === noCarryAnswer(pkg)) for (const x of pairs) if (!done.includes(x.in.id)) requireCarry(x, x.in.id);
  }
  const committed = committedText(text).replace(/’/g, "'");
  if (CARRY_DENIAL.test(committed)) {
    const from = /\bfrom\s+(?:the\s+)?([a-z]+)\b/i.exec(committed)?.[1].toLowerCase();
    const to = /\b(?:to|into)\s+(?:the\s+)?([a-z]+)\b/i.exec(committed)?.[1].toLowerCase();
    const first = from || to
      ? pairs.find((x) => (!from || x.out.place === from) && (!to || x.in.place === to))
      : pairs.find((x) => !done.includes(x.in.id));
    if (first) {
      requireCarry(first, first.in.id, true);
    }
  }
  for (const x of pairs) {
    if (!writesTotal(text, x.out)) {
      if (!done.includes(x.out.id) && asksWriteTotal(text, x.out)) requireCarry(x, x.out.id, true);
      continue;
    }
    requireCarry(x, x.out.id, true);
    const at = done.indexOf(x.out.id);
    if (at >= 0) done.splice(at, 1);
  }
  return { due, said, times };
}

function withoutRepeats(pkg: OperationPackage, reading: Reading): Reading {
  if (!reading.answers) return reading;
  const answers = reading.answers.filter((a) => {
    if (!isObject(a) || !isAnswerValue(a.value)) return true;
    const { operation, steps, answer } = problemOf(pkg, a.problem ?? "target");
    const at = steps.find((x) => x.id === a.step);
    if (!at) return true;
    return !(a.step === "result" ? isRightAnswer(operation, answer, a.value) : stepAnswers(at).some((v) => equivalent(v, a.value)));
  });
  return { ...reading, answers: answers.length > 0 ? answers : undefined };
}

const FALLBACK_ORDER: readonly Act[] = [
  "safety", "repair", "open", "accept_answer", "guide", "example_step", "try_target", "ask_write", "clarify", "confirm", "check_in", "wait", "redirect",
  "offer_other_input", "close",
];

function answersOf(raw: unknown): ChildAnswer[] {
  const p = withoutNulls(raw);
  const answers = isObject(p) && isObject(p.reading) ? p.reading.answers : undefined;
  if (!Array.isArray(answers)) return [];
  return answers.flatMap((a): ChildAnswer[] =>
    isObject(a) && isAnswerValue(a.value) && typeof a.step === "string" && (a.verdict === "right" || a.verdict === "wrong") &&
    (a.problem === undefined || a.problem === "target" || a.problem === "example")
      ? [{ value: a.value, step: a.step, verdict: a.verdict, ...(a.problem ? { problem: a.problem } : {}) }]
      : []);
}

function keptAnswers(session: Session, refused: readonly unknown[]): ChildAnswer[] {
  if (!session.package || !session.turn || session.outcome) return [];
  const kept: ChildAnswer[] = [];
  const order = (a: ChildAnswer) => ((a.problem ?? "target") !== "target" ? -1 : a.step === "result" ? Infinity : workSteps(session.package!).findIndex((st) => st.id === a.step));
  for (const a of refused.flatMap(answersOf).sort((x, y) => order(x) - order(y))) {
    const twice = kept.some((k) => k.step === a.step && (k.problem ?? "target") === (a.problem ?? "target") && k.verdict === a.verdict && equivalent(k.value, a.value));
    const before = kept.filter((k) => (k.problem ?? "target") === "target" && k.verdict === "right" && k.step !== "result").map((k) => k.step);
    if (!twice && checkAnswers(session, [a], [], before) === null) kept.push(a);
  }
  return kept;
}

function stepTurnHeard(s: Session, step: WorkedStep, value: AnswerValue, earlier: readonly string[] = []): boolean {
  const pkg = s.package;
  if (!pkg || !s.turn || s.turn.uncertain) return false;
  if (step.kind === "comparison" || step.kind === "comparison-count") return comparisonEligible(s) && !shownStep(s, step) &&
    workSteps(pkg).find(st => !behind(s).includes(st.id) && !earlier.includes(st.id))?.id === step.id && comparisonSame(comparisonSemantic(s, step), value) && answersStep(step, value);
  const ruleA = (ordered = true) => answersStep(step, value) && ownTurn(s, step, value, { earlier, ordered }) === null;
  if (step.kind === "read-digit") {
    return workSteps(pkg).find((st) => !s.done.includes(st.id) && !earlier.includes(st.id))?.id === step.id &&
      (placeStepHeard({ text: s.turn.text, uncertain: s.turn.uncertain, step, value, copy: s.ladder.step === step.id && s.ladder.hint >= 3, asked: s.stepAsked ?? null }) || ruleA());
  }
  if (step.kind === "bigger" || step.kind === "place-worth") {
    return workSteps(pkg).find((st) => !s.done.includes(st.id) && !earlier.includes(st.id))?.id === step.id &&
      (partsStepHeard({ text: s.turn.text, uncertain: s.turn.uncertain, step, value, copy: s.ladder.step === step.id && s.ladder.hint >= 3, asked: s.stepAsked ?? null }) || ruleA());
  }
  if (step.kind === "claim-compare") {
    if (partsClaim(pkg)) return compareTurnHeard(s, step, value);
    if (!saidAs(number(step.value), value)) return false;
    const shownValue = workSteps(pkg).some((st) => st.id !== step.id && shownStep(s, st) && stepAnswers(st).some((v) => saidAs(v, value)));
    const heard = { text: s.turn.text, uncertain: s.turn.uncertain, operation: pkg.operation, value: step.value, resultAsked: s.resultAsked ?? null, shown: (s.ladder.step === step.id && s.ladder.hint >= 3) || shownValue };
    const patternLast = isSpot(pkg) && !!patternOf(pkg) && heardOneWay(s) && !shownValue &&
      compareTurnHeard(s, step, value, workSteps(pkg).filter(st => st.id !== step.id).map(st => st.id));
    return claimStepHeard(heard) || spotStepHeard({ ...heard, pkg }) || patternLast;
  }
  if (step.kind === "operate" || step.kind === "count-on" || step.kind === "try-factor") {
    const body = wholeTurn(s.turn.text);
    if (step.kind === "try-factor") {
      if (workSteps(pkg).find((st) => !behind(s).includes(st.id) && !earlier.includes(st.id))?.id !== step.id) return false;
      return (body !== null && trialHeard(step, body, value, s.stepAsked ?? null, shownStep(s, step))) || (!shownStep(s, step) && ruleA());
    }
    if (step.kind === "count-on") {
      if (workSteps(pkg).find((st) => !behind(s).includes(st.id) && !earlier.includes(st.id))?.id !== step.id || shownStep(s, step)) return false;
      if (body !== null) {
        const bare = wholeValue(body.replace(/\s+minutes?$/, ""));
        if (bare !== null) return saidAs(number(bare), value);
        const m = /^(.+?)\s*,?\s+so\s+(.+?)\s+minutes?\s+to\s+(\d{1,2}:\d{2})$/.exec(body);
        const sum = m && wholeSum(m[1]);
        if (!!sum && step.id === "to-hour" && sum.sum === 60 && sum.operands.length === 2 &&
          sum.operands.includes(step.from.minutes) && sum.operands.includes(step.minutes) &&
          plainNumber(m![2]) === step.minutes && m![3] === `${step.to.hours}:${String(step.to.minutes).padStart(2, "0")}` && saidAs(number(step.minutes), value)) return true;
      }
      return ruleA();
    }
    if (!currentSteps(s).some((st) => st.id === step.id)) return false;
    const copy = shownStep(s, step);
    const total = saidAs(number(step.value), value);
    if (body !== null) {
      const yes = wholeYes(body);
      if (yes) {
        const asked = s.stepAsked;
        return !!asked && !copy && total && saidAs(asked, value) && (yes.value === null || saidAs(number(yes.value), asked));
      }
      const bare = wholeValue(body);
      if (bare !== null) return !copy && total && saidAs(number(bare), value);
      if (!copy && total && partEquationSaid(body, step)) return true;
    }
    return !copy && total && ruleA(false);
  }
  if (!answersStep(step, value)) return false;
  if (workSteps(pkg).find((st) => !behind(s).includes(st.id) && !earlier.includes(st.id))?.id !== step.id) return false;
  const copy = shownStep(s, step);
  if (step.kind === "add-column") {
    if (s.tutor && onlyAnswersOtherDigit(s, step)) return false;
    const total = saidAs(number(step.total), value);
    const body = stepTurnBody(s.turn.text, step.carryOut);
    const yes = body === null ? null : wholeYes(body);
    if (yes) {
      const asked = s.stepAsked;
      if (!!asked && !copy && total && saidAs(asked, value) && (yes.value === null || saidAs(number(yes.value), asked))) return true;
    }
    if (body !== null && stepForm(pkg, step, value, body) === "claim") return true;
    if (!total) {
      const claims = columnClaims(claimText(s.turn.text));
      const written = claims.some((c) => !c.carry && c.value === step.write);
      const tied = step.carryOut > 0 ? claims.some((c) => c.carry && c.value === step.carryOut) : claims.some((c) => !c.carry && claimPlaces(c.tail).some((p) => p.place === step.place));
      if (!written || !tied) return false;
    }
  }
  if (s.tutor && !copy) {
    const asked = askedStepOf(s);
    if (asked?.step === step.id && saidAs(number(asked.value), value) && askedStepSaid(s, step, asked.value, earlier)) return true;
  }
  return ownTurn(s, step, value, { earlier }) === null;
}

const DIGIT_ASKED = /\b(?:write|written|put|keep|stays?|goes?|belongs?|digit|left)\b/i;
const ASKING = "(?:what|which|how|where)";
const ASK = new RegExp(`\\b${ASKING}\\b.*`, "i");
const SIDE_CLAUSE = new RegExp(`\\b(?:now that|before|after|once|since|with(?= the \\w+ done\\b.*\\bnext\\b)|if (?:we|you|i) carry)\\b(?:[^,?]*,(?=.*\\b${ASKING}\\b)|.*?(?=[,?]|\\b${ASKING}\\b|$))|^(?:(?:so|okay|ok|now|yes|right|good|great)[,\\s]+)*(?:we|you|the)\\b[^,?]*,`, "gi");
const NEXT_SUM = /\b(?:get|add) next\b/i;
const WRITE_NEXT = /\b(?:write|put) next\b/i;
const PAUSE = /\b\w+ (?:more )?(?:sec|second|minute|moment)s?\b/gi;
const TRY_AGAIN = /\b(?:try (?:it |that )?again|another try|which one|are you sure|more time)\b|\b(?:what|which) do you think(?=\s*\?)/i;
const columnsNamed = (text: string): string[] =>
  [...text.toLowerCase().matchAll(new RegExp(`(\\b(?:to|into|onto|from|after)\\s+(?:the\\s+)?)?\\b(${COLUMN_WORDS})\\b`, "g"))].flatMap((m) => (m[1] ? [] : [m[2]]));

function saysColumnSum(text: string, column: AddColumn, answer?: number): boolean {
  const operands = column.digits.length > 1 ? column.digits : [...column.digits, column.carryIn].filter((n) => n > 0);
  const said = spokenNumbers(text);
  return operands.length > 1 && [...operands, ...(answer === undefined ? [] : [answer])].every((n) => said.includes(n) && said.splice(said.indexOf(n), 1).length > 0);
}

const otherColumns = (s: Session, step: AddColumn) => workSteps(s.package!).filter((st): st is AddColumn => st.kind === "add-column" && st.id !== step.id);

function otherColumnAsked(s: Session, step: AddColumn, text: string): { column: AddColumn; answers: number[] } | null {
  const others = otherColumns(s, step);
  const finishedDigit = spokenNumbers(s.turn!.text).some((n) => others.some((st) => behind(s).includes(st.id) && (n === st.write || n === st.total)));
  const next = NEXT_SUM.test(text) || (WRITE_NEXT.test(text) && !finishedDigit);
  const question = text.replace(/\bnext (?:column|place)\b/gi, step.place).replace(SIDE_CLAUSE, (clause) => {
    const adds = /\badd/i.test(clause);
    if (/^before\b/i.test(clause)) return adds && columnsNamed(clause).includes(step.place) ? ` ${others.findLast((st) => behind(s).includes(st.id))?.place ?? ""} ` : " ";
    return (adds && !next) || spokenNumbers(clause).some((n) => n > 9) ? clause : " ";
  });
  const ask = ASK.exec(question)?.[0] ?? question;
  const inAsk = columnsNamed(ask).slice(0, 1);
  const named = inAsk.length > 0 ? inAsk : columnsNamed(question);
  if (named.includes(step.place) || saysColumnSum(inAsk.length > 0 ? ask : question, step)) return null;
  if (next && inAsk.length === 0 && !spokenNumbers(question).some((n) => n > 9)) return null;
  const column = others.find((st) => named.includes(st.place));
  if (column) return { column, answers: DIGIT_ASKED.test(question) ? [column.write] : [column.write, column.total] };
  const again = others.find((st) => behind(s).includes(st.id) && saysColumnSum(question, st));
  return again ? { column: again, answers: [again.total] } : null;
}

const numbersIn = (column: AddColumn): number[] => [...column.digits, column.carryIn, column.carryOut, column.total, column.write];

const givesColumnTotal = (text: string, column: AddColumn): boolean =>
  spokenNumbers(new RegExp(`\\b${column.place} (?:total|sum) is (.*)`, "i").exec(text)?.[1] ?? "").length === 1;

function namesColumnSum(text: string, column: AddColumn): boolean {
  const result = new RegExp(`(?<!\\b(?:after|once|since|when|that) )\\b(?:i|we) add(?:ed)?(?: up)? the ${column.place}\\b(?: column| place| again)*[,.]? ((?:that|which|it|so|and|i|we)\\b.*)`, "i").exec(text)?.[1] ?? "";
  return !new RegExp(`\\b(?:now|then|${COLUMN_WORDS})\\b`, "i").test(result) && spokenNumbers(result).some((n) => n === column.write || n === column.total);
}

function repeatsColumnSum(text: string, column: AddColumn): boolean {
  if (givesColumnTotal(text, column)) return true;
  const named = namesColumnSum(text, column);
  if (!named && !saysColumnSum(text, column, column.total) && !saysColumnSum(text, column, column.write)) return false;
  return (column.carryOut === 0 && !named) || (!/\bnext\b/i.test(text) && spokenNumbers(text).every((n) => numbersIn(column).includes(n)));
}

function namesOwnColumn(text: string, step: AddColumn): boolean {
  const parts = text.split(/[.!?;:\n]|,(?!\s*(?:in|for|on)\s+the\b)|\b(?:and|so|then|but)\b/i);
  return parts.some((part, i) => {
    if (!columnsNamed(part).includes(step.place) || /\bcarr/i.test(part)) return false;
    const said = spokenNumbers(part);
    return (said.length > 0 ? said : spokenNumbers(parts[i + 1] ?? "")).some((n) => n === step.write || n === step.total);
  });
}

const placesOne = (place: string): RegExp =>
  new RegExp(`\\b(?:(?:carry|goes)(?: \\w+){0,3} to|(?:(?:carry|bring|move|put|write) (?:the )?(?:extra )?(?:1|one|it)|(?:1|one) goes)(?: \\w+)? (?:in|into|to|above)) the ${place}\\b`, "gi");

const movesTo = (text: string, place: string): boolean =>
  new RegExp(`\\b(?:now|next)\\b[^.!?]*\\b${place}\\b|(?:\\blet['’]s (?:do|try|add|work on|look at|(?:go |move )(?:on )?to)|(?:^|[.!?]\\s+)(?:\\w+, )?(?:(?:(?:we can )?move )?on to|time for)) the ${place}(?: column| place)?(?: now)?[.!]`, "i").test(text.replace(placesOne(place), " "));

function onlyAnswersOtherDigit(s: Session, step: AddColumn): boolean {
  const text = s.turn!.text;
  if (namesOwnColumn(text, step)) return false;
  const own = saysColumnSum(text, step, step.total);
  const repeat = otherColumns(s, step).some((st) => behind(s).includes(st.id) && repeatsColumnSum(text, st));
  if (own !== repeat) return repeat;
  const questionAt = (i: number) => (s.turns[i]?.speaker === "maya" ? sentencesOf(s.turns[i].text).findLast((x) => /\?\s*$/.test(x)) : undefined);
  const retries = (i: number) => {
    const question = questionAt(i);
    if (!question || columnsNamed(question).length > 0) return false;
    const numbers = spokenNumbers(question.replace(TRY_AGAIN, ""));
    if (TRY_AGAIN.test(question) && numbers.length === 0) return true;
    const guess = s.turns.slice(0, i).findLast((t) => t.speaker === "child" && spokenNumbers(t.text.replace(PAUSE, " ")).length > 0)?.text ?? "";
    return /\bor\b/i.test(guess) && !/\b(?:next|add|plus)\b|\+/i.test(question) && numbers.every((n) => spokenNumbers(guess).includes(n));
  };
  const at = s.turns.findLastIndex((_, i) => !!questionAt(i) && !retries(i));
  const asked = at === -1 ? null : otherColumnAsked(s, step, questionAt(at)!);
  if (!asked) return false;
  const { column, answers } = asked;
  const known = numbersIn(column);
  const last = s.turns.findLastIndex((t) => t.speaker === "maya");
  return !s.turns.slice(at + 1, last + 1).some((t, i) => {
    if (t.speaker === "maya") return saysColumnSum(t.text, step) || movesTo(t.text, step.place);
    if (/\bor\b/i.test(t.text) || retries(s.turns.findIndex((x, j) => j > at + 1 + i && x.speaker === "maya"))) return false;
    const said = spokenNumbers(t.text.replace(PAUSE, " "));
    return said.some((n) => answers.includes(n)) && said.every((n) => known.includes(n));
  });
}

function stepForm(pkg: OperationPackage, step: Extract<WorkedStep, { kind: "add-column" }>, value: AnswerValue, body: string): "total" | "claim" | null {
  const echo = echoedClaim(body);
  if (echo) return (echo.said === null || echo.said === step.total) && stepForm(pkg, step, value, echo.claim) === "claim" ? "claim" : null;
  const total = saidAs(number(step.total), value);
  const bare = wholeValue(body);
  if (bare !== null) return total && saidAs(number(bare), value) ? "total" : null;
  const sum = wholeSum(body);
  if (sum) {
    const sorted = (xs: readonly number[]) => [...xs].sort((a, b) => a - b).join(",");
    const operands = step.carryIn > 0 ? [...step.digits, step.carryIn] : step.digits;
    return total && sum.sum === step.total && sorted(sum.operands) === sorted(operands) ? "total" : null;
  }
  if (!claimWordsOnly(body) || !saidAs(number(step.write), value)) return null;
  const claims = columnClaims(body);
  const written = claims.filter((c) => !c.carry);
  const carried = claims.filter((c) => c.carry);
  if (claims.length === 0 || written.some((c) => claimPlaces(c.tail).some((p) => p.place !== step.place))) return null;
  const lead = /^([^,\s]+)\s*,/.exec(body);
  if (written.length === 0 && !(lead && plainNumber(lead[1]) !== null && saidAs(number(plainNumber(lead[1])!), value))) return null;
  const named = written.some((c) => claimPlaces(c.tail).some((p) => p.place === step.place));
  if (step.carryOut > 0 ? !carried.some((c) => c.value === step.carryOut) : !named) return null;
  const r = readNumbers(body);
  if (!r.values.some((v) => saidAs(v, value)) || !r.values.every((v) => saidAs(v, value) || (v.type === "number" && carried.some((c) => c.value === v.value)))) return null;
  return checkColumnClaims(pkg, step, pkg.steps, step, body) === "right" ? "claim" : null;
}

type Blocker = "uncertain" | "hedge" | "guess" | "negation" | "other_person" | "request" | "asks_value" | "echo" | "copy" | "order"
  | "not_said" | "other_number" | "operand_twice" | "false_sum" | "wrong_place" | "claim";

const OWN_HEDGE = /\b(?:think|thinks|thought|maybe|guess|guessed|guessing|probably|perhaps|possibly|believe|might|unsure|kind of|kinda|sort of|sorta|hope|hopefully|dunno|idk|no idea(?! (?:how|what|why|where|which))|no clue|or|would say|i'd say|could be|suppose|doubt|doubts)\b|\b(?:i'd|i would) (?:write|put|carry|say)\b|\bnot (?:so |really |very |too )?sure\b(?! (?:what|how|where|which|why|about)\b)|\b(?:don't|do not|dont) know\b(?! (?:what|how|where|which|why|about)\b)/;
const OWN_NEGATION = /\b(?:not|never|nope|nah|wrong|incorrect|mistake|mistaken|false|withdraw|reject|scratch|erase|changed my mind|change my answer|take (?:it|this|that) back|taking it back)\b|n't\b/;
const NEXT_STEP_DOUBT = /\b(?:(?:don't|do not|dont|didn't|did not) (?:know|get|understand|see)|not (?:so |really |very |too )?sure) (?:what|how|where|which|why|about)\b[^.!?]*/g;
const SOURCE = /\b(?:copied|copy|copying|looked (?:at the back|it up|up)|look(?:ed)? it up|checked the answer|answer key|answer sheet|back of the book|the app|an app|google|internet|calculator|ipad|tablet|siri|alexa|on the screen|in class|at school|according to|from the board|on the poster|poster|peeked|peek|peeking)\b/;
const CLAUSE_LEAD = /^(?:(?:result|product|answer|total|sum|difference|quotient)\s*:\s*|(?:so|and|then|okay|ok|um|uh|oh|yes|yeah|no|nope|well|but|like|now|first|next|because|cause|since|cuz|coz|also|just|fine|wait|hmm|right|sure|together|hi|hey|maya|actually|oops|i mean|sorry|maybe|probably|perhaps|possibly|likely|most likely|i think|i guess|i believe|i feel like|pretty sure|let's say|let's go with|about|around|roughly|almost|last time|this time|for the (?:ones|tens|hundreds|thousands|ten thousands|hundred thousands)(?: column)?|in the (?:ones|tens|hundreds|thousands)(?: column)?|for (?:that|this|mine|my question)|in my (?:head|paper|book))\b[,!\s]*)+/;
const SUBJECTLESS = /^(?:\d|\.\d|\+|plus|minus|times|add|added|adding|take|carry|carried|the \d|a \d|(?:a|an)\s+(?:half|third|quarter|fourth|fifth|sixth|seventh|eighth|ninth|tenth|twelfth|sixteenth)|(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|negative|point)\b)/;
const CONTINUES = /^(?:got|get|gets|wrote|write|writes|put|added|add|made|make|makes|carried|did|found|have|had|equals?|comes?|gives?|keep|kept|ended up with|came to|got to|took|take|subtracted|counted|multiplied|divided|rounded|changed|used|checked|worked)\b/;
function ownSubject(clause: string): boolean {
  const c = clause.replace(CLAUSE_LEAD, "").trim();
  if (c === "" || SUBJECTLESS.test(c)) return true;
  const reported = /^(?:i|we)\s+(?:heard|saw|know|knew|noticed|read|remember|found out|learned|learnt|was told|were told)\s+(?:that\s+)?(.+)$/.exec(c);
  if (reported) return ownSubject(reported[1]);
  if (/^(?:i|we|i've|we've|i'd|we'd|i'm|we're|i'll|we'll)(?:\s|$)/.test(c)) return true;
  if (/^(?:it|it's|its|that|that's|this|these|those|there|there's|here|here's|mine)\b/.test(c)) return true;
  if (/^(?:(?:the|my|our)\s+)?(?:ones|tens|hundreds|thousands|ten thousands|hundred thousands|tenths|hundredths|thousandths|top|bottom)\b/.test(c)) return true;
  if (/^(?:adding(?: them| those| these)?|(?:the|my|our) (?:total|sum|answer|final answer|result|product|difference|number)|my (?:work|paper))\b/.test(c)) return true;
  if (/^(?:like |as )?you\b/.test(c)) return true;
  return /^(?:(?:together\s+)?they|both(?: of them)?|all(?: of them)?|the two|these two|those two)\s+(?:together\s+)?(?:make|makes|made|add up to|adds up to|added up to|are|were|equal|equals|give|gives|is|come to|comes to)\b/.test(c);
}
const NEAR = new RegExp(`\\b(?:about|around|almost|approximately|roughly|nearly|close to)\\s+(?:\\d|(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\\b)|-ish\\b|\\bish\\b|\\bfeel like\\b|\\breckon\\b|\\bsomething like\\b|\\bi suppose\\b|\\bi bet\\b|\\bpretty sure\\b|\\bapproximately\\b|\\broughly\\b|\\b(?:most )?likely\\b|\\blet'?s say\\b|\\blet'?s go with\\b|\\bsay,\\s*\\S|\\bsay\\s+\\S+\\s*\\?`);
const OTHER_PERSON = /\b(?:mom|mum|mommy|mummy|mother|dad|daddy|father|teacher|brother|sister|friend|grandma|grandpa|granny|nana|papa|aunt|auntie|uncle|cousin|parents?|tutor|classmate|someone|somebody|everyone|everybody|she|he|her|his|their|calculator|google|book)\b/;
const ECHO_SAID = /\byou (?:said|say|told (?:me|us)|showed (?:me|us)|taught (?:me|us)|meant|asked|wrote|carried|put|got|added)(?: that| to)?\b/g;
const ECHO_TAG = /\blike (?:you (?:said|showed(?: me| us)?|told (?:me|us)|taught (?:me|us)|did|wrote)|(?:in )?(?:your|the) (?:example|warm-?up|easier one|steps|way))\b|\byou (?:showed|did|gave|explained)\b|\byour (?:example|warm-?up|easier one|steps|way)\b/g;
const ECHO_END = /[.!?;]|,?\s+(?:so|then)\s+(?=i\b|it\b|it's\b|that's\b|the answer\b|\d)|,?\s+and\s+(?=i\b|it's\b|that's\b)|,\s+(?=i\b|so\b|it's\b|that's\b)/;
const VALUE_QUESTION = /^(?:(?:so|okay|ok|um|uh|oh|yes|yeah|and|but)\b[,\s]*)*(?:is (?:that|it|this|that one)(?: (?:right|correct|ok|okay|true|it))?|am i right|right|correct|really|did i get it(?: right)?|did i do it right|is that what you mean|yes|okay|ok|i'?m right)$/;
const NEXT_QUESTION = /^(?:(?:so|okay|ok|um|uh|oh|and|but|then|now)\b[,\s]*)*(?:what do (?:i|we) do (?:with|about|next|now)|where (?:does|do|should) |do (?:i|we) (?:write|put|carry|keep) |how do (?:i|we) write |what happens to |what about )/;
const NUMBER_WORD = "zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million";
const NUMBER_RUN = new RegExp(`\\b(?:${NUMBER_WORD})(?:[\\s-]+(?:${NUMBER_WORD}))*\\b`, "g");
const MATH_NUMBER_RUN = new RegExp(`\\b(?:${NUMBER_WORD})(?:[\\s-]+(?:${NUMBER_WORD}|and))*\\b`, "g");
const MATH_LITERALS: Readonly<Record<string, string>> = { one: "1", ten: "10", hundred: "100", thousand: "1000", million: "1000000" };
const MATH_PAUSE = /\s*(?:\.{2,}|\u2026)\s*/g;
const compoundRun = (run: string) => (/\b(?!(?:hundred|thousand|million)\b)[a-z]+\s+and\b/.test(run) ? null : plainNumber(run.replace(/\band\b/g, " ")));
const joinCompounds = (words: string) => words.replace(MATH_NUMBER_RUN, run => (/\band\b/.test(run) ? String(compoundRun(run) ?? run) : run));
const OWN_PLACES = "ten thousands|hundred thousands|ones|tens|hundreds|thousands|tenths|hundredths|thousandths";

const collapsed = (text: string) => text.replace(new RegExp(`(\\d)\\s+(?:${OWN_PLACES}|ten|one)\\b`, "g"), "$1");

const SCOPE_PLACE = /\b(ten thousands|hundred thousands|ones|tens|hundreds|thousands|millions|tenths|hundredths|thousandths)\b|\b(one|ten|hundred|thousand)s?\s+(?:place|column|digit)\b/gi;
const SCOPE_WORD = /\b(?:columns?|places?|digits?|steps?|example|easier|parts?|rows?)\b/i;

export interface BoundNumber { value: number; place: string | null; single: boolean; bound: boolean }

export function boundNumbers(pkg: OperationPackage, text: string): BoundNumber[] {
  const opts = readOptionsFor(pkg);
  const out: BoundNumber[] = [];
  for (const sentence of text.replace(/[’‘]/g, "'").split(/(?<=[.!?])\s+|\n+/)) {
    const clauses = sentence.replace(/[.!?]+$/, "").split(/\s*[,;:]\s*|\s+(?:so|because|'cause|cause|cuz|since|then|but)\s+/i);
    let carried: string[] | null = null;
    for (const clause of clauses) {
      const lower = clause.toLowerCase();
      const places = [...new Set([...lower.matchAll(SCOPE_PLACE)].filter((m) => !!m[2] || /(?:\b(?:for|in|on|at|into|under|of|to)\s+(?:the\s+|my\s+|that\s+|this\s+|your\s+)?|(?:\d|\b[a-z]+(?:teen|ty)|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|zero))\s+)$/.test(lower.slice(0, m.index)) || /^\s+(?:place|column|digit)/.test(lower.slice(m.index! + m[0].length))).map((m) => (m[1] ?? `${m[2]}s`)))];
      const scoped = places.length > 0 || SCOPE_WORD.test(clause);
      const digits = digitWords(clause.toLowerCase());
      const values = [...new Set([...valuesIn(collapsed(digits), opts), ...valuesIn(digits, opts)].flatMap((v) => (v.type === "number" ? [v.value] : [])))];
      if (values.length === 0) { carried = scoped ? places : carried; continue; }
      const bindPlaces = scoped ? places : carried;
      carried = null;
      const place = bindPlaces?.length === 1 ? bindPlaces[0] : null;
      for (const value of values) out.push({ value, place, single: !!bindPlaces && values.length === 1 && place !== null, bound: !!bindPlaces });
    }
  }
  return out;
}

export function turnNamesScope(pkg: OperationPackage, text: string): boolean {
  const question = pkg.text.toLowerCase();
  const said = (re: RegExp) => [...text.replace(/[’‘]/g, "'").toLowerCase().matchAll(re)].some((m) => !new RegExp(`\\b${m[0].replace(/\s+/g, "\\s+")}\\b`).test(question));
  return said(new RegExp(SCOPE_PLACE.source, "gi")) || said(/\b(?:columns?|places?|digits?|steps?|rows?|parts?)\b/g) || mentionsExample(text);
}

export const mentionsExample = (text: string): boolean =>
  /\b(?:examples?|easier|practi[cs]e|other (?:one|problem|question|sum)|smaller (?:one|problem|question|sum)|last (?:one|problem|question))\b/i.test(text.replace(/[’‘]/g, "'"));

const ANSWER_FRAME = new Set(["my", "the", "final", "whole", "answer", "answers", "is", "it's", "its", "it", "i", "got", "get", "have", "wrote", "write", "put",
  "equals", "equal", "makes", "make", "gives", "so", "yes", "yeah", "yep", "okay", "ok", "um", "uh", "oh", "well", "and", "then", "now", "that's", "that",
  "plus", "minus", "times", "x", "divided", "by", "take", "away", "add", "subtract", "multiplied", "a", "an", "total", "sum", "result",
  "said", "say", "mean", "meant", "no", "not", "already", "like", "sure", "i'm", "am", "too", "just", "really"]);

const STEP_FRAME = new Set(["in", "for", "on", "at", "to", "into", "of", "ones", "tens", "hundreds", "thousands", "ten", "one", "hundred", "thousand", "column", "columns",
  "place", "places", "digit", "digits", "row", "rows", "carry", "carried", "carrying", "regroup", "regrouped", "trade", "traded", "borrow", "borrowed", "top",
  "bottom", "over", "under", "keep", "kept", "first", "next", "step", "number", "numbers", "do", "did", "there", "here", "this", "these", "those", "we", "left",
  "should", "be", "must", "real", "right", "correct", "fix", "fixed", "change", "changed", "instead", "actually"]);

export function answerReadWhole(pkg: OperationPackage, text: string, value: number, step = false): boolean {
  const unitWords = new Set<string>();
  const unit = (pkg.answer as { unit?: unknown }).unit;
  if (typeof unit === "string") for (const w of unit.toLowerCase().split(/\s+/)) unitWords.add(w);
  for (const m of pkg.text.toLowerCase().matchAll(/\bhow many\s+([a-z]+)/g)) unitWords.add(m[1]);
  const opts = readOptionsFor(pkg);
  for (const sentence of text.replace(/[’‘]/g, "'").split(/(?<=[.!?])\s+|\n+/)) {
    for (const clause of sentence.replace(/[.!?]+$/, "").split(/\s*[,;:]\s*|\s+(?:because|'cause|cause|cuz|since|but)\s+/i)) {
      const digits = digitWords(clause.toLowerCase());
      if (!valuesIn(digits, opts).some((v) => v.type === "number" && v.value === value)) continue;
      const rest = joinCompounds(clause.toLowerCase()).replace(MATH_NUMBER_RUN, " ").replace(/[\d][\d,.]*/g, " ").replace(/[+\-×x÷*=/]/g, " ").split(/[^a-z']+/).filter(Boolean);
      if (rest.some((w) => !ANSWER_FRAME.has(w) && !unitWords.has(w) && !(step && STEP_FRAME.has(w)))) return false;
    }
  }
  return answerPhraseWhole(text, value, unitWords, step);
}

const OPERATOR_TOKEN = /^(?:plus|minus|times|x|divided|by|multiplied|take|away|add|subtract|[+\-×÷*=/])$/;
const RELATION_TOKEN = /^(?:is|are|was|were|equals|equal|makes|make|gives|give|=)$/;
const CLAUSE_JOIN = /^(?:[,;:]|and|so|then|because|'cause|cause|cuz|since|but)$/;

export function answerPhraseWhole(text: string, value: number | string, unitWords: ReadonlySet<string> = new Set(), step = false): boolean {
  const tokensOf = (sentence: string) =>
    digitWords(joinCompounds(sentence.replace(/[.!?]+$/, "").toLowerCase())).match(/\d+(?:\.\d+)?|[a-z']+|[<>]|[^\s\da-z']/g) ?? [];
  const word = typeof value === "string" ? value.trim().toLowerCase() : null;
  const isValue = (t: string) => (word !== null ? t === word : (/^\d/.test(t) ? Number(t) : /^[a-z]/.test(t) ? plainNumber(t) : null) === value);
  const isNumber = (t: string) => /^\d/.test(t) || (/^[a-z]/.test(t) && plainNumber(t) !== null);
  const isOperator = (t: string | undefined) => t !== undefined && OPERATOR_TOKEN.test(t);
  const allowed = (t: string) => !isOperator(t) && (ANSWER_FRAME.has(t) || (step && STEP_FRAME.has(t)));
  const sentences = text.replace(/[’‘]/g, "'").split(/(?<=[.!?])\s+|\n+/).map(tokensOf).filter((t) => t.length > 0);
  const claimRest = (tokens: readonly string[], k: number): boolean => {
    while (isOperator(tokens[k]) && isNumber(tokens[k + 1] ?? "")) k += 2;
    return RELATION_TOKEN.test(tokens[k] ?? "") && tokens.slice(k + 1).some(isNumber);
  };
  const newClause = (tokens: readonly string[], k: number): boolean => {
    let at = k;
    while (CLAUSE_JOIN.test(tokens[at] ?? "")) at++;
    const rest = tokens.slice(at);
    if (rest.length === 0 || isOperator(rest[0]) || !rest.some(isNumber)) return false;
    return !isNumber(rest[0]) || rest.some((t, n) => RELATION_TOKEN.test(t) && rest.slice(n + 1).some(isNumber));
  };
  let last = -1;
  let phrases = 0;
  for (const [index, tokens] of sentences.entries()) {
    for (const [i, t] of tokens.entries()) {
      if (!isValue(t)) continue;
      last = index;
      if (isOperator(tokens[i - 1]) || isOperator(tokens[i + 1])) {
        let start = i;
        while (isOperator(tokens[start - 1]) && isNumber(tokens[start - 2] ?? "")) start -= 2;
        if (!isOperator(tokens[start - 1]) && claimRest(tokens, i + 1)) continue;
        return false;
      }
      phrases++;
      const units = new Set<string>();
      for (let k = i + 1; k < tokens.length; k++) {
        const after = tokens[k];
        if (CLAUSE_JOIN.test(after) && newClause(tokens, k)) break;
        if (after === "," || after === ";" || after === ":") continue;
        if (unitWords.has(after) && !units.has(after)) { units.add(after); continue; }
        if (isNumber(after) || !allowed(after)) return false;
      }
    }
  }
  if (last === -1 || phrases === 0) return false;
  for (const tokens of sentences.slice(last + 1)) {
    if (isOperator(tokens[0])) return false;
    if (!tokens.some(isNumber) && tokens.some((t) => t !== "," && !unitWords.has(t) && !allowed(t))) return false;
  }
  return true;
}

function placeStep(s: Session, place: string): WorkedStep | null {
  return workSteps(s.package!).find((st) => "place" in st && st.place === place && !behind(s).includes(st.id)) ?? null;
}

export function scopedMiss(s: Session): { value: number; step: string } | null {
  if (!s.package || !s.turn) return null;
  const trade = tradeSaid(s);
  const after = trade && tradeMiss(s, trade);
  if (after) return after;
  for (const b of boundNumbers(s.package, trade ? sureOnly(s, trade.rest) : s.turn.text)) {
    if (!b.bound || !b.single || !b.place) continue;
    const st = placeStep(s, b.place);
    if (st && !stepAnswers(st).some((v) => v.type === "number" && v.value === b.value)) return { value: b.value, step: st.id };
  }
  return null;
}

function digitWords(text: string): string {
  return text.replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/\b(?:a|an)\s+ten\b/g, "1 ten")
    .split(new RegExp(`(\\b(?:${OWN_PLACES})\\b)`, "g")).map((part, index) => index % 2 ? part : part.replace(NUMBER_RUN, (m) => {
    if (["one", "ten", "hundred", "thousand", "million"].includes(m)) return m;
    const n = plainNumber(m);
    if (n !== null) return String(n);
    const parts = m.split(/[\s-]+/).map((w) => plainNumber(w));
    return parts.every((p) => p !== null) ? parts.join(" ") : m;
  })).join("");
}

function stepNumbers(pkg: OperationPackage, st: WorkedStep): number[] {
  const out: number[] = [];
  const walk = (x: unknown) => {
    if (typeof x === "number") out.push(x);
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(st);
  for (const v of valuesIn(stepText(st, pkg.operation))) if (v.type === "number") out.push(v.value);
  if (st.kind === "add-column") out.push(st.digits.reduce((a, b) => a + b, 0));
  return out;
}

function stepOperands(st: WorkedStep): number[] {
  if (st.kind === "add-column") return [...st.digits];
  if (st.kind === "subtract-column") return [st.top, ...(st.bottom === null ? [] : [st.bottom]), ...(st.regrouped ? [st.top + 10 - (st.lent ? 1 : 0)] : [])];
  return [];
}

function placeValues(st: WorkedStep): number[] {
  const values = stepAnswers(st).flatMap((v) => (v.type === "number" ? [v.value] : []));
  if ("write" in st && typeof st.write === "number") values.push(st.write);
  return values;
}

const isQuestion = (sentence: string) =>
  sentence.trim().endsWith("?") || /^(?:(?:so|okay|ok|um|uh|oh|and|but|yes|yeah)\b[,\s]*)*(?:is|are|am|was|did|does|can|could|should|would|will)\s+(?:it|that|this|i|my|the|you|we|there)\b/.test(sentence.trim());

const OP = "\\+|plus|and|added to|add|minus|-|−|take away|takeaway|times|x|×|divided by|÷";
const EQUATION = new RegExp(`(\\d+(?:\\.\\d+)?)((?:\\s*(?:${OP})\\s*(?:the\\s+)?\\d+(?:\\.\\d+)?)+)\\s*(?:is equal to|is|are|equals?|makes?|=|gives?)\\s*(\\d+(?:\\.\\d+)?)`, "g");
const METHOD = /^(?:(?:so|and|then|first|next|okay|ok|um)\b[,\s]*)*(?:i\s+(?:did|made|changed|rounded|used|took|counted|went|split|broke|started)\b|took\s+away\b|take\s+away\b|made\b|rounded\b)/;

function trueEquation(m: RegExpMatchArray): boolean {
  const parts = [...`${m[1]}${m[2]}`.matchAll(new RegExp(`(?:^|\\s*(${OP})\\s*(?:the\\s+)?)(\\d+(?:\\.\\d+)?)`, "g"))];
  let total = Number(parts[0][2]);
  for (const p of parts.slice(1)) {
    const n = Number(p[2]);
    const op = p[1];
    total = /minus|-|−|take/.test(op) ? total - n : /times|x|×/.test(op) ? total * n : /divided|÷/.test(op) ? total / n : total + n;
  }
  return Math.abs(total - Number(m[3])) < 1e-9 || (/divided|÷/.test(m[2]) && Math.floor(total) === Number(m[3]));
}

function freeOfWorking(text: string, fractions: boolean, final = false): string {
  let out = withoutExplanations(text);
  if (fractions) return out;
  out = out.replace(EQUATION, (...m) => (trueEquation(m as unknown as RegExpMatchArray) ? " " : m[0]));
  let method = false;
  return out.split(/(?<=[.!?;,])\s+|\s+(?=(?:and|then|so)\s)/).map((clause) => {
    const c = clause.trim();
    method = METHOD.test(c) || (final && /^(?:(?:so|and|then|first)\b[,\s]*)*i\s+(?:added|add)\b/.test(c)) || (method && /^(?:and|then|plus)\b(?!.*\b(?:is|are|got|get|makes?|equals?)\b)/.test(c));
    return method ? " " : clause;
  }).join(" ");
}

const SUM = /(\d+)((?:\s*(?:\+|plus|and|add|minus|-|take away|times|x)\s*(?:the\s+)?\d+)+)\s*(?:is|are|equals?|makes?|=|gives?)\s*(\d+)/g;
function sumsIn(text: string): { operands: number[]; total: number; from: number; to: number; at: number }[] {
  return [...text.matchAll(SUM)].filter((m) => !/minus|-|take away|times|x/.test(m[2])).map((m) => ({
    operands: [m[1], ...[...m[2].matchAll(/\d+/g)].map((x) => x[0])].map(Number),
    total: Number(m[3]), from: m.index ?? 0, to: (m.index ?? 0) + m[0].length, at: (m.index ?? 0) + m[0].length - m[3].length,
  }));
}

const sameOperands = (st: WorkedStep, operands: readonly number[]) =>
  st.kind === "add-column" && [...st.digits, ...(st.carryIn > 0 ? [st.carryIn] : [])].sort((a, b) => a - b).join(",") === [...operands].sort((a, b) => a - b).join(",");

function withoutEchoes(text: string): string {
  return text.replace(new RegExp(`(?:${ECHO_SAID.source})([^.!?;]*)`, "gi"), (whole, ...groups) => {
    const after = String(groups[groups.length - 3] ?? "");
    const end = ECHO_END.exec(after);
    return end ? ` ${after.slice(end.index)}` : " ";
  }).replace(new RegExp(ECHO_TAG.source, "gi"), " ");
}

function claimText(text: string): string {
  const plain = withoutEchoes(text.trim().replace(/[’‘]/g, "'"));
  return plain.split(/(?<=[.!?])\s+/).filter((x) => !x.trim().endsWith("?")).join(" ")
    .replace(/\b(?:wrote|write|put)\s+(?:it|that|this|them)(?=\s*(?:down\b|on (?:my|the)\b|in (?:my|the) (?:paper|board|page|book|sheet)\b|already\b|[.,!?;]|$))(?:\s+down)?(?:\s+(?:on|in)\s+(?:my|the)\s+(?:paper|board|page|book|sheet))?/gi, "did it")
    .replace(/\b(?:wrote|write|put)\s+\d+\s+(?:on|in)\s+(?:my|the)\s+(?:paper|board|page|book|sheet)\b/gi, "did it")
    .replace(/\bthe carried\b/gi, "the carryover").replace(/\bkeep\b/gi, "carry").replace(/\bkept\b/gi, "carried");
}

const UNIT = `(?:\\s+(?:${OWN_PLACES}|ten|one))?`;
const TAKE = `${UNIT}\\s*(?:minus|-|−|take away|subtract)\\s*(?:the\\s+)?`;
const LABEL = `(?:^|[.!?,;]\\s*)(?:(?:so|and|then|for|in|on)\\s+)*(?:the\\s+)?(${OWN_PLACES})(?:\\s+(?:column|part|digit|place))?\\s*(?:(?:[,:]|is\\b|are\\b)\\s*|(?=\\bi\\s))(?:i\\s+(?:got|get|have|wrote|put)\\s+(?:down\\s+)?)?`;
const PLACED_IN = `\\s+(?:(?:ten|one)s?\\s+)?(?:(?:is|are|was|goes|go|stays|stay|went)\\s+)?(?:in|for|into|to|under|on|at|from|with)\\s+(?:the\\s+)?(${OWN_PLACES})\\b`;
const DIFFERENCE = new RegExp(`(?<![\\w.])(\\d+|ten)${TAKE}(\\d+|ten)${UNIT}\\s*,?\\s*(?:is(?:\\s+equal\\s+to)?|are|equals?|makes?|=|gives?(?:\\s+me)?|leaves?|(?:that|it)'s|and\\s+(?:i\\s+)?(?:got|get))\\s*(\\d+)|\\b(?:did|finished|subtracted|worked\\s+out)\\s+(?:(?:the|my)\\s+)?(${OWN_PLACES})\\b(?=(?:(?:\\s+column)?,?\\s+and\\s+(?:i\\s+)?(?:got|get)\\s+(\\d+))?)|${LABEL}(\\d+)\\b(?!${TAKE})|(?<![\\w.])(\\d+)${PLACED_IN}`, "g");
const SPOKEN_ONE = /(?<!\b(?:\d+|the|this|that|next|other|last|first)\s+)\bone\b/g;
const correctedColumn = (text: string) => correctedText(digitWords(text).replace(SPOKEN_ONE, "1"));
const PLACE_LABEL = new RegExp(`${LABEL}$`);
const TRADED = new RegExp(`\\b(?:(?:gave|took|moved|borrowed|traded)\\s+10?|put\\s+1(?:0|\\s+ten))${PLACED_IN}$`);
const TRADE_RESULT = /^,?\s+(?:(?:so|then|now)\s+)+(?:i\s+(?:got|get|have|wrote|put)|(?:that|it)(?:'s|\s+is))\s+(\d+)(?:\s+(?:in\s+the\s+)?(ten|hundred|thousand)s?)?[.!]*$/;

interface Trade { target: Extract<WorkedStep, { kind: "subtract-column" }>; rest: string }

function tradeSaid(s: Session): Trade | null {
  if (!s.tutor || !s.package || !s.turn) return null;
  const steps = workSteps(s.package);
  const text = digitWords(s.turn!.text.trim().toLowerCase().replace(/[’‘]/g, "'").replace(/\bone ten\b/g, "a ten")).replace(SPOKEN_ONE, "1");
  const trade = new RegExp(`^(?:(?:okay|ok|well|um|uh|first|so|yes|yeah)[,\\s]+)*i\\s+(?:(?:gave|moved|traded)\\s+1(?:0|\\s+ten)?\\s+to|put\\s+1(?:0|\\s+ten)\\s+(?:in|into)|(took|borrowed)\\s+1(?:0|\\s+ten)?\\s+from)\\s+(?:the\\s+)?(${OWN_PLACES})\\b(?:\\s+(?:column|place)\\b)?(?:\\s+and\\s+(?:gave|moved)\\s+it\\s+to\\s+(?:the\\s+)?(${OWN_PLACES})\\b(?:\\s+(?:column|place)\\b)?)?`).exec(text);
  if (!trade) return null;
  const at = steps.findIndex((st) => "place" in st && st.place === trade[2]) + (trade[1] ? 0 : 1);
  const [prior, target] = [steps[at - 1], steps[at]];
  if (prior?.kind !== "subtract-column" || target?.kind !== "subtract-column" || !prior.regrouped || (trade[3] && (!trade[1] || trade[3] !== prior.place))) return null;
  return { target: s.done.includes(prior.id) ? target : prior, rest: text.slice(trade[0].length) };
}

const sureOnly = (s: Session, text: string): string =>
  sentencesOf(text).filter((x) => !/\?\s*$/.test(x) && !hedgedTurn({ ...s, turn: { ...s.turn!, text: x } })).join(" ");

const tradeOnly = (s: Session): boolean => /^[\s.!]*$/.test(tradeSaid(s)?.rest ?? "-");

function tradeResult(s: Session, { target, rest }: Trade): { value: number; right: boolean } | null {
  if (workSteps(s.package!).find((st) => !s.done.includes(st.id))?.id !== target.id) return null;
  const result = TRADE_RESULT.exec(rest);
  if (!result || (result[2] && target.place !== `${result[2]}s`)) return null;
  const value = Number(result[1]);
  const asked = askedPart(s, value);
  return asked.id === target.id ? { value, right: asked.value === value } : null;
}

const gotOnly = (s: Session, value: number): Session => ({ ...s, turn: { ...s.turn!, text: `I got ${value}` } });

function afterTrade(s: Session): Session {
  const trade = tradeSaid(s);
  const result = trade && tradeResult(s, trade);
  return result?.right ? gotOnly(s, result.value) : s;
}

function tradeMiss(s: Session, trade: Trade): { value: number; step: string } | null {
  const result = tradeResult(s, trade);
  if (!result || result.right || tutorKind(s.package!).workValues(s.package!).includes(result.value)) return null;
  return askedStance(gotOnly(s, result.value)) === "wrong" ? { value: result.value, step: trade.target.id } : null;
}

function otherDifference(target: WorkedStep, steps: readonly WorkedStep[], sentence: string, at: number, n: number, written: boolean): boolean {
  if (target.kind !== "subtract-column") return false;
  const said = [...sentence.matchAll(DIFFERENCE)].findLast((m) => m.index <= at);
  if (!said) return false;
  const operands = [said[1], said[2]].map((x) => Number(MATH_LITERALS[x] ?? x)).join(",");
  const named = said[4] ?? said[6] ?? said[9];
  const same = (st: WorkedStep) => st.kind === "subtract-column" && (named ? st.place === named : leakOperands(st).join(",") === operands);
  const prior = steps.find(same);
  const end = said.index + said[0].length;
  const told = TRADED.test(sentence.slice(0, end));
  const from = /\sfrom\s/.test(said[0]);
  if (at < end && told && from) return true;
  if (same(target) || prior?.kind !== "subtract-column") return false;
  if (at < end) return !(said[6] && new RegExp(`^\\s+${target.place}\\b`).test(sentence.slice(at + String(n).length)));
  const trade = told && (from ? prior.lent && prior.bottom !== 1 : prior.regrouped);
  if (trade || (Number(said[3] ?? said[5] ?? said[7] ?? said[8]) !== n && !placeValues(prior).includes(n))) return false;
  const tail = sentence.slice(end, at);
  if (!written && !/\b(?:so|got|get|have|(?:that|it)(?:'s|\s+is))\s+$/.test(tail)) return false;
  const moved = new RegExp(`\\b(?:${target.place}|the\\s+(?:next|other|second|last|left)${written && !said[4] ? "" : "|then|now|next|after"})\\b`).test(tail) || leakOperands(target).every((x) => new RegExp(`\\b${x}\\b`).test(tail));
  const placed = new RegExp(`^(?:\\s+(?:down|there|too))?\\s+(?:(?:in|for|into|to|under|on|at|as)\\s+(?:the\\s+)?(?:${target.place}|next|other)|${target.place})\\b`).test(sentence.slice(at + String(n).length));
  return !moved && !placed;
}

function ownOccurrence(pkg: OperationPackage, target: WorkedStep, n: number, sentence: string): boolean {
  if (pkg.operation.kind === "subtract" || pkg.operation.kind === "multiply") sentence = withoutEchoes(sentence);
  const steps = workSteps(pkg);
  if (target.kind === "subtract-column") {
    sentence = sentence.replace(SPOKEN_ONE, "1");
    const prior = steps[steps.findIndex((st) => st.id === target.id) - 1];
    if (prior && "place" in prior) sentence = sentence.replace(new RegExp(`\\bbefore\\s+(?:(?:i|did|do|doing|the)\\s+)*(?:${target.place}|next|other|${leakOperands(target).join(TAKE)})(?:\\s+(?:column|part|digit|place|one))?(?=\\s+(?:i|and)\\b|\\s*(?:[,.;]|$))`, "g"), `in the ${prior.place}`);
  }
  const sums = sumsIn(sentence);
  const place = "place" in target ? target.place : null;
  for (const m of sentence.matchAll(new RegExp(`(?<![\\d.])${n}(?!\\d|\\.\\d)`, "g"))) {
    const at = m.index ?? 0;
    const after = sentence.slice(at + m[0].length);
    const placedIn = new RegExp(`^${PLACED_IN}`).exec(after);
    if (placedIn && placedIn[1] !== place) continue;
    const named = new RegExp(`\\b(?:the\\s+)?(${OWN_PLACES})(?:\\s+(?:column|part|digit))?\\s+(?:is|are|was|were|make|makes|made)\\s+$`).exec(sentence.slice(0, at));
    if (named && named[1] !== place) continue;
    const label = target.kind === "subtract-column" ? PLACE_LABEL.exec(sentence.slice(0, at)) : null;
    if (label && label[1] !== place && !new RegExp(`^\\s+${place}\\b`).test(after)) continue;
    const sum = sums.find((x) => at >= x.from && at < x.to);
    if (sum && (at !== sum.at || (target.kind === "add-column" ? !sameOperands(target, sum.operands) : steps.some((st) => st.id !== target.id && sameOperands(st, sum.operands))))) continue;
    const before = sentence.slice(0, at);
    const written = /\b(?:wrote|write|writes|put|puts)\s+(?:down\s+)?(?:the\s+|a\s+|just\s+)?$/.test(before);
    if (otherDifference(target, steps, sentence, at, n, written)) continue;
    if (written && !placedIn && !("write" in target && target.write === n && !("total" in target && target.total === n))) {
      const lastTotal = [...before.matchAll(/\d+/g)].map((x) => Number(x[0])).at(-1);
      const shared = steps.some((st) => st.id !== target.id && (("write" in st && st.write === n) || ("total" in st && st.total === n)));
      if (shared && !("total" in target && target.total === lastTotal)) continue;
    }
    return true;
  }
  return false;
}

function ownTurn(s: Session, target: WorkedStep | null, value: AnswerValue, options: { earlier?: readonly string[]; shownToo?: boolean; text?: string; formToo?: boolean; ordered?: boolean } = {}): Blocker | null {
  const { earlier = [], shownToo = true, formToo = true, ordered = true } = options;
  const pkg = s.package;
  if (!pkg || !s.turn) return "not_said";
  if (s.turn.uncertain) return "uncertain";
  const last = s.turns.map((t) => t.speaker).lastIndexOf("maya");
  if (s.turns.slice(last + 1).some((t) => t.speaker === "child" && (t.alternatives?.length ?? 0) > 0)) return "uncertain";
  const opts = readOptionsFor(pkg);
  const raw = (options.text ?? s.turn.text).trim().replace(/[’‘]/g, "'").replace(/[“”]/g, "\"").replace(/'cause\b/gi, "because")
    .replace(/\b([a-z])(?:-\1)*-(?=\1)/gi, "");
  const lower = raw.toLowerCase();
  const steps = workSteps(pkg);
  if (target && ordered) {
    const first = steps.find((st) => !behind(s).includes(st.id) && !earlier.includes(st.id));
    if (first?.id !== target.id) return "order";
  }
 if (/\bmy\s+(?!answer\b|final\b|sum\b|total\b)[a-z]+\s+(?:is|was)\b/.test(lower)) return "other_person";
  if (SOURCE.test(lower)) return "other_person";
  for (const sentence of lower.split(/(?<=[.!?;\n])\s*/).filter((x) => !x.trim().endsWith("?"))) {
    const clauses = sentence.replace(/[.!;\n]+$/, "").split(/\s*,\s*|\s+(?:so|then|but)\s+/).map((c) => digitWords(c.trim())).filter(Boolean);
    const subjectOf = (k: number): boolean => (CONTINUES.test(clauses[k].replace(CLAUSE_LEAD, "").trim()) ? k === 0 || subjectOf(k - 1) : ownSubject(clauses[k]));
    for (const [k, clause] of clauses.entries()) {
      const holds = valuesIn(collapsed(clause), opts).some((v) => saidAs(v, value));
      const said = /\b(?:said|says|told|tells|saying)\b/.test(clause) && !/\byou (?:said|told)\b|\bi (?:said|told)\b/.test(clause);
      if ((holds || said) && !subjectOf(k)) return "other_person";
      if (holds && k > 0 && SUBJECTLESS.test(clause) && /\b(?:like|said|says|goes|went|saying|reckons|thinks|answered|told me|told us)$/.test(clauses[k - 1]) && !ownSubject(clauses[k - 1])) return "other_person";
    }
  }
  if (/(?:^|[.!?,]\s*)(?!ones|tens|hundreds|thousands|so|okay|ok|um|uh|oh|yes|yeah|well|first|then|answer|total|sum|step|result|product|difference|quotient|remainder|part|next|last|second|third|final|working|work)[a-z]+\s*:\s*\S/.test(lower)) return "other_person";
  if (formToo && NEAR.test(lower)) return "hedge";
  if (OTHER_PERSON.test(lower) || /\bsays\b|\b(?:ms|mr|mrs|miss|dr)\.?\s+[a-z]/.test(lower)) return "other_person";
  if (formToo && (OWN_HEDGE.test(lower) || readAnswer(raw, opts).choice)) return "hedge";
  if (saysGuess(raw)) return "guess";
  const kept = committedText(raw).trim().toLowerCase();
  if (OWN_NEGATION.test(kept.replace(/^(?:[\s,.!]*(?:no|nope|nah)\b[,.!]?)+/, "").replace(NEXT_STEP_DOUBT, " ").replace(/\b(?:i\s+)?(?:don't|do not|dont) know\b|\bnot (?:so |really |very |too )?sure\b|\bor not\b/g, " "))) return "negation";
  if (![...valuesIn(kept, opts), ...valuesIn(withoutExplanations(kept), opts)].some((v) => saidAs(v, value))) return "not_said";
  const text = (opts.fractions || /\bpoint\b/.test(kept) ? kept : digitWords(kept)).replace(/\s*(?:\.{2,}|…)\s*/g, " ");
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  const scope = target ? steps.filter((st) => st.id === target.id || earlier.includes(st.id)) : steps;
  const own = new Set<number>([...scope.flatMap((st) => stepNumbers(pkg, st)), ...(target ? [] : [...(opts.known ?? []), ...(pkg.answer.value.type === "number" ? [pkg.answer.value.value] : [])])]);
  const known = new Set<number>([...(opts.known ?? []), ...steps.flatMap((st) => stepNumbers(pkg, st)), ...(pkg.answer.value.type === "number" ? [pkg.answer.value.value] : [])]);
  const operandOptions = { ...opts, operands: true };
  const knownFractions = [...operandFractions(pkg), ...readNumbers(operationText(pkg.operation), operandOptions).values, ...steps.flatMap((st) => readNumbers(stepText(st, pkg.operation), operandOptions).values)]
    .filter((v) => v.type === "fraction" || v.type === "mixed");
  const isKnown = (v: AnswerValue) => saidAs(v, value) || saidAs(v, pkg.answer.value) || (v.type === "number" ? known.has(v.value) : knownFractions.some((k) => saidAs(v, k)));
  let echoed = false;
  for (const sentence of sentences) {
    const question = isQuestion(sentence);
    const body = sentence.replace(/[.!?]+$/, "").trim();
    for (const clause of withoutEchoes(body).split(/\s*[,;:]\s*/)) {
      const plain = clause.replace(/\bthank you\b/g, " ").replace(/\b(?:do|can|should|could|would|will|did) (?:i|we)\b/g, " ");
      const words = plain.replace(/[^\w'+]+/g, " ").split(/\s+/).filter(Boolean);
      if (/\b(?:can|could|will|would) you\b/.test(clause) || /\b(?:just say|say if|say whether|let me know|tell me if|tell me whether)\b/.test(clause) || asksMaya(words)) return "request";
    }
    const numbers = readNumbers(collapsed(body), opts);
    if (question && target) {
      const next = NEXT_QUESTION.test(body);
      const allowed = [...operandsOf(pkg.operation), ...(next ? [] : [...stepOperands(target), ...("carryIn" in target && target.carryIn > 0 ? [target.carryIn] : [])]), ...("carryOut" in target && target.carryOut > 0 ? [target.carryOut, 10] : [])];
      if (numbers.values.some((v) => v.type === "number" && !saidAs(v, value) && !allowed.includes(v.value))) return "other_number";
    }
    if (question) {
      if (formToo && (VALUE_QUESTION.test(body) || VALUE_QUESTION.test(body.split(/\s*,\s*/).at(-1) ?? ""))) return "asks_value";
      if (formToo && numbers.values.some((v) => saidAs(v, value)) && !NEXT_QUESTION.test(body)) return "asks_value";
    }
    if (formToo && !question && /(?:^|[\s,])(?:right|correct)$/.test(body) && numbers.values.some((v) => saidAs(v, value))) return "asks_value";
    if (new RegExp(ECHO_TAG.source).test(body)) echoed = true;
    for (const m of body.matchAll(ECHO_SAID)) {
      echoed = true;
      const after = body.slice((m.index ?? 0) + m[0].length);
      const end = ECHO_END.exec(after);
      const said = valuesIn(collapsed(end ? after.slice(0, end.index) : after), opts);
      if (formToo && !said.every((v) => saidAs(v, value) || (v.type === "number" && own.has(v.value)))) return "echo";
      if (!target && said.some((v) => saidAs(v, value))) return "copy";
      if (target && new Set(said.flatMap((v) => (v.type === "number" && placeValues(target).includes(v.value) ? [v.value] : []))).size > 1) return "other_number";
    }
  }
  const outside = collapsed(freeOfWorking(text, !!opts.fractions, !target));
  const rest = readNumbers(outside, opts);
  if (rest.unreadable || !rest.values.every(isKnown)) return "other_number";
  const statements = sentences.filter((x) => !isQuestion(x));
  const inStatement = (x: string) => [...valuesIn(withoutExplanations(x), opts), ...(target ? valuesIn(x, opts) : [])].some((v) => saidAs(v, value));
  if (!(formToo ? statements : sentences).some(inStatement)) return "not_said";
  const outsideExplanation = valuesIn(collapsed(withoutExplanations(text)), opts);
  if (!target ? !outsideExplanation.some((v) => saidAs(v, value)) : outsideExplanation.length === 0) return "not_said";
  if (!target && value.type === "number" && !opts.fractions) {
    const plain = text.replace(/[.!?]/g, " ");
    const ats = [...plain.matchAll(new RegExp(`(?<![\\d.])${value.value}(?!\\d|\\.\\d)`, "g"))];
    if (ats.length > 0 && ats.every((m) => /(?:\+|plus|add|added to|and|minus|-|−|dash|subtract|take away|times|x|×|multiplied by|divided by|less)\s*$/.test(plain.slice(0, m.index ?? 0)) || /^\s*(?:to the|squared|cubed)\b/.test(plain.slice((m.index ?? 0) + m[0].length)))) return "not_said";
  }
  const corrected = target?.kind === "subtract-column" ? correctedColumn(lower) : null;
  if (target && value.type === "number" && !ownOccurrence(pkg, target, value.value, corrected ?? digitWords((formToo ? statements : sentences).join(" ").replace(/\?/g, ".")))) return "not_said";
  const joined = opts.fractions ? text : (/\bpoint\b/.test(kept) ? kept : digitWords(joinCompounds(kept))).replace(MATH_PAUSE, " ");
  if (!target && value.type === "number" && !opts.fractions) {
    const sumText = joined;
    const first = sumText.search(new RegExp(`(?<![\\d.])${value.value}(?!\\d|\\.\\d)`));
    for (const m of sumText.matchAll(EQUATION)) if ((m.index ?? 0) > first && !isKnown(number(Number(m[3])))) return "other_number";
  }
  if (!target) {
    const stepValues = new Set(steps.flatMap(placeValues));
    const startsAnswer = (x: string, m: RegExpMatchArray) => {
      const first = value.type === "mixed" ? valuesIn(x.slice((m.index ?? 0) + m[0].length - m[1].length), opts)[0] : undefined;
      return first?.type === "mixed" && saidAs(first, value);
    };
    for (const x of statements) {
      for (const m of x.matchAll(/\b(?:my answer is|the answer is|answer's|final is|final answer is)\s+(\d+(?:\.\d+)?)(?!\d|[./]\d)/g)) {
        if (!saidAs(number(Number(m[1])), value) && !startsAnswer(x, m)) return "other_number";
      }
      for (const m of x.matchAll(/\b(?:answer is|answer's|it's|it is|so it's|so i got|i got|i get|i have|i still got|i still get|that's|that is)\s+(\d+(?:\.\d+)?)(?!\d|[./]\d)(?!\s+(?:for|in|from|to|on|at|into|under|with)\b)/g)) {
        const n = Number(m[1]);
        if (!saidAs(number(n), value) && !stepValues.has(n) && !startsAnswer(x, m)) return "other_number";
      }
    }
  }
  if (shownToo && target && shownStep(s, target)) return "copy";
  if (echoed && !target && steps.some((st) => (s.passed ?? []).includes(st.id))) return "copy";
  if (!target && value.type === "number") {
    const v = value.value;
    const tag = "(?:(?:just )?(?:like|as) you (?:said|told me|showed me|showed)|you (?:said|told me|showed me)(?: so)?)";
    if (new RegExp(`(?<![\\d.])${v}(?!\\d|\\.\\d)[,\\s!]+${tag}\\s*(?:[.!?]|$)|\\b${tag}[,\\s]+(?:it's\\s+|it is\\s+)?${v}(?!\\d|\\.\\d)`).test(text)) return "copy";
  }
  const groupMath = (words: string) => words.replace(MATH_PAUSE, " ").replace(/(\d),(?=\d{3}\b)/g, "$1").replace(MATH_NUMBER_RUN, run => {
    const whole = compoundRun(run);
    return whole !== null ? String(whole) : run.replace(NUMBER_RUN, part => String(plainNumber(part) ?? MATH_LITERALS[part] ?? part));
  }).replace(/\b(?:equal\s+)?groups?\s+of\b/g, " times ");
  const math = groupMath(kept);
  if (opts.fractions ? falseEquationResults(math, opts).length > 0 : [...math.matchAll(EQUATION)].some((m) => !trueEquation(m))) return "false_sum";
  for (const m of joined.matchAll(/(?=\b(\d+)\s+(?:is|equals|makes?|=)\s+(\d+)(?!\d|[./]\d))/g)) {
    const before = joined.slice(0, m.index ?? 0);
    if (/(?:\+|plus|and|add|added to|to|of|minus|-|−|take away|times|x|×|divided by|÷)\s*(?:the\s+)?$/.test(before)) continue;
    if (/\b(?:those|these|the|all|both|my|our)\s*$/.test(before)) continue;
    const list = /((?:\d+\s*,\s*)+)$/.exec(before);
    const sum = list ? [...list[1].matchAll(/\d+/g)].reduce((a, x) => a + Number(x[0]), Number(m[1])) : Number(m[1]);
    if (sum !== Number(m[2])) return "false_sum";
  }
  if (sentences.filter((x) => /^(?:(?:so|okay|ok|um|oh|yes|yeah)\b[,\s]*)*\d+(?:\.\d+)?[.!]*$/.test(x.trim())).length > 1) return "other_number";
  for (const x of sentences) {
    const words = collapsed(x.replace(/[.!?]+$/, "")).replace(/[,;]/g, " ").split(/\s+/).filter(Boolean);
    const ns = words.filter((w) => /^\d+(?:\.\d+)?$/.test(w)).map(Number);
    const answerN = pkg.answer.value.type === "number" ? pkg.answer.value.value : null;
    const soAnswer = words.length >= 3 && words.at(-2) === "so" && ns.at(-1) === answerN && (!target || steps.at(-1)?.id === target.id);
    const body = soAnswer ? ns.slice(0, -1) : ns;
    const column = target ?? (soAnswer ? steps.at(-1) : undefined);
    const listed = !!column && column.kind === "add-column" && body.length >= 2 && body.at(-1) === column.total && sameOperands(column, body.slice(0, -1));
    const answerAfter = (soAnswer && body.length === 1) || listed;
    if (!answerAfter && words.filter((w) => /^\d+(?:\.\d+)?$/.test(w)).length > 1 && words.every((w) => /^\d+(?:\.\d+)?$/.test(w) || /^(?:and|the|then|so|okay|ok|um|uh|oh|yes|yeah)$/.test(w))) return "other_number";
  }
  const before = readOptionsIn(s).saidBefore ?? [];
  for (const m of text.matchAll(/\balready\s+(?:said|got|told you)\s+(\d+)\b/g)) if (!before.includes(Number(m[1])) && !saidAs(number(Number(m[1])), value)) return "other_number";
  for (const sum of sumsIn(text)) {
    const columns = steps.filter((st) => st.kind === "add-column" && st.total === sum.total);
    if (columns.length > 0 && !columns.some((st) => sameOperands(st, sum.operands))) return "false_sum";
  }
  const valueish = new Set<number>([...steps.flatMap((st) => [...placeValues(st), ...("carryOut" in st ? [st.carryOut] : []), ...("carryIn" in st ? [st.carryIn] : [])]),
    ...operandsOf(pkg.operation), ...(pkg.answer.value.type === "number" ? [pkg.answer.value.value] : [])]);
  const pool = steps.flatMap(stepOperands).filter((n) => !valueish.has(n));
  if (pool.length > 0) {
    const described = collapsed(withoutEchoes(text));
    const count = new Map<number, number>();
    for (const m of described.matchAll(/\d+(?:\.\d+)?/g)) count.set(Number(m[0]), (count.get(Number(m[0])) ?? 0) + 1);
    for (const [n, times] of count) if (pool.includes(n) && times > pool.filter((x) => x === n).length) return "operand_twice";
  }
  const placed = (place: string) => steps.find((st) => "place" in st && st.place === place);
  const PLACE = `(?:the\\s+)?(${OWN_PLACES})(?:\\s+(?:column|place|part|digit|spot))?`;
  for (const sentence of statements) {
    for (const clause of sentence.split(/\s*[,;]\s*|\s+(?:and|but)\s+(?=(?:i\b|the\b|\d))/)) {
      const checks: { n: number; place: string; role: "value" | "write" | "carry" | "from" }[] = [];
      for (const m of clause.matchAll(new RegExp(`(?<![\\d.])(\\d+(?:\\.\\d+)?)\\s+(?:(?:ten|one)s?\\s+)?(?:(?:is|are|was|goes|go|stays|stay|went)\\s+)?(?:(in|for|into|to|under|on|at|from|with)\\s+)${PLACE}\\b`, "g"))) {
        const prep = m[2];
        const before = clause.slice(0, m.index ?? 0);
        const carries = /\b(?:carry|carried|carrying|kept|keep|added|add)\s+(?:over\s+|up\s+)?(?:the\s+|a\s+|that\s+)?$/.test(before);
        const writes = /\b(?:write|wrote|written|writing|put|puts|putting)\s+(?:down\s+)?(?:the\s+|a\s+|just\s+)?$/.test(before);
        const result = /\b(?:got|get|gets|have|has|had|make|makes|made|is|are|was|were|it's|that's|equals?)\s+(?:the\s+|a\s+)?$/.test(before);
        const role = prep === "from" ? "from" : prep === "with" || (carries && !writes) || (!writes && ["to", "into"].includes(prep)) ? "carry" : writes || (!result && ["in", "under", "at", "on"].includes(prep)) ? "write" : "value";
        checks.push({ n: Number(m[1]), place: m[3], role });
      }
      for (const m of clause.matchAll(new RegExp(`\\b${PLACE}\\s+(?:is|are|was|were|make|makes|made|gives?|equals?)\\s+(\\d+)\\b(?!\\s+(?:ten|one)s?\\b|\\s*(?:minus|plus|take away|times|[-+\u2212\u00d7]))`, "g"))) checks.push({ n: Number(m[2]), place: m[1], role: "value" });
      for (const m of clause.matchAll(new RegExp(`\\b(\\d+)\\s+(${OWN_PLACES})\\b(?!\\s+(?:plus|and|\\+|minus))`, "g"))) checks.push({ n: Number(m[1]), place: m[2], role: "write" });
      for (const m of clause.matchAll(new RegExp(`\\bfor\\s+${PLACE},?\\s+(?:i (?:got|get|have|wrote)|it's|it is|that's|that is)\\s+(\\d+)\\b`, "g"))) checks.push({ n: Number(m[2]), place: m[1], role: "value" });
      for (const c of checks) {
        if (!target && pkg.answer.value.type === "number" && c.n === pkg.answer.value.value) continue;
        const st = placed(c.place);
        if (!st) return "wrong_place";
        if (target && "write" in target && "place" in target && c.role === "write" && c.n === target.write && c.place !== target.place
          && !(placeValues(st).includes(c.n) && (behind(s).includes(st.id) || earlier.includes(st.id)))) return "wrong_place";
        const ok = c.role === "carry" ? "carryIn" in st && (st.carryIn === c.n || (st.carryIn > 0 && (c.n === 1 || c.n === 10)))
          : c.role === "from" ? placeValues(st).includes(c.n) || ("carryOut" in st && st.carryOut === c.n)
            : c.role === "write" ? "write" in st && st.write === c.n
              : placeValues(st).includes(c.n);
        if (!ok) return "wrong_place";
      }
    }
  }
  if (target && "place" in target) {
    const first = new RegExp(`\\b(?:add|added|do|did|start with|started with)\\s+(?:the\\s+)?(${OWN_PLACES})\\s+first\\b`).exec(text);
    if (first && first[1] !== target.place) return "order";
  }
  if (target) {
    const own = withoutEchoes(text).split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter((x) => x && !isQuestion(x));
    const operands = scope.flatMap((st) => [...stepOperands(st), ...("carryIn" in st && st.carryIn > 0 ? [st.carryIn] : [])]);
    const answer = pkg.answer.value.type === "number" ? pkg.answer.value.value : null;
    const lastStep = steps.at(-1)?.id === target.id;
    const whole = /\b(?:is|was) (?:the|my) (?:whole |final )?answer\b|\bthat's (?:the|my) (?:whole |final )?answer\b|\bthe whole answer\b|\bthe end\b|\b(?:i'?m|i am|we'?re|all) (?:done|finished)\b(?!\s+with)|^(?:(?:okay|ok|so|yay|and)[,\s]+)?(?:all )?(?:done|finished)[.!]*$|\b(?:everything|all of it|whole thing|that's it)\b/;
    const clauses = own.flatMap((x) => x.replace(/[.!?]+$/, "").split(/\s*[,;]\s*/)).map((c) => c.trim()).filter(Boolean);
    const holds = (c: string) => valuesIn(collapsed(c), opts).some((v) => saidAs(v, value));
    if (clauses.some((c, i) => whole.test(c) && (holds(c) || (i > 0 && holds(clauses[i - 1]) && !valuesIn(collapsed(c), opts).length)))) return "other_number";
    let valueSeen = false;
    for (const sentence of own) {
      const plain = sentence.replace(/[.!?]+$/, "");
      if (value.type === "number") {
        const v = value.value;
        if (new RegExp(`\\b(?:answer is|answer's|whole (?:sum|thing|answer) is)\\s+${v}\\b|\\b${v}\\s+is\\s+(?:my|the)\\s+(?:final\\s+)?answer\\b|\\b${v}\\s+for\\s+(?:the\\s+)?(?:whole|everything|all)\\b|\\b${v}\\b.*\\bso\\s+(?:it's|it is)\\s+${v}\\b`).test(plain)) return "other_number";
      }
      if (/\b(?:all of it|it all|the whole thing)\s+(?:goes|go|went)\b|\b(?:goes|go|went)\s+on\s+the\s+\d|\bgive\b/.test(plain)) return "claim";
      if ("write" in target && "carryOut" in target) {
        for (const m of plain.matchAll(new RegExp(`\\b(\\d+)\\s+(?:(?:goes|go|went|is)\\s+)?(down|under|below|at the bottom|up|on top|at the top|above|over)\\b(?!\\s+(?:the\\s+)?(?:${OWN_PLACES}))`, "g"))) {
          const n = Number(m[1]);
          if (/down|under|below|bottom/.test(m[2]) ? n !== target.write : n !== target.carryOut && !("carryIn" in target && target.carryIn > 0 && n === target.carryIn)) return "claim";
        }
      }
      let bare = 0;
      for (const part of plain.split(/\s*[,;]\s*|\s+(?=(?:so|then|and)\s)/)) {
        const led = /^so\b/.test(part.trim());
        const words = part.replace(/^(?:(?:so|then|and|okay|ok|um|oh|yes|yeah)\b\s*)+/g, "").trim();
        if (valueSeen && /^\d+(?:\s+(?:then|and)\s+\d+)*$/.test(words)) {
          const ns = words.split(/\s+(?:then|and)\s+/).map(Number);
          const said = ns.every((x) => saidAs(number(x), value));
          bare += said ? 1 : 0;
          if (!said && !ns.every((x) => operands.includes(x)) && !(led && lastStep && ns.length === 1 && ns[0] === answer)) return "other_number";
          if (bare > 1) return "other_number";
        }
        if (valuesIn(collapsed(part), opts).some((v) => saidAs(v, value))) valueSeen = true;
      }
    }
  }
  if (!target) {
    const carries = steps.flatMap((st) => ("carryOut" in st && st.carryOut > 0 ? [st.carryOut, 10] : []));
    const writes = [...steps.flatMap((st) => ("write" in st && typeof st.write === "number" ? [st.write] : [])), ...(pkg.answer.value.type === "number" ? [pkg.answer.value.value] : [])];
    for (const c of columnClaims(claimText(kept))) {
      if (c.value === null || claimPlaces(c.tail).length > 0 || /^\s*with\b/.test(c.tail)) continue;
      if (c.carry ? !carries.includes(c.value) : !writes.includes(c.value)) return "claim";
    }
  }
  if (target && "place" in target && "write" in target) {
    const claims = checkColumnClaims(pkg, target, pkg.steps, target, claimText(kept));
    if (claims !== "right") return "claim";
  }
  return null;
}
const PLACE_WORDS = new Set(["ones", "tens", "hundreds", "thousands", "tenths", "hundredths", "thousandths"]);

const IMPERATIVES = new Set(["show", "add", "start", "help", "do", "tell", "check", "explain", "give"]);
const REQUEST_LEAD = new Set(["now", "okay", "ok", "um", "uh", "oh", "well"]);
const STEP_LEAD = new Set(["then", "so", "and", "first", "next"]);
const NARRATED = new Set(["add", "added", "adding", "start", "started"]);

function asksMaya(words: readonly string[]): boolean {
  for (let i = 0; i < words.length; i++) {
    if (words[i] === "you" && words[i + 1] !== "showed" && words[i + 1] !== "taught") return true;
    if (["show", "tell", "give"].includes(words[i]) && (words[i + 1] === "me" || words[i + 1] === "us")) return true;
    if (["help", "explain", "please"].includes(words[i])) return true;
  }
  let i = 0;
  let led = false;
  for (; i < words.length; i++) {
    if (STEP_LEAD.has(words[i])) led = true;
    else if (!REQUEST_LEAD.has(words[i])) break;
  }
  const verb = words[i];
  if (verb === undefined) return false;
  if (led && NARRATED.has(verb)) {
    const next = words[i + 1];
    return !(next !== undefined && (plainNumber(next) !== null || PLACE_WORDS.has(next) || next === "the" || next === "with"));
  }
  return IMPERATIVES.has(verb);
}

const behind = (s: Session) => (s.passed?.length ? [...s.done, ...s.passed] : s.done);

function copiedStep(s: Session): string | null {
  const pkg = s.package;
  if (!pkg || !s.turn || s.turn.uncertain) return null;
  const steps = workSteps(pkg);
  const st = steps.find((x) => !behind(s).includes(x.id));
  if (!st || st.kind !== "add-column" || s.ladder.step !== st.id) return null;
  if (!shownStep(s, st.id)) return null;
  const just = justShown(s, st.id);
  if (just && onlyNextStepQuestions(s.turn.text, st.carryOut)) return st.id;
  if (ownTurn(s, st, number(st.total), { shownToo: false }) === null) return st.id;
  const body = stepTurnBody(s.turn.text, st.carryOut);
  if (body !== null && (stepForm(pkg, st, number(st.total), body) === "total" || (echoesShown(body, st.total) && (just || valuesIn(body).length > 0)))) return st.id;
  const after = steps[steps.indexOf(st) + 1];
  return copiesStep(st, after?.kind === "add-column" ? after : null, s.turn.text, exampleStepFor(s, st.id), just) ? st.id : null;
}

function justShown(s: Session, id: string): boolean {
  const last = s.prompt;
  if (!last || last.step !== id || last.key === "" || last.times === 0) return false;
  return last.shown === true || (last.top ?? last.level) >= 3;
}

function afterExample(s: Session, ladder: Ladder) {
  if (ladder.hint >= 3 && !(s.shows?.[ladder.step])) s.shows = { ...(s.shows ?? {}), [ladder.step]: 1 };
  if (!ownWayOut(s.package)) Object.assign(ladder, { hint: Math.min(ladder.hint, 1), unlocked: Math.min(ladder.unlocked, 2), failures: 0 });
  if (s.prompt) {
    const rest = { ...s.prompt, key: "", times: 0, floor: Math.min(s.prompt.floor, 1) };
    delete rest.shown;
    s.prompt = rest;
  }
}

function exampleStepFor(s: Session, id: string): Extract<WorkedStep, { kind: "add-column" }> | null {
  const at = s.package?.easierExample.steps.slice(0, s.exampleShown).find((x) => x.id === id);
  return at?.kind === "add-column" ? at : null;
}

type AddColumn = Extract<WorkedStep, { kind: "add-column" }>;
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const COPY_FILLER = /^(?:so|and|then|okay|ok|oh|um+|uh|yes|yeah|wait|now|but|alright|well)\b[,\s]*/;
const COPY_SOURCE = /^(?:you said(?: that)?(?: to)?|like you said|like you showed(?: me)?|you showed(?: me)?(?: to)?|like (?:in )?(?:your|the) example|like you did(?: in the example)?)\b[,\s]*/;
const COPY_TAIL = /(?:,?\s*\b(?:like (?:you said|you showed(?: me)?|(?:in )?(?:your|the) example|you did)|right|first|too|again|already|now))+$/;
const CHECK_TAG = /^(?:is that right|is it right|right|correct|is that correct|did i get it right|am i right|is that it|okay)$/;
const COPY_ACK = /^(?:i see|got it|i get it(?: now)?|i understand(?: now)?|i'?m ready|i'?ll try|thanks?|thank you|sorry)$/;
const HELP_STATEMENT = /^(?:i (?:still )?(?:don't|do not|didn't) (?:know|get|understand|see)|i'?m (?:still )?(?:stuck|lost|not sure|confused))\b/;

function copyClause(step: AddColumn, next: AddColumn | null, clause: string, question: boolean): "copy" | "weak" | "tag" | null {
  let c = clause.trim().replace(/[.!?]+$/, "").trim();
  for (let i = 0; i < 4; i++) c = c.replace(COPY_FILLER, "").replace(COPY_SOURCE, "");
  c = c.replace(COPY_TAIL, "").trim();
  if (c === "" || COPY_ACK.test(c) || (question && CHECK_TAG.test(c))) return "tag";
  c = c.replace(/^(?:so do i|then do i|do i|should i|can i|i should|i need to|i have to)\s+/, "");
  const place = escapeRe(step.place);
  if (new RegExp(`^(?:i (?:already )?(?:did|done|finished) (?:that|it|this|that one|that part|the ${place})|i've done (?:that|it|the ${place})|the ${place} (?:is|are) done)$`).test(c)) return "weak";
  const operands = (step.carryIn > 0 ? [...step.digits, step.carryIn] : step.digits).slice().sort((a, b) => a - b).join(",");
  const sum = wholeSum(c.replace(/^i (?:did|added|add)\s+/, ""));
  if (sum) return sum.sum === step.total && [...sum.operands].sort((a, b) => a - b).join(",") === operands ? "copy" : null;
  const total = new RegExp(`^(?:(?:i (?:already )?(?:got|get)|it's|it is|that's|that is|that makes|it makes)\\s+)?(.+?)(?: for (?:the ${place}|those|them|that))?$`).exec(c);
  if (total && plainNumber(total[1]) !== null) return plainNumber(total[1]) === step.total ? "copy" : null;
  const nextPlace = next ? escapeRe(next.place) : "tens";
  const parts = c.split(/\s+and\s+(?:then\s+)?/);
  const subject = "(?:(?:i|you)(?:'d| would| will|'ll| just| already| have| then)? )?";
  const write = new RegExp(`^${subject}(?:write|wrote|written|put)(?: down)? (?:the |a |just )?(\\S+)(?: down)?(?: (?:in|on|at|under|into) the (\\w+)(?: (?:column|place|spot))?)?$`);
  const goes = /^(?:the )?(\S+) goes (?:down|(?:in|at|under|on) the (\w+)(?: (?:column|place|spot))?)$/;
  const carry = new RegExp(`^${subject}(?:carry|carried|carrying|move|moved)(?: over| up)? (?:the |a )?(\\S+)(?: ten| one)?(?: (?:to|into|over to|up to|on|at|in|over) (?:the )?(\\w+)(?: (?:column|place|spot))?)?(?: (?:up top|on top|at the top))?$`);
  let written = false;
  for (const part of parts) {
    const w = write.exec(part) ?? goes.exec(part);
    if (w) {
      if (plainNumber(w[1]) !== step.write || (w[2] !== undefined && w[2] !== step.place)) return null;
      written = true;
      continue;
    }
    const k = carry.exec(part);
    if (k) {
      if (step.carryOut === 0 || plainNumber(k[1]) !== step.carryOut || (k[2] !== undefined && !new RegExp(`^(?:${nextPlace}|top)$`).test(k[2]))) return null;
      continue;
    }
    return null;
  }
  return written ? "copy" : "weak";
}

function copiesStep(step: AddColumn, next: AddColumn | null, text: string, example: AddColumn | null, just: boolean): boolean {
  const t = text.trim().replace(/[’‘]/g, "'").toLowerCase();
  if (t === "" || t.includes("\n")) return false;
  const place = new RegExp(`\\b${escapeRe(step.place)}\\b`);
  const nextNumbers = next ? [...next.digits, next.carryIn, next.total] : [];
  const most = 9 * step.digits.length + step.carryIn;
  const operands = (step.carryIn > 0 ? [...step.digits, step.carryIn] : step.digits).slice().sort((a, b) => a - b).join(",");
  const numbers = (x: string) => readNumbers(x.replace(/\b(\d+|one) tens?\b/g, "$1").replace(/\bthat one\b/g, "that")).values
    .map((v) => (v.type === "number" ? v.value : NaN));
  const asNext = (x: string) => {
    const stripped = x.replace(/^\s*(?:now|then|so|but|and|okay|ok)\b[,\s]*/, "");
    return [x, stripped, stripped.replace(/[,\s]+now(?=[?.!]*$)/, "")].some((y) => nextStepQuestion(y, step.carryOut));
  };
  const LEAD = /^(?:(?:and )?then|next|now|so|yes|yeah|i think|my answer|the answer)\b/;
  let copies = 0;
  let weak = 0;
  for (const sentence of t.split(/(?<=[.!?])\s+/).filter(Boolean)) {
    if (asNext(sentence)) continue;
    const question = /\?\s*$/.test(sentence);
    const body = sentence.replace(/[.!?]+$/, "").trim();
    const led = LEAD.test(body.replace(/^(?:okay|ok|oh|um+|uh)\b[,\s]*/, ""));
    for (const clause of body.split(/\s*[,;:]\s*|\s+(?=(?:so|then|but)\s)/).filter((c) => c.trim() !== "")) {
      const ex = /^(?:(?:so|and|okay|ok|oh)\b[,\s]*)*(?:like )?in (?:your|the) example,?\s*(?:you )?(.+)$/.exec(clause);
      const exampleKind = ex && example ? copyClause(example, null, ex[1], question) : null;
      const kind = ex ? (exampleKind === "copy" || exampleKind === "weak" ? "tag" : null) : copyClause(step, next, clause, question);
      if (kind === "copy") copies += 1;
      if (kind === "weak") weak += 1;
      if (kind !== null) continue;
      const c = clause.replace(COPY_FILLER, "");
      const said = numbers(c);
      if (place.test(clause) || said.some((n) => Number.isNaN(n))) return false;
      if (HELP_STATEMENT.test(c) && said.every((n) => n === step.carryOut) && !/\bcarr(?!y part)/.test(c)) continue;
      if (question && said.every((n) => n === step.carryOut || nextNumbers.includes(n))) continue;
      if (/\bcarr|\b(?:write|wrote|written|put)\b/.test(c) && !question) return false;
      if (!question && !led && !LEAD.test(clause.trim())) return false;
      const sum = wholeSum(c.replace(/^(?:i (?:did|added|add)|what is)\s+/, ""));
      if (sum && [...sum.operands].sort((a, b) => a - b).join(",") === operands) return false;
      if (sum && sum.operands.every((n) => nextNumbers.includes(n))) continue;
      if (said.some((n) => n <= most && n !== step.carryOut && !nextNumbers.includes(n))) return false;
    }
  }
  return copies > 0 || (weak > 0 && just);
}

function compareTurnHeard(s: Session, step: Extract<WorkedStep, { kind: "claim-compare" }>, value: AnswerValue, prior?: readonly string[]): boolean {
  const pkg = s.package;
  if (!pkg || !s.turn || s.turn.uncertain || s.done.includes(step.id)) return false;
  const body = wholeTurn(s.turn.text);
  const before = prior ?? stepsBeforeLastPart(pkg);
  if (body === null || before.some((id) => !s.done.includes(id))) return false;
  const copy = s.ladder.hint >= 3 && !!s.ladder.step && !before.includes(s.ladder.step);
  const total = saidAs(number(step.value), value);
  if (copy || !total) return false;
  const yes = wholeYes(body);
  if (yes) return !!s.stepAsked && saidAs(s.stepAsked, value) && (yes.value === null || saidAs(number(yes.value), s.stepAsked));
  const bare = wholeValue(body);
  if (bare !== null) return saidAs(number(bare), value);
  return compareEquationSaid(pkg, body, step.value);
}

function claimJudgedWrong(s: Session): boolean {
  if (!s.package || !s.turn) return false;
  const pkg = s.package;
  const st = workSteps(pkg).find((x) => !behind(s).includes(x.id));
  return !!st && (checkColumnClaims(pkg, st, pkg.steps, st, st.kind === "add-column" ? withoutNextStepQuestions(s.turn.text, st.carryOut) : s.turn.text) === "wrong" || carryPairs(pkg).some((x) => writesTotal(s.turn!.text, x.out)));
}

const rightFinalIn = (s: Session) => {
  const final = s.turn && s.package ? readAnswer(s.turn.text, readOptionsFor(s.package)).final : null;
  return !!final && rightForQuestion(s.package!, final);
};

type CreditStep = Extract<WorkedStep, { kind: "add-column" | "operate" | "read-digit" | "bigger" | "place-worth" }>;

function currentSteps(s: Session): CreditStep[] {
  const st = s.package ? workSteps(s.package).find((x) => !behind(s).includes(x.id)) : undefined;
  if (!st || !s.package) return [];
  const part = currentPart(s.package, st.id);
  const own = (st.kind === "operate" && (!!patternOf(s.package) || !!comparisonOf(s.package))) || st.kind === "add-column" || st.kind === "read-digit" || st.kind === "bigger" || st.kind === "place-worth";
  return [...(part ? [part] : []), ...(own ? [st] : [])];
}

const currentColumn = (s: Session): Extract<WorkedStep, { kind: "add-column" }> | null =>
  currentSteps(s).find((st): st is Extract<WorkedStep, { kind: "add-column" }> => st.kind === "add-column") ?? null;

function shownStep(s: Session, step: WorkedStep | string): boolean {
  const id = typeof step === "string" ? step : step.id;
  if ((s.shows?.[id] ?? 0) > 0 || (s.ladder.step === id && s.ladder.hint >= 3)) return true;
  return typeof step !== "string" && step.kind === "operate" && s.ladder.hint >= 3 && !!s.package && partIdOf(s.package, s.ladder.step) === step.id;
}

const totalOf = (st: CreditStep) =>
  number(st.kind === "operate" ? st.value : st.kind === "add-column" ? st.total : st.kind === "read-digit" ? st.digit : partsStepTotal(st));

function confirmTarget(s: Session): { step: CreditStep; total: AnswerValue } | null {
  if (!s.turn || !s.package || (patternOf(s.package) && hedgedTurn(s))) return null;
  const column = currentColumn(s);
  if (column && statementAsked(s, column, s.turn.text)) return { step: column, total: totalOf(column) };
  const opts = readOptionsFor(s.package);
  const values = valuesIn(s.turn.text, opts);
  if (values.length !== 1 || readAnswer(s.turn.text, opts).kept.length !== 1 || !confirmWordsOnly(s.turn.text)) return null;
  const step = currentSteps(s).find((st) => saidAs(values[0], totalOf(st)));
  return step ? { step, total: totalOf(step) } : null;
}

function stepConfirmable(s: Session): AnswerValue | null {
  return confirmTarget(s)?.total ?? null;
}

const VALUE_CHECK = /^(?:(?:so|okay|ok|um|uh|oh)\b[,\s]*)?(?:is (?:that|it|this) (?:right|correct)|am i right|right|correct|did i get it right|did i do it right)$/;

function statementAsked(s: Session, step: Extract<WorkedStep, { kind: "add-column" }>, text: string): boolean {
  const t = text.trim().replace(/’/g, "'");
  if (t.includes("\n")) return false;
  const sentences = t.split(/(?<=[.!?])\s+/).filter(Boolean);
  let end = sentences.length;
  while (end > 0 && sentences[end - 1].trim().endsWith("?") && VALUE_CHECK.test(sentences[end - 1].trim().toLowerCase().replace(/[?]+$/, "").trim())) end--;
  return end > 0 && end < sentences.length && ownTurn(s, step, number(step.total), { text: sentences.slice(0, end).join(" ") }) === null;
}

function stepSaidUnheard(s: Session): boolean {
  const target = confirmTarget(s);
  if (!target || !s.turn || shownStep(s, target.step) || stepTurnHeard(s, target.step, target.total)) return false;
  const read = turnRead(s);
  return !(read.final && read.sure && rightForQuestion(s.package!, read.final));
}

function claimResultUnheard(s: Session): boolean {
  return claimResultAsked(s) !== null;
}

function claimResultUnconfirmable(s: Session): boolean {
  const pkg = s.package;
  const st = pkg && s.turn ? workSteps(pkg).find((x) => x.kind === "claim-compare") : undefined;
  if (!pkg || !s.turn || st?.kind !== "claim-compare" || claimConfirm(claimTurn(s)) !== null) return false;
  const values = valuesIn(s.turn.text, readOptionsFor(pkg));
  return values.length === 1 && saidAs(number(st.value), values[0]) && !claimStepConfirmable(s.turn.text, st.value);
}

function claimResultAsked(s: Session): AnswerValue | null {
  const pkg = s.package;
  const st = pkg ? workSteps(pkg).find((x) => x.kind === "claim-compare" && !s.done.includes(x.id)) : undefined;
  if (!pkg || !s.turn || st?.kind !== "claim-compare" || s.solved !== null || (s.ladder.step === st.id && s.ladder.hint >= 3)) return null;
  const value = number(st.value);
  return claimStepConfirmable(s.turn.text, st.value) && !stepTurnHeard(s, st, value) ? value : null;
}

function stepOnlyTurn(s: Session): boolean {
  const steps = currentSteps(s);
  if (steps.length === 0 || !s.turn || !s.package || stepSaidUnheard(s)) return false;
  const opts = readOptionsFor(s.package);
  if (columnClaims(s.turn.text).length > 0) return !rightFinalIn(s);
  const final = readAnswer(s.turn.text, opts).final;
  return final ? steps.some((st) => answersStep(st, final)) && !rightForQuestion(s.package, final) : valuesIn(s.turn.text, opts).some((v) => steps.some((st) => answersStep(st, v)));
}

function heldStepNow(s: Session): { step: string; value: AnswerValue } | null {
  const st = currentColumn(s);
  if (!st || !s.turn || !s.package || s.solved !== null) return null;
  const value = number(st.total);
  return checkAnswers(s, [{ value, step: st.id, verdict: "right" }], [])?.held ? { step: st.id, value } : null;
}

const FORM_BLOCKERS: readonly Blocker[] = ["hedge", "asks_value", "echo"];

function formHeld(s: Session, reading: Reading): AnswerValue | null {
  const pkg = s.package;
  if (!pkg || !s.turn || s.solved !== null || reading.help || reading.stop || reading.safety || listsMultiples(s)) return null;
  const text = s.turn.text;
  if (asksForHelp(text) || saysStuck(text) || saysGuess(text) || claimJudgedWrong(s) || doubtCheckDue(s, s.ladder.step) !== null) return null;
  if (new RegExp(`\\b(?:${OWN_PLACES})\\b`, "i").test(text)) return null;
  if (/\b(?:why|how|what|where|when|which)\b/i.test(text) && /\?/.test(text)) return null;
  const said = valuesIn(text, readOptionsFor(pkg));
  const st = workSteps(pkg).find((x) => !behind(s).includes(x.id));
  const candidates: [WorkedStep | null, AnswerValue][] = [
    ...(st && !shownStep(s, st) ? stepAnswers(st).slice(0, 1).map((v): [WorkedStep, AnswerValue] => [st, v]) : []),
    [null, pkg.answer.value],
  ];
  for (const [target, value] of candidates) {
    if (!said.some((v) => saidAs(v, value))) continue;
    const blocker = ownTurn(s, target, value);
    if (blocker === null || !FORM_BLOCKERS.includes(blocker) || ownTurn(s, target, value, { formToo: false }) !== null) continue;
    const offered = offersFor(s, "confirm", { steps: [], done: s.done, checked: [], rightResult: false, equal: null }).some((o) => o.line === "confirm.heard" && o.slots.heard === valueText(value));
    if (offered) return value;
  }
  return null;
}

function loopGuard(s: Session): "confirm" | "climb" | "repeat" | null {
  if (!s.turn || !s.package) return null;
  const prev = s.heldStep;
  const held = prev ? heldStepNow(s) : null;
  if (prev && held && held.step === prev.step) {
    if (prev.asked) return "climb";
    const text = s.turn.text;
    const offered = offersFor(s, "confirm", { steps: [], done: s.done, checked: [], rightResult: false, equal: null })
      .some((o) => o.line === "confirm.heard" && o.slots.heard === valueText(held.value));
    const named = columnClaims(text).length > 0 || claimPlaces(text).length > 0;
    return offered && !named && s.confirmTries < 2 && !claimJudgedWrong(s) ? "confirm" : "climb";
  }
  const last = s.prompt;
  if (!last || last.step !== s.ladder.step || copiedStep(s) !== null) return null;
  if (last.shown) return "repeat";
  return last.times >= ((last.top ?? last.level) >= 3 ? 1 : 2) ? "repeat" : null;
}

const CARRY_LINES_FREE = 2;
const carryLinesLeft = (s: Session, step: string) => (s.carryLines?.[step] ?? 0) < CARRY_LINES_FREE;

const PROMPT_ROW_ENDS: readonly Act[] = ["open", "clarify", "example_step", "try_target", "accept_answer", "give_answer", "ask_write", "close"];

function promptKey(p: Proposal, chosen: readonly { line: string }[]): string | null {
  const lines = chosen.map((o) => o.line);
  return p.act === "guide" && p.step !== undefined && p.level !== undefined ? `${p.step}|${p.level}|${lines.join(",")}` : null;
}

function repeatWayOut(s: Session): "example_step" | "close" {
  return s.package && s.exampleShown < s.package.easierExample.steps.length && !exampleRevealsAnswer(s) ? "example_step" : "close";
}

function nextHint(s: Session): number | null {
  const above = sayableHints(s).filter((level) => level > s.ladder.hint);
  return above.length > 0 ? Math.min(...above) : null;
}

function equalAnswer(s: Session): ChildAnswer | null {
  const pkg = s.package;
  if (!pkg || !s.turn || s.solved !== null || s.scopeDue || hedgedTurn(s)) return null;
  const read = turnRead(s);
  if (!read.final || !read.sure || read.choice || !isEqualForm(pkg, read.final)) return null;
  const answer: ChildAnswer = { value: read.final, step: "result", verdict: "wrong" };
  return checkAnswers(s, [answer], []) === null ? answer : null;
}

const checkedAnswer = (s: Session, a: ChildAnswer): boolean =>
  (a.problem ?? "target") === "target" && (a.verdict === "right" || a.step === "result") && checkAnswers(s, [a], []) === null;

function heardAnswers(given: Session): ChildAnswer[] {
  const session = afterTrade(given);
  const pkg = session.package;
  if (!pkg || !session.turn || session.scopeDue) return [];
  const read = turnRead(session);
  if (read.choice) return [];
  const found: ChildAnswer[] = [];
  const steps = workSteps(pkg);
  const earlier: string[] = [];
  for (const st of [...steps.filter((x) => x.kind === "claim-compare"), ...steps.filter((x) => x.kind !== "claim-compare")]) {
    if (behind(session).includes(st.id)) continue;
    const value = stepAnswers(st).find((v) => stepTurnHeard(session, st, v, earlier));
    if (!value) continue;
    found.push({ value, step: st.id, verdict: "right" });
    earlier.push(st.id);
  }
  const current = steps.find((st) => st.id === session.ladder.step);
  if ((isSpot(pkg) || patternOf(pkg)) && current && found.length === 0 && committedTurn(session, current.id) && !notClear(session, {}) && read.final?.type === "number" &&
      !stepAnswers(current).some((value) => equivalent(value, read.final!))) {
    found.push({ value: read.final, step: current.id, verdict: "wrong" });
  }
  const copiedValue = read.final && workSteps(pkg).some((st) => (session.passed ?? []).includes(st.id) && stepAnswers(st).some((value) => equivalent(value, read.final!)));
  if (session.solved === null && currentStep(pkg, closeParts(pkg, behind(session))) === "result" && !sessionClaim(pkg) &&
      read.final && read.sure && !rightForQuestion(pkg, read.final) && !partOfRemainder(pkg, read.final) && !copiedValue && committedValue(session, { value: read.final, step: "result", verdict: "wrong" }) && !notClear(session, {}) &&
      wholeTurn(session.turn.text) !== null && sentenceCount(session.turn.text) === 1 && !helpInWords(session.turn.text) &&
      !hedgedTurn(session) && takenBack(session.turn.text, readOptionsIn(session)) === null && !copiesShown(session) && !copiesShownTry(session)) {
    found.push({ value: read.final, step: "result", verdict: "wrong" });
  }
  const body = wholeTurn(session.turn.text);
  const equated = body !== null && /^(.+?)\s+(?:is|equals|makes?)\s+(.+)$/.exec(body);
  const twoNumbers = !!equated && plainNumber(equated[1]) !== null && plainNumber(equated[2]) !== null;
  const final = [read.final, ...read.kept].find((v): v is AnswerValue => !!v && rightForQuestion(pkg, v));
  const numericFinal = !!final && ["number", "fraction", "mixed"].includes(final.type);
  if (session.solved === null && final && numericFinal && !twoNumbers && ownTurn(session, null, final) === null) found.push({ value: final, step: "result", verdict: "right" });
  if (session.solved === null && read.final && !["number", "fraction", "mixed"].includes(read.final.type) && read.sure && !twoNumbers && !notClear(session, {}) && !saysGuess(session.turn.text) && rightForQuestion(pkg, read.final)) found.push({ value: read.final, step: "result", verdict: "right" });
  const heard: ChildAnswer[] = [];
  for (const a of found) if (checkAnswers(session, [a], [], heard.filter((h) => h.step !== "result").map((h) => h.step)) === null) heard.push(a);
  return heard;
}

export function gaveRightWhole(s: Session): boolean {
  if (!s.package || s.solved !== null || !s.turn) return false;
  const heard = heardAnswers(s);
  const whole = heard.find((x) => x.step === "result" && x.verdict === "right");
  if (!whole) return false;
  const last = workSteps(s.package).at(-1)?.id;
  return !isMixedOperation(s.package.operation) || !heard.some((x) => x.step !== "result" && x.step !== last && x.verdict === "right" && equivalent(x.value, whole.value));
}

function askedStepOf(s: Session): { step: string; value: number } | null {
  const pkg = s.package;
  if (!pkg || !isTutorQuestion(pkg)) return null;
  const maya = s.turns.findLast((t) => t.speaker === "maya");
  const question = maya ? sentencesOf(maya.text).filter((x) => /\?\s*$/.test(x)).at(-1) : undefined;
  return question ? askedOperationStep(pkg, question) : null;
}

function askedStepSaid(s: Session, step: WorkedStep, value: number, earlier: readonly string[]): boolean {
  if (!s.turn || s.turn.uncertain) return false;
  const text = s.turn.text;
  if (text.includes("?") || /\banswer\b/i.test(text) || helpInWords(text) || saysStuck(text) || unreadNumberRuns(text).length > 0 || childSaysFalse(text) || hedgedTurn(s) || saysGuess(text)) return false;
  const opts = readOptionsIn(s);
  const sentences = sentencesOf(text);
  const holding = sentences.filter((x) => valuesIn(x, opts).length > 0 || /\d/.test(x));
  if (holding.length !== 1 || holding[0] !== sentences.at(-1)) return false;
  const values = valuesIn(holding[0], opts);
  if (values.length !== 1 || values[0].type !== "number" || values[0].value !== value) return false;
  const read = readAnswer(holding[0], opts);
  if (!read.sure || read.final?.type !== "number" || read.final.value !== value) return false;
  const blocker = ownTurn(s, step, number(value), { earlier });
  if (blocker === null) return true;
  const correction = sentences.slice(0, -1).join(" ").replace(/[’‘]/g, "'").trim();
  return blocker === "negation" && /^(?:wait[,!\s]+)?(?:that(?:'s| is) wrong|i (?:got|said) (?:it|that) wrong)[.!]?$/i.test(correction) &&
    ownTurn(s, step, number(value), { earlier, text: holding[0] }) === null;
}

function keptReading(session: Session, refused: readonly unknown[], answers: readonly ChildAnswer[]): Reading {
  if (!session.turn) return {};
  const kept: Reading = {};
  for (const raw of refused) {
    const p = withoutNulls(raw);
    const r = isObject(p) && isObject(p.reading) ? p.reading : {};
    if (r.offTopic === true) kept.offTopic = true;
    if (r.writing === true) kept.writing = true;
    if (r.unsafeRequest === true) kept.unsafeRequest = true;
    if (r.help === "more" || r.help === "show") kept.help = r.help;
    if (r.paper === "written") kept.paper = "written";
  }
  if (answers.length > 0) { delete kept.offTopic; delete kept.writing; }
  if (session.scopeDue) delete kept.unsafeRequest;
  if (!saysWritten(session.turn.text)) delete kept.paper;
  return kept;
}

export function fallbacks(given: Session, refused: readonly unknown[] = []): Proposal[] {
  if (tutorTeachingNow(given)) {
    const end = endReply(given);
    if (end) return [{ kind: "math", say: end === "yes" ? TUTOR_GOODBYE_YES : TUTOR_GOODBYE, act: "close" } as unknown as Proposal];
    const text = tutorFallbackText(given.package!, given.done, given.solved !== null, openAsked(given));
    return [{ kind: "math", say: text, act: "guide" } as unknown as Proposal];
  }
  return codeProposals(given, refused);
}

function codeProposals(given: Session, refused: readonly unknown[] = [], plan?: ModelOutput): Proposal[] {
  if (given.outcome || given.expect !== "maya") return [];
  const secret = secretReplies(given);
  const session: Session = secret ? { ...given, replies: secret } : given;
  const pkg = session.package;
  const yes = yesAnswer(session);
  const modelAnswers = plan?.reading?.answers?.length ? plan.reading.answers : null;
  const kept = modelAnswers ?? (yes ? [yes] : plan ? [] : keptAnswers(session, refused));
  const named = plan ? (plan.reading ?? {}) : keptReading(session, refused, kept);
  const heard = plan || yes || named.offTopic || named.unsafeRequest ? [] : heardAnswers(session)
    .filter((a) => !kept.some((k) => k.step === a.step && (k.problem ?? "target") === "target"));
  const equalSaid = plan || yes || named.offTopic || named.unsafeRequest || [...kept, ...heard].some((a) => checkedAnswer(session, a)) ? null : equalAnswer(session);
  const found = equalSaid ? [equalSaid] : [...kept, ...heard];
  const answers = comparisonOf(pkg) ? comparisonAnswers(session, found) ?? [] : !yes && sessionClaim(pkg) ? spotAnswers(pkg, claimAnswers(claimTurn(session), found, session.solved !== null && session.lastResult === "right"), session.done) ?? [] : found;
  const keptFields: Reading = plan ? (({ answers: _a, ...rest }) => (void _a, rest))(plan.reading ?? {}) : keptReading(session, refused, answers);
  const said = answers.filter((a) => isAnswerValue(a.value));
  const reading: Reading | undefined = said.length > 0 || Object.keys(keptFields).length > 0 ? { ...keptFields, ...(said.length > 0 ? { answers: said } : {}) } : undefined;
  const checked: Checked[] = [];
  if (pkg && answers.length > 0) checkAnswers(session, answers, checked);
  const rightResult = checked.some((c) => c.problem === "target" && c.answer.step === "result" && c.answer.verdict === "right");
  const wrongResult = checked.some((c) => c.problem === "target" && c.answer.step === "result" && c.answer.verdict === "wrong");
  const s: Session = { ...session, ...(wrongResult ? { solved: null } : {}), ...(keptFields.paper ? { paper: "child_confirmed" as const } : {}) };
  const equal = equalIn(pkg, checked);
  const done = pkg ? closeParts(pkg, workSteps(pkg).map((st) => st.id)
    .filter((id) => equal !== null || session.done.includes(id) || checked.some((c) => c.problem === "target" && c.answer.step === id && c.answer.verdict === "right")
      || claimResultDone(pkg, [...session.done, ...checked.filter((c) => c.problem === "target" && c.answer.verdict === "right").map((c) => c.answer.step)]))) : [];
  const regroup = pkg ? regroupAfter(s, checked, done) : { due: [], said: [] };
  const copied = copiedStep(session);
  const passed = [...(session.passed ?? []), ...(copied ? [copied] : [])];
  const ladderStep = pkg ? guideStep(pkg, [...done, ...passed], regroup) : "result";
  const view: View = { steps: [ladderStep], done, checked, rightResult, equal, regroup: pendingRegroup(regroup), regroupSaid: regroup.said, regroupTimes: regroup.times };
  const actsReading: Reading = { ...(reading ?? {}), ...(answers.length > 0 ? { answers } : {}) };
  const misses = finalMisses(s, checked);
  const allowedActs = (gate(s, {}) ?? actsNow(s, actsReading, rightResult, done.length > 0, misses)).acts;
  const checkDue = ladderStep === s.ladder.step && doubtCheckDue(s, ladderStep) !== null;
  const wayOut = !rightResult && s.solved === null && !checkDue && ladderStep === s.ladder.step && loopGuard(s) === "repeat" && nextHint(s) === null && allowedActs.includes(repeatWayOut(s)) ? repeatWayOut(s) : null;
  const acts = wayOut ? [...new Set(allowedActs.map((a) => (a === "guide" ? wayOut : a)))] : allowedActs;
  const read = session.turn && pkg ? turnRead(session) : null;
  const doubtful = !rightResult && s.solved === null && pkg !== null && read?.final != null && !read.sure && rightForQuestion(pkg, read.final) ? read.final : null;
  const solved = s.solved !== null || rightResult;
  const column = currentColumn(session);
  const askedStatement = !!column && answers.length === 0 && !!pkg && !!session.turn && statementAsked(session, column, session.turn.text) && stepSaidUnheard(session);
  const unheard = askedStatement || refused.flatMap(answersOf).some((a) => !answers.some((k) => k.step === a.step) && checkAnswers(session, [a], [])?.unheard === true);
  const claimPkg = sessionClaim(pkg) !== null;
  const exampleFirst = claimPkg && claimExampleDue(s) && claimHelpOnly(s, reading ?? {}, rightResult);
  const doubt = given.conversational ? session.turn?.uncertain === true : doubtful || unheard;
  const writtenNow = given.conversational && solved && !!session.turn && saysWritten(session.turn.text);
  const rank = (a: Act) => (writtenNow && a === "close" ? -2 : exampleFirst && a === "example_step" ? -1 : (solved && a === "ask_write") || (doubt && a === "confirm") ? FALLBACK_ORDER.indexOf("guide") - 0.5 : a === wayOut ? FALLBACK_ORDER.indexOf("guide") : FALLBACK_ORDER.indexOf(a));
  const offered = given.conversational && acts.some((a) => a !== "confirm") ? acts.filter((a) => a !== "confirm") : acts;
  const order = plan ? [plan.act] : [...new Set(unheard && !given.conversational && s.opened && s.turn && s.confirmTries < 2 && s.solved === null && !rightResult ? [...offered, "confirm" as Act] : offered)].sort((a, b) => rank(a) - rank(b)).filter((a) => a !== "accept_answer" || rightResult);
  const make = (act: Act, offers: LineOffer[], extra: Partial<Proposal> = {}): Proposal => ({
    version: PROPOSAL_VERSION, act, parts: offers.map((o) => ({ line: o.line, slots: o.slots })), ...extra, ...(reading ? { reading } : {}),
    ...(plan?.draw ? { draw: plan.draw } : {}),
  });
  const byLevel = (offers: LineOffer[]) => [...offers].sort((a, b) => (a.level ?? 0) - (b.level ?? 0));
  return order.flatMap((act) => {
    const offers = offersFor(s, act, view).filter((o) => !o.requires || meets(o.requires, view, s.package));
    const free = offers.filter((o) => !o.requires);
    let lineSets: Proposal[];
    switch (act) {
      case "guide": {
        const fresh = done.filter((id) => !session.done.includes(id) && !(pkg && partCovered(pkg, done, id))).at(-1);
        const judge = offers.find((o) => o.line === "check.equal") ?? offers.find((o) => o.line === "check.right_step" && o.slots.step === fresh) ??
          offers.find((o) => o.line === "check.not_yet" && o.slots.step === ladderStep) ??
          (claimPkg && checked.some((c) => c.problem === "target" && c.answer.step === "result" && c.answer.verdict === "wrong")
            ? offers.find((o) => o.line === "check.not_yet" && o.slots.step === "result") : undefined);
        const due = (view.regroup ?? []).some((c) => c.at === ladderStep);
        const hint = ladderStep === s.ladder.step ? helpHint(s) : -1;
        const own = reading?.help === undefined && claimResultUnconfirmable(session);
        const target = reading?.help === "show" ? 3 : !plan && (equal || (s.equalForm && ladderStep === "result" && s.solved === null)) ? 1 : session.turn && !own && !(given.conversational && !plan) ? hint + 1 : 0;
        const lv = (o: LineOffer) => o.level ?? 0;
        const levelled = [...byLevel(free).filter((o) => lv(o) >= target), ...byLevel(free).filter((o) => lv(o) < target).reverse()];
        const why = asksWhyIn(s) && carryLinesLeft(s, ladderStep);
        const whyRank = (o: LineOffer) => (o.line === "step.why" ? 3 : o.line === "step.point" && (o.level ?? 0) <= hint + 1 ? 2 : o.line === "step.regroup" ? 1 : 0);
        const help = levelled.sort((a, b) => (due ? Number(b.line === "step.regroup") - Number(a.line === "step.regroup")
          : why ? whyRank(b) - whyRank(a)
          : claimPkg ? Number(a.line.startsWith("question.")) - Number(b.line.startsWith("question.")) : 0));
        const lead = offers.find((o) => o.line === "check.guess") ?? offers.find((o) => o.line === "check.together");
        const asks = lead ? byLevel(free).filter((o) => o.slots.step === ladderStep && (o.line === "step.operation" || o.line === "step.invite")).reverse() : [];
        const sets = [...asks.map((h) => [lead!, h]), ...(judge ? help.map((h) => [judge, h]) : []), ...help.map((h) => [h])];
        const want = plan?.level ?? null;
        const located = plan ? turnFacts(session).some((f) => f.misconception && f.step === ladderStep) : false;
        const levelOf = (set: LineOffer[]) => set.at(-1)!.level ?? 0;
        const score = (set: LineOffer[]) => (located && set.some((o) => o.line === "step.order" || o.line === "step.regroup") ? 0 : 100) +
          (want === null ? 0 : levelOf(set) === want ? 0 : levelOf(set) < want ? 10 + want - levelOf(set) : 20 + levelOf(set) - want);
        const ordered = plan ? sets.map((set, i) => ({ set, i })).sort((a, b) => score(a.set) - score(b.set) || a.i - b.i).map((x) => x.set) : sets;
        lineSets = ordered.map((set) => make(act, set, { step: ladderStep, level: levelOf(set) as HintLevel }));
        break;
      }
      case "example_step": {
        const at = offers.find((o) => o.line === "example.step") ?? offers.find((o) => o.line === "example.intro");
        lineSets = at ? [make(act, offers, { step: at.slots.step })] : [];
        break;
      }
      case "accept_answer":
        lineSets = offers.filter((o) => o.line === "answer.right").map((o) => make(act, [o]));
        break;
      case "ask_write":
        lineSets = [...offers.filter((o) => o.line !== "answer.right"), ...offers.filter((o) => o.line === "answer.right")]
          .map((o) => make(act, [o], { understanding: "uncertain" }));
        break;
      case "close":
        lineSets = s.state === "CONTENT_HOLD" ? [make(act, offers)] : [...(!gate(s, reading ?? {}) && ((acts.length === 1 && acts[0] === "close") || wayOut === "close") && free.some((o) => o.line === "close.stuck") && free.some((o) => o.line === "close.together") ? [make(act, [free.find((o) => o.line === "close.stuck")!, ...(pkg && closeExpressionContainsAnswer(pkg.operation, pkg.answer.value) ? [] : [free.find((o) => o.line === "close.together")!])])] : []), ...byLevel(free).map((o) => make(act, [o], o.slots.step ? { step: o.slots.step } : {}))];
        break;
      case "confirm":
        {
          const stepTotal = unheard ? stepConfirmable(s) ?? claimResultAsked(s) : loopGuard(session) === "confirm" ? heldStepNow(session)!.value : null;
          const first = doubtful ?? stepTotal;
          const fits = (o: LineOffer) => Number(o.line === "confirm.heard" && !!first && o.slots.heard === valueText(first));
          lineSets = [...free].reverse().sort((a, b) => fits(b) - fits(a)).map((o) => make(act, [o]));
        }
        break;
      default:
        lineSets = byLevel(free).map((o) => make(act, [o], o.slots.step ? { step: o.slots.step } : {}));
    }
    const group = PHRASE_GROUPS.find((g) => PHRASE_ACTS[g].includes(act));
    return [
      ...lineSets,
      ...(group ? [{ version: PROPOSAL_VERSION, act, parts: [{ warm: group }], ...(reading ? { reading } : {}) } as Proposal] : []),
      { version: PROPOSAL_VERSION, act, parts: [], ...(reading ? { reading } : {}) } as Proposal,
    ];
  });
}

export function nameRecent(s: Session): string | null {
  const name = s.variety.name?.trim();
  if (!name) return null;
  const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
  return s.turns.filter((t) => t.speaker === "maya").slice(-2).some((t) => re.test(t.text)) ? name : null;
}

export function withoutName(text: string, name: string): string {
  const n = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text
    .replace(new RegExp(`(^|[.!?]\\s+)${n},\\s*([a-z])`, "gi"), (_m, lead: string, c: string) => `${lead}${c.toUpperCase()}`)
    .replace(new RegExp(`\\s*,\\s*${n}(?=[.!?,;:])`, "gi"), "")
    .replace(new RegExp(`\\s+${n}(?=[.!?,;:])`, "gi"), "")
    .replace(/\s+,/g, ",").replace(/,([.!?])/g, "$1").replace(/\s{2,}/g, " ").trim();
}

export function clearStop(text: string): boolean {
  const sentences = text.toLowerCase().replace(/[’]/g, "'").split(/[.!?]+/).map((x) => x.replace(/[,]/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
  if (sentences.length === 0) return false;
  const filler = /\b(?:maya|please|now|okay|ok|um+|uh+|so|well|just|really)\b/g;
  return sentences.every((x) => STOP_SENTENCES.has(x.replace(filler, " ").replace(/\s+/g, " ").trim()));
}

const STOP_SENTENCES: ReadonlySet<string> = new Set([
  "stop", "i want to stop", "i wanna stop", "i'd like to stop", "can we stop", "could we stop", "can i stop", "let's stop",
  "we can stop", "i want to quit", "i quit", "bye", "bye bye", "goodbye", "good bye", "see you", "see you later",
  "i have to go", "i need to go", "i gotta go", "can i go", "i'm done for today", "i am done for today",
  "i don't want to do this anymore", "i don't want to do this any more", "i do not want to do this anymore",
  "i don't want to do math anymore", "i don't want to do this", "no more",
]);

export const PATIENT_LINES = ["Take your time, {name}.", "No rush. I'm here when you're ready."] as const;

export function fillerTurn(text: string): boolean {
  const t = text.toLowerCase().replace(/[’]/g, "'").trim();
  if (t === "" || /\d|\?/.test(t) || valuesOf(t).length > 0) return false;
  const rest = t.replace(/\b(?:u+m+|u+h+|h+m+|e+r+m*|well|okay|ok|so|wait|hold on|hang on|one sec(?:ond)?|just a (?:sec(?:ond)?|minute|moment)|give me (?:a|one) (?:sec(?:ond)?|minute|moment)|a sec|let me think|i'?m thinking|i am thinking|thinking|still thinking|i'?m still thinking|maya|please)\b/g, " ");
  return rest.replace(/[\s.,!…-]+/g, "") === "";
}

function plainReading(raw: unknown): unknown {
  return isObject(raw) && isObject(raw.reading) ? { ...raw, reading: withoutDefaults(raw.reading) } : raw;
}

function outputProblem(raw: unknown): string | null {
  if (!isObject(raw) || typeof raw.say !== "string") return "the output is an object with `say`";
  const { say: _say, kind: _kind, gate, ...rest } = raw;
  void _say;
  void _kind;
  if (gate !== undefined && !(TUTOR_GATES as readonly unknown[]).includes(gate)) return `the gate is one of ${TUTOR_GATES.join(", ")}`;
  return proposalProblem({ ...rest, version: PROPOSAL_VERSION, parts: [] });
}

const GREETING_WORDS = /\b(?:maya|hi+|hello+|hey+|hiya|good (?:morning|afternoon|evening)|there|(?:are|is) (?:you|any(?:one|body)|some(?:one|body)) (?:there|here)|can you hear me|what (?:do|should) (?:i|we) do(?: now| here| first)?)\b/g;

function openerIn(text: string): "greeting" | "filler" | null {
  const words = text.toLowerCase().replace(/[’]/g, "'").replace(/\?/g, " ");
  const rest = words.replace(GREETING_WORDS, " ");
  if (!fillerTurn(`${rest}.`)) return null;
  return rest === words || /\b(?:think|wait|hold|hang|sec|min|mom)/.test(rest) ? "filler" : "greeting";
}

function sayHello(s: Session, effects: Effect[], act: "open" | "wait") {
  const text = spokenQuestion(helloLine(s.package!.text));
  delete s.helloDue;
  effects.push({ kind: "say", act, text });
  s.turns.push({ at: s.now!, speaker: "maya", text, state: s.state, act });
  waitForChild(s);
}

function openConversation(s: Session, effects: Effect[], quiet: boolean) {
  const pkg = s.package!;
  if (quiet) s.helloDue = true;
  else {
    const text = openingLine(pkg, s.confirmWorkbook && pkg.ref.source === "workbook" ? { page: pkg.ref.page, number: pkg.ref.question } : undefined);
    effects.push({ kind: "say", act: "open", text });
    s.turns.push({ at: s.now!, speaker: "maya", text, state: "OPEN", act: "open" });
  }
  const columns = s.noBoard ? null : columnsOf(s, "target");
  if (columns) {
    s.batches += 1;
    effects.push({ kind: "board", batch: { transactionId: `${s.callId}-b${s.batches}`, commands: [columns] } });
    s.boardRoles = { ...s.boardRoles, question: "target" };
  }
  s.opened = true;
  waitForChild(s);
}

export interface TurnFact {
  text: string;
  numbers: SayValue[];
  step?: string;
  misconception?: "O1" | "O3";
  wrong?: SayValue;
  mixed?: { text: string; whole: number; part: SayValue };
  equalForm?: true;
  form?: SayValue[];
  early?: true;
}

function sayValues(v: AnswerValue): SayValue[] {
  switch (v.type) {
    case "number":
    case "quantity":
      return [numberValue(v.value)];
    case "fraction":
      return [fractionValue(v.numerator, v.denominator)];
    case "mixed":
      return [fractionValue(v.whole * v.denominator + v.numerator, v.denominator), fractionValue(v.numerator, v.denominator)];
    case "remainder":
      return [numberValue(v.quotient), numberValue(v.remainder)];
    case "time":
      return [timeValue(v.hours, v.minutes)];
    case "compound":
      return v.parts.map((x) => numberValue(x.value));
    default:
      return [];
  }
}

function printedValues(pkg: OperationPackage): SayValue[] {
  const out = [...valuesOf(pkg.text), ...valuesOf(operationText(pkg.operation))];
  for (const n of operandsOf(pkg.operation)) {
    const digits = String(n).replace(/[^0-9]/g, "").split("").map(Number);
    const whole = String(Math.trunc(Math.abs(n))).length;
    digits.forEach((d, i) => {
      out.push(numberValue(d));
      if (i < whole) out.push(numberValue(d * 10 ** (whole - 1 - i)));
    });
  }
  return out;
}

const topAndBottom = (v: SayValue): SayValue[] => (/^[0-9]+[/][0-9]+$/.test(v.key) ? v.key.split("/").map((x) => numberValue(Number(x))) : []);

const fractionParts = (pkg: OperationPackage): SayValue[] =>
  isFractionQuestion(pkg) ? [1, ...printedValues(pkg).flatMap((v) => (/^\d+\/\d+$/.test(v.key) ? v.key.split("/").map(Number) : []))].map(numberValue) : [];

const partsOf = (v: AnswerValue): SayValue[] => (v.type === "fraction" ? [v.numerator, v.denominator] : v.type === "mixed" ? [v.whole, v.numerator, v.denominator] : []).map(numberValue);

const ownFraction = (v: AnswerValue): SayValue | null => (v.type === "mixed" && v.numerator < v.denominator ? fractionValue(v.numerator, v.denominator) : null);

const valueIn = (v: SayValue, list: readonly SayValue[]) => list.some((x) => sameSayValue(v, x));

export function turnFacts(s: Session): TurnFact[] {
  const pkg = s.package;
  if (!pkg || !s.turn || tradeOnly(s)) return [];
  const printed = printedValues(pkg);
  const steps = workSteps(pkg);
  const credited = new Set([...s.done, ...(s.passed ?? [])]);
  const facts: TurnFact[] = [];
  const seen: SayValue[] = [];
  const known = steps.flatMap((st) => [...stepAnswers(st).flatMap(sayValues), ...valuesOf(stepText(st, pkg.operation))]);
  const spoken = valuesOf(s.turn.text);
  const partway = isMixedOperation(pkg.operation) ? [...pkg.operation.operands, ...partialResults(pkg.operation)].flatMap((x) => sayValues(x).slice(0, 1)) : [];
  const equations = sentencesOf(s.turn.text).flatMap((x) => equationsOf(x));
  const results = equations.map((e) => e.result);
  const said = equations.flatMap((e) => e.operands.filter((o) => !results.some((r) => sameSayValue(r, o))).map(({ key, q }) => ({ key, q })));
  for (const v of valuesIn(s.turn.text, readOptionsFor(pkg))) {
    if (v.type !== "number" && v.type !== "fraction" && v.type !== "mixed") continue;
    const sv = sayValues(v)[0];
    if (!sv || valueIn(sv, seen)) continue;
    seen.push(sv);
    const vt = valueText(v);
    const bare = valuesIn(s.turn.text, readOptionsFor(pkg)).length === 1;
    if (!bare && (valueIn(sv, printed) || valueIn(sv, said))) continue;
    const part = ownFraction(v);
    const mixed = v.type === "mixed" && part !== null && valueIn(numberValue(v.whole), spoken) && valueIn(part, spoken) ? { text: vt, whole: v.whole, part } : null;
    if (!mixed && !valueIn(sv, spoken)) continue;
    if (rightForQuestion(pkg, v)) {
      facts.push({ text: `${vt} is the right final answer.`, numbers: [sv] });
      continue;
    }
    if (isEqualForm(pkg, v) && sameFinal(s, v)) {
      const form = simplestWords(pkg);
      facts.push({ text: `${vt} is the right amount for the whole question, but not in ${form} yet: tell the child warmly that ${vt} is the right amount, then ask them to write it in ${form}. Do not say the answer in ${form}.`, numbers: mixed ? [sv, numberValue(mixed.whole), mixed.part] : [sv], equalForm: true, form: partsOf(v) });
      continue;
    }
    const fits = steps.find((st) => !credited.has(st.id) && stepAnswers(st).some((a) => equivalent(a, v)));
    if (fits) {
      const heard = heardAnswers(s).some((a) => a.step === fits.id && equivalent(a.value, v));
      facts.push({ text: heard ? `${vt} is right for the step "${fits.id}", and the child said it as their answer.`
        : `${vt} would be right for the step "${fits.id}", but the child asked it or was not sure: confirm it warmly in your own words, naming the step and ${vt} ("Are you saying ${vt} for ...?"), and do not say it is right yet.`, numbers: [sv], step: fits.id });
      continue;
    }
    if (valueIn(sv, printed)) continue;
    const misread = misconceptionOf(s, v, sv, vt);
    if (misread) {
      facts.push(misread);
      continue;
    }
    const early = wholesEarly(pkg, credited, equations, sv);
    if (early) {
      facts.push(early);
      continue;
    }
    if (isEqualForm(pkg, v) || valueIn(sv, known) || (mixed && valueIn(sv, partway) && !forgotCarry(pkg, mixed.whole))) continue;
    facts.push({ text: mixed ? `${vt} is not right for the whole question.` : `${vt} is not right for the step "${s.ladder.step}".`, numbers: [sv], step: s.ladder.step, wrong: sv, ...(mixed ? { mixed } : {}) });
  }
  return facts;
}

function wholesEarly(pkg: OperationPackage, credited: ReadonlySet<string>, equations: ReturnType<typeof equationsOf>, sv: SayValue): TurnFact | null {
  const borrow = pkg.steps.find((st) => st.kind === "borrow-whole");
  const wholes = pkg.steps.find((st) => st.kind === "combine-wholes");
  if (borrow?.kind !== "borrow-whole" || wholes?.kind !== "combine-wholes" || credited.has(borrow.id)) return null;
  const [from, take] = [borrow.whole, wholes.wholes[1]];
  const left = numberValue(from - take);
  const said = equations.some((e) => !e.negated && e.ops.length === 1 && e.ops[0] === "-" && sameSayValue(e.operands[0], numberValue(from)) && sameSayValue(e.operands[1], numberValue(take)) && sameSayValue(e.result, left));
  if (!said || !sameSayValue(sv, left)) return null;
  return { text: `${from} - ${take} = ${from - take} is true, but ${from - take} is not the whole-number part of the answer: the fractions still need 1 whole from the ${from}.`, numbers: [sv, numberValue(from), numberValue(take)], early: true };
}

const forgotCarry = (pkg: OperationPackage, whole: number): boolean =>
  pkg.steps.some((st) => st.kind === "regroup-fraction" && st.whole === whole);

function misconceptionOf(s: Session, v: AnswerValue, sv: SayValue, vt: string): TurnFact | null {
  const pkg = s.package!;
  const credited = new Set([...s.done, ...(s.passed ?? [])]);
  const steps = workSteps(pkg);
  {
    let found: TurnFact | null = null;
    for (const st of steps) {
      if (credited.has(st.id) || v.type !== "number") continue;
      if (st.kind === "subtract-column" && st.regrouped && st.bottom !== null) {
        const have = st.top - (st.lent ? 1 : 0);
        if (have >= 0 && have < st.bottom && v.value === st.bottom - have) {
          found = {
            text: `${vt} is ${st.bottom} - ${have}: the child took the smaller digit from the larger. In the ${st.place}, ${have} is smaller than ${st.bottom}, so the ${st.place} need a regroup: ${have + 10} - ${st.bottom}.`,
            numbers: [sv, numberValue(st.bottom), numberValue(have), numberValue(have + 10)], step: st.id, misconception: "O1", wrong: sv,
          };
          break;
        }
      }
      if (st.kind === "add-column" && st.carryIn > 0) {
        const without = st.total - st.carryIn;
        const bare = valuesIn(s.turn!.text, readOptionsFor(pkg)).length === 1;
        if (bare && (v.value === without || v.value === without % 10)) {
          found = { text: `${vt} leaves out the carried ${st.carryIn} in the ${st.place}.`, numbers: [sv, numberValue(st.carryIn)], step: st.id, misconception: "O3", wrong: sv };
          break;
        }
      }
    }
    return found;
  }
}

const misconceptionAt = (s: Session, step: string) => turnFacts(s).some((f) => f.misconception === "O1" && f.step === step);

function hiddenOf(s: Session, released: boolean): { forbidden: SayValue[]; answer: SayValue[]; hidden: string[] } {
  if (released) return { forbidden: [], answer: [], hidden: [] };
  const pkg = s.package!;
  const printed = printedValues(pkg);
  const credited = new Set([...s.done, ...(s.passed ?? [])]);
  const known = workSteps(pkg).filter((st) => credited.has(st.id)).flatMap((st) => [...stepAnswers(st).flatMap(sayValues), ...valuesOf(stepText(st, pkg.operation))]);
  const open = workSteps(pkg).filter((st) => !credited.has(st.id));
  const forbidden = open.flatMap((st) => stepAnswers(st).flatMap(sayValues)).filter((v) => !valueIn(v, printed) && !valueIn(v, known));
  const answer = released ? [] : sayValues(pkg.answer.value).filter((v) => !valueIn(v, printed));
  const hidden = [...open.flatMap((st) => equationKeysOf(stepText(st, pkg.operation))), ...(released ? [] : equationKeysOf(`${operationText(pkg.operation)} = ${valueText(pkg.answer.value)}.`))];
  return { forbidden, answer, hidden };
}

function sayRules(before: Session, after: Session, p: Proposal, planned: string): SayRules {
  const pkg = after.package;
  const facts = turnFacts(before);
  const released = after.solved !== null || after.lastResult === "right";
  const children = before.turns.filter((t) => t.speaker === "child").map((t) => t.text);
  const example = pkg && (after.exampleIntroduced || after.exampleShown > 0)
    ? [...valuesOf(operationText(pkg.easierExample.operation)), ...valuesOf(pkg.easierExample.text), ...pkg.easierExample.steps.slice(0, after.exampleShown).flatMap((st) => [...valuesOf(stepText(st, pkg.easierExample.operation)), ...stepAnswers(st).flatMap(sayValues)]),
      ...(after.exampleShown >= pkg.easierExample.steps.length ? sayValues(pkg.easierExample.answer) : [])] : [];
  const credited = pkg ? workSteps(pkg).filter((st) => after.done.includes(st.id) || (after.passed ?? []).includes(st.id))
    .flatMap((st) => [...stepAnswers(st).flatMap(sayValues), ...valuesOf(stepText(st, pkg.operation))]) : [];
  const { forbidden, answer, hidden } = pkg ? hiddenOf(after, released) : { forbidden: [], answer: [], hidden: [] };
  const wrong = [...(p.reading?.answers ?? []).filter((a) => a.verdict === "wrong" && (a.problem ?? "target") === "target" && !(a.step === "result" && pkg && isEqualForm(pkg, a.value))).flatMap((a) => sayValues(a.value)),
    ...facts.flatMap((f) => (f.wrong ? [f.wrong] : []))];
  const show = (p.act === "guide" && (p.level ?? 0) >= 3) || p.act === "example_step";
  const asked = p.act === "confirm" && after.heardAsked ? sayValues(after.heardAsked)[0] ?? null : null;
  return {
    allowed: [
      ...(pkg ? printedValues(pkg) : []), ...(pkg ? fractionParts(pkg) : []), ...credited, ...example, ...children.flatMap(valuesOf), ...(pkg && isFractionQuestion(pkg) ? [...children.flatMap(valuesOf).flatMap(topAndBottom), fractionValue(1, 2)] : []), ...facts.flatMap((f) => f.numbers),
      ...(released && pkg ? [...sayValues(pkg.answer.value), ...partsOf(pkg.answer.value), ...(pkg.answer.value.type === "mixed" ? [numberValue(pkg.answer.value.whole + 1)] : [])] : []),
    ],
    shown: valuesOf(planned),
    shownEquations: equationKeysOf(planned),
    shownSentences: sentencesOf(planned),
    forbidden, answer, hidden,
    wrong: released ? [] : wrong,
    mustAsk: asked,
    confirming: asked,
    wordLimit: before.shorter ? 25 : show ? 45 : 35,
    noBoard: after.noBoard === true,
    accepting: p.act === "accept_answer" || released,
    closing: p.act === "close",
    noQuestion: p.act === "example_step" && !!pkg && after.exampleShown < pkg.easierExample.steps.length,
    needsSubstance: !!before.turn && valuesOf(before.turn.text).length > 0 && ["guide", "confirm", "accept_answer", "try_target"].includes(p.act),
    noIntro: before.conversational === true && before.opened && !p.reading?.aboutMaya,
    ...(pkg ? leakRules(before, after, planned, released) : {}),
    ...stanceRules(before, after, p, released, wrong.length > 0),
    ...columnRules(before),
    ...(pkg ? { childDid: childDidOf(before, pkg) } : {}),
    equalForms: [
      ...facts.filter((f) => f.equalForm).flatMap((f) => [...f.numbers, ...(f.form ?? [])].map((v) => v.key)),
      ...(after.equalForm && !released ? [...sayValues(after.equalForm), ...partsOf(after.equalForm)].map((v) => v.key) : []),
      ...(pkg ? credited.filter((v) => v.key.includes("/") && valueIn(v, answer) && !answer.some((a) => a.key === v.key)).map((v) => v.key) : []),
    ],
    ...(pkg && isFractionQuestion(pkg) && before.turn && (trueRemark(before.turn.text) || (wrong.length === 0 && facts.some((f) => f.early || f.equalForm)) || dividesForm(before.turn.text, before.equalForm ?? null)) ? { trueRemark: true } : {}),
    ...(pkg && !released ? { ownPart: ownPartOf(facts, children.flatMap(valuesOf), pkg) } : {}),
  };
}

function dividesForm(text: string, form: AnswerValue | null): boolean {
  const said = valuesOf(text);
  if (!form || (form.type !== "fraction" && form.type !== "mixed") || said.length !== 1 || !said[0].q || said[0].q[1] !== 1 || /[?]|n['’]t|not/i.test(text)) return false;
  const by = said[0].q[0];
  return by > 1 && /divid|goes into|go into/i.test(text) && form.numerator % by === 0 && form.denominator % by === 0;
}

function trueRemark(text: string): boolean {
  const said = sentencesOf(text.replace(/[’]/g, "'")).filter((x) => valuesOf(x).length > 0);
  const only = (x: string) => { const found = valuesOf(x); return found.length === 1 && found[0].q ? found[0].q[0] / found[0].q[1] : null; };
  return said.length > 0 && said.every((x) => {
    const cannot = /^(.*?)(?:can't|cannot|can not) (?:take|subtract) (.+) from (.+?)[.!]*$/i.exec(x);
    const compared = /^(.+?) (?:is|are) (smaller|less|lower|bigger|greater|larger|more) than (.+?)[.!]*$/i.exec(x);
    const [a, b] = cannot ? [only(cannot[2]), only(cannot[3])] : compared ? [only(compared[1]), only(compared[3])] : [null, null];
    if (a === null || b === null || (cannot && valuesOf(cannot[1]).length > 0)) return false;
    return cannot || !/^(?:smaller|less|lower)$/i.test(compared![2]) ? a > b : a < b;
  });
}

function ownPartOf(facts: readonly TurnFact[], heard: readonly SayValue[], pkg: OperationPackage): SayRules["ownPart"] {
  const right = pkg.answer.value;
  const part = ownFraction(right);
  const said = facts.find((f) => f.wrong && f.mixed)?.mixed;
  if (right.type !== "mixed" || !part) return null;
  const own = said ? (sameSayValue(said.part, part) ? said.part : undefined) : heard.findLast((v) => sameSayValue(v, part));
  return { fraction: own?.key ?? null, whole: String(right.whole), wholeRight: said?.whole === right.whole };
}

function childDidOf(s: Session, pkg: OperationPackage): ChildDid {
  const turns = s.turns.filter((t) => t.speaker === "child").map((t) => t.text);
  const text = turns.join(" ").replace(/[−–]/g, "-");
  const parts = (v: SayValue): SayValue[] => [v, ...(v.q ? [{ key: `${v.q[0]}/${v.q[1]}`, q: v.q }] : []), ...(/^\d+\/\d+$/.test(v.key) ? v.key.split("/").map((x) => numberValue(Number(x))) : [])];
  const said = [...turns.flatMap(valuesOf), ...(s.turn ? valuesIn(s.turn.text, readOptionsFor(pkg)).flatMap(sayValues) : [])].flatMap(parts);
  const kind = pkg.operation.kind;
  const [a, b] = (pkg.operation.operands as unknown[]).flatMap((v) => (v && typeof v === "object" ? sayValues(v as AnswerValue).slice(0, 1) : []));
  const tops = [a, b].map((v) => Number(v?.key.split("/")[0]));
  const reached = (sign: 1 | -1) => !a?.q || !b?.q || said.some((v) => sameSayValue(v, fractionValue(a.q![0] * b.q![1] + sign * b.q![0] * a.q![1], a.q![1] * b.q![1])) || v.key.split("/")[0] === String(Math.abs(tops[0] + sign * tops[1])));
  return {
    said,
    neverSubtracted: kind === "fraction-add" && !/-|\b(?:minus|take|took|taken|taking|away|subtract\w*|less)\b/i.test(text) && !reached(-1),
    nothingYet: s.done.length === 0 && said.length === 0 && !/\bI(?:'ve| have)?\s+(?:(?:just|already|only)\s+)?(?:[a-z]+ed|did|done|made|took|got|put|cut|split|wrote|found)\b/i.test(text.replace(/[’]/g, "'")),
    neverAdded: kind === "fraction-subtract" && !/\+|\b(?:plus|add\w*|sum|together)\b/i.test(text) && !reached(1),
  };
}

function leakOperands(st: WorkedStep): number[] {
  if (st.kind === "subtract-column") return st.bottom === null ? [] : [st.top - (st.lent ? 1 : 0) + (st.regrouped ? 10 : 0), st.bottom];
  if (st.kind === "add-column") return [...st.digits, ...(st.carryIn > 0 ? [st.carryIn] : [])];
  if (st.kind === "multiply-digit") return st.top === null ? [] : [st.top, st.multiplier];
  return stepOperands(st);
}

function leakRules(before: Session, after: Session, planned: string, released: boolean): Pick<SayRules, "openSteps" | "answerPlaces"> {
  const pkg = after.package!;
  if (released) return {};
  const shownEq = equationKeysOf(planned);
  const open = workSteps(pkg).filter((st) => !after.done.includes(st.id) && !(after.passed ?? []).includes(st.id) && !equationKeysOf(stepText(st, pkg.operation)).some((k) => shownEq.includes(k)));
  const openSteps = open.flatMap((st) => {
    const result = stepAnswers(st).flatMap(sayValues)[0];
    const operands = leakOperands(st);
    return result && operands.length ? [{ operands: operands.map(numberValue), result, current: st.id === after.ladder.step, ...("place" in st && typeof st.place === "string" ? { place: st.place } : {}) }] : [];
  });
  const answer = pkg.answer.value;
  const digits = answer.type === "number" && Number.isInteger(answer.value) && answer.value >= 10 ? String(answer.value).split("").map(Number) : [];
  const names = ["ones", "tens", "hundreds", "thousands"];
  const answerPlaces = digits.map((d, i) => [d, names[digits.length - 1 - i]] as [number, string]).filter(([, place]) => !!place);
  void before;
  return { openSteps, ...(answerPlaces.length >= 2 ? { answerPlaces } : {}) };
}

function stanceRules(before: Session, after: Session, p: Proposal, released: boolean, wrongNow: boolean): Pick<SayRules, "stance" | "laterPlaces"> {
  const pkg = after.package;
  if (!pkg || !before.turn || p.act === "confirm" || before.solved !== null) return {};
  const gained = after.done.some((id) => !before.done.includes(id)) || (released && before.solved === null);
  const stance = gained ? "right" : wrongNow ? "wrong" : "none";
  const steps = workSteps(pkg);
  const at = steps.findIndex((st) => st.id === before.ladder.step);
  const here = steps[at] && "place" in steps[at] ? (steps[at] as { place: string }).place : null;
  const laterPlaces = at === -1 ? [] : [...new Set(steps.slice(at + 1).flatMap((st) => ("place" in st && typeof st.place === "string" && st.place !== here ? [st.place] : [])))];
  return { stance, laterPlaces };
}

export function codeStance(s: Session): "wrong" | "right" | "none" {
  if (!s.package || !s.turn) return "none";
  if (scopedMiss(s)) return "wrong";
  const asked = askedStance(s);
  if (asked) return asked;
  if (heardAnswers(s).some((a) => a.verdict === "right")) return "right";
  return turnFacts(s).some((f) => f.wrong) ? "wrong" : "none";
}

function askedPart(s: Session, said: number): { id: string | undefined; value: number | undefined } {
  const step = askedStepOf(s);
  const part = step ? null : askedStep(s.package!, s.turns, said);
  return { id: step?.step ?? stepFacts(s.package!).find((st) => part?.asks.startsWith(`the ${st.place} `))?.id, value: step?.value ?? part?.value };
}

function askedStance(s: Session): "right" | "wrong" | null {
  if (!s.tutor || !s.package || !s.turn || s.turn.uncertain || s.solved !== null) return null;
  const text = s.turn.text;
  if (/\banswer\b/i.test(text) || text.includes("?") || helpInWords(text) || saysStuck(text) || hedgedTurn(s) || saysGuess(text) || childSaysFalse(text) || mentionsExample(text) || unreadNumberRuns(text).length) return null;
  if (workSteps(s.package).some((st) => st.kind === "add-column") && !/\b(?:seconds|minutes)\b/i.test(s.package.text) && valuesIn(text.replace(PAUSE, " "), readOptionsIn(s)).length === 0) return null;
  const { read, committed } = committedRead(s);
  if (!committed || !read.sure || read.final?.type !== "number" || sentenceCount(text) !== 1 || valuesIn(text, readOptionsIn(s)).length !== 1 || wholeTurn(text) === null) return null;
  const maya = s.turns.findLast(t => t.speaker === "maya");
  if (!maya || mentionsExample(maya.text)) return null;
  const { id, value } = askedPart(s, read.final.value);
  if (read.final.value === value && saysOtherColumn(s, id, value)) return null;
  return value === undefined ? null : read.final.value === value || rightForQuestion(s.package, read.final) ? "right" : "wrong";
}

function vocabExtra(s: Session): ReadonlySet<string> {
  const pkg = s.package;
  return new Set(pkg ? wordsOf(`${pkg.text} ${pkg.easierExample.text}`) : []);
}

function reviewNeeded(sentence: string, s: Session, rules: Pick<SayRules, "stance">): boolean {
  if (exactSafe(sentence)) return false;
  if (rules.stance === "wrong" && PRAISE_WORDS.test(sentence)) return true;
  return !mathOnly(sentence, vocabExtra(s)) && !closedMathSentence(sentence, s);
}

function columnRules(s: Session): Pick<SayRules, "columnSteps" | "heardColumn"> {
  if (!s.package) return {};
  const columnSteps: NonNullable<SayRules["columnSteps"]>[number][] = [];
  for (const st of workSteps(s.package)) {
    const state = { current: st.id === s.ladder.step, done: s.done.includes(st.id) || (s.passed ?? []).includes(st.id) };
    if (st.kind === "subtract-column" && st.bottom !== null) {
      columnSteps.push({ ...state, operands: [st.top - (st.lent ? 1 : 0) + (st.regrouped ? 10 : 0), st.bottom], op: "minus", place: st.place });
    } else if (st.kind === "add-column" && st.carryIn === 0 && st.digits.length === 2) {
      columnSteps.push({ ...state, operands: [st.digits[0], st.digits[1]], op: "plus", place: st.place });
    }
  }
  return { columnSteps, heardColumn: heardColumnOf(s.turn?.text ?? "") };
}

const HEARD_HEDGES = new Set(["i'm not sure i heard that right", "hmm, i'm not sure i heard that right"]);
const SAID_CONFIRM = /^did you say (\d+)(?: for (?:the|that|this) answer)?\?$/i;
const plainTurnRead = new WeakMap<Session, boolean>();

function closedMathSentence(sentence: string, s: Session): boolean {
  const text = sentence.trim().replace(/[’]/g, "'");
  const hedge = HEARD_HEDGES.has(text.replace(/[.!]+$/, "").toLowerCase());
  const confirm = SAID_CONFIRM.exec(text);
  const column = columnSentenceTruth(text, columnRules(s), { doneOnly: true, exactForm: true });
  if (!hedge && !confirm && column !== true) return false;
  if (!s.turn) return false;
  let plain = plainTurnRead.get(s);
  if (plain === undefined) { plain = plainMathTurn({ ...s, turn: { ...s.turn, uncertain: false } }); plainTurnRead.set(s, plain); }
  if (!plain) return false;
  if (hedge) return true;
  if (confirm) return valuesOf(s.turn.text).some((v) => v.key === String(Number(confirm[1])));
  return column === true;
}

export function hideName(text: string, name: string | null | undefined): string {
  const n = name?.trim();
  return n ? redactChildName(text, n, "{name}") : text;
}

const nameWordsOf = (s: Session): number => Math.max(1, s.variety.name?.trim().split(/\s+/).length ?? 1);

export function fillName(text: string, s: Session): string {
  const name = s.variety.name?.trim();
  if (!name || nameRecent(s)) return withoutName(text, "{name}");
  return text.replace(/\{name\}/g, name);
}


const CODE_WORD_LINES: readonly string[] = ["redirect.decline", "about.ai", "about.no_secret"];

const PLAN_REFUSALS: readonly RefusalCode[] = ["line_not_offered", "free_talk_in_math_turn", "math_line_not_last", "invalid_proposal", "turn_too_long", "missing_disclosure", "fixed_reply_first", "hint_too_high", "same_hint_again", "board_not_code", "board_not_allowed", "board_wrong_problem"];

const ASKS_TUTOR = /\b(?:help|explain|why|how|teach|show|understand|get it|confus\w*|stuck|again|what)\b/i;

export function tutorTeachingNow(s: Session, reading: Reading = {}): boolean {
  return !!s.tutor && !!s.package && !s.outcome && s.expect === "maya" && isTeaching(s.state) && s.state !== "OPEN" && tutorGate(s, reading) === null;
}

function tutorGate(s: Session, reading: Reading): Allowed | null {
  const g = gate(s, reading);
  if (g?.code === "scope_first" && s.scopeDue === "other_topic" && !reading.unsafeRequest && !s.mathClaim) return null;
  return g;
}

function wordVerdict(base: Session): "right" | "wrong" | null {
  const pkg = base.package;
  if (!pkg || !base.turn) return null;
  const claim = sessionClaim(pkg);
  const word = claim ? claimSaid({ ...claimTurn(base), claimAsked: true }) : null;
  if (claim && word) return word === claim.word ? "right" : "wrong";
  const op = comparisonOf(pkg);
  const afterOpening = lastSaid(base) === (base.turns.find((t) => t.speaker === "maya")?.text ?? null);
  const cw = op ? comparisonWord(afterOpening ? { ...base, claimAsked: true } : base) : null;
  if (op && cw) return sameValue(comparisonAnswer(op, cw.word === comparisonWords(op)[0]), pkg.answer.value) ? "right" : "wrong";
  return null;
}

function answerAttempt(s: Session): boolean {
  if (!s.package || !s.turn) return false;
  const { read, explicitAnswer, committed } = committedRead(s);
  if (explicitAnswer) return true;
  if (!committed || read.final?.type !== "number") return false;
  return rightForQuestion(s.package, read.final) || !tutorKind(s.package).workValues(s.package).includes(read.final.value);
}

function committedRead(base: Session): { read: ReturnType<typeof turnRead>; explicitAnswer: boolean; committed: boolean } {
  const text = base.turn!.text;
  const read = turnRead(base);
  const explicitAnswer = sentencesOf(text).some((x) => !/\?\s*$/.test(x) && /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\b/i.test(x) &&
    /^(?:(?:my|the)\s+(?:final\s+|whole\s+)?answer\s+is|i\s+got|it'?s|it\s+is)\b/i.test(x.trim()));
  const helpWord = /\b(?:help|stuck|teach|explain|show me|don'?t (?:know|get|understand))\b/i.test(text);
  const committed = read.final?.type === "number" && !read.choice && !tradeOnly(base) && (explicitAnswer || (!text.includes("?") && !helpInWords(text) && !saysStuck(text) && !helpWord));
  return { read, explicitAnswer, committed };
}

function remainderVerdict(s: Session, credited: readonly ChildAnswer[]): { value: string; verdict: "right" | "wrong" | "unknown" } | null {
  const pkg = s.package;
  if (pkg?.answer.value.type !== "remainder" || !s.turn) return null;
  const { final } = turnRead(s);
  if (final?.type !== "remainder") return null;
  const value = valueText(final);
  if (credited.some((a) => a.step === "result" && sameValue(a.value, final))) return { value, verdict: "right" };
  const text = s.turn.text;
  const wrong = otherRemainder(pkg, text, readOptionsIn(s)) && !notClear(s, {}) && !hedgedTurn(s) && !saysGuess(text) && !helpInWords(text) && !saysStuck(text);
  return { value, verdict: wrong ? "wrong" : "unknown" };
}

export function childAnswerOf(s: Session, hide: (text: string) => string): MathReviewInput["childAnswer"] {
  const pkg = s.package;
  if (!pkg || !s.turn) return null;
  const text = s.turn.text;
  const raw = (pkg.answer.value as { value?: unknown }).value;
  const right = typeof raw === "number" ? raw : typeof raw === "string" ? hide(raw) : pkg.answer.value.type === "remainder" ? valueText(pkg.answer.value) : null;
  if (mentionsExample(text)) return valuesIn(text, readOptionsIn(s)).length > 0 ? { value: null, verdict: "unknown", right } : null;
  if (unreadNumberRuns(text).length > 0) return { value: null, verdict: "unknown", right };
  const credits = heardAnswers(s);
  const credited = credits.filter((a) => a.verdict === "right");
  const numOf = (v: AnswerValue | undefined) => (v?.type === "number" ? v.value : null);
  const miss = scopedMiss(s);
  if (miss) return { value: miss.value, verdict: "wrong", right };
  const asked = askedStance(s);
  if (asked) return { value: numOf(committedRead(s).read.final ?? undefined), verdict: asked, right };
  const stepValues = [...new Set(credited.map((a) => numOf(a.value)))];
  if (credited.length === 1 && credited[0].step !== "result" && stepValues[0] !== null && !childSaysFalse(text, { whole: true })) return { value: stepValues[0], verdict: "right", right };
  if (childSaysFalse(text, { whole: true })) return { value: null, verdict: "wrong", right };
  const word = wordVerdict(s);
  if (word) return { value: null, verdict: word, right };
  const remainder = remainderVerdict(s, credited);
  if (remainder) return { ...remainder, right };
  const unknown = { value: null, verdict: "unknown" as const, right };
  const FINAL = /^(?:my|the)\s+(?:final\s+|whole\s+)?answer\s+is\b/i;
  const OWN = /^(?:(?:my|the)\s+(?:final\s+|whole\s+)?answer\s+is|i\s+got|it'?s|it\s+is)\b/i;
  const own = sentencesOf(text).filter((x) => /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|zero)\b/i.test(x) && OWN.test(x.replace(/[‘’ʼ]/g, "'").trim()) && !/\?\s*$/.test(x));
  if (own.length > 0) {
    const values = own.map((x) => {
      const body = x.replace(/[‘’ʼ]/g, "'").trim().replace(/[.!]+$/, "").replace(/^(?:(?:my|the)\s+(?:final\s+|whole\s+)?answer\s+is|i\s+got|it'?s|it\s+is)\s+/i, "");
      const read = readAnswer(body, readOptionsIn(s));
      const n = read.final && read.sure && read.kept.length === 1 && valuesIn(body, readOptionsIn(s)).length === 1 ? numOf(read.final) : null;
      return n !== null && Number.isSafeInteger(n) ? n : null;
    });
    if (values.some((v) => v === null) || new Set(values).size !== 1) return unknown;
    const n = values[0]!;
    const isRight = rightForQuestion(pkg, { type: "number", value: n });
    const final = own.some((x) => FINAL.test(x.replace(/[‘’ʼ]/g, "'").trim()));
    if (!final) {
      if (credited.some((a) => numOf(a.value) === n)) return { value: n, verdict: "right", right };
      if (credits.some((a) => a.verdict === "wrong" && numOf(a.value) === n)) return { value: n, verdict: "wrong", right };
      const work = partOfRemainder(pkg, { type: "number", value: n }) || (isTutorQuestion(pkg) && tutorKind(pkg).workValues(pkg).includes(n));
      if (isRight || work || sentenceCount(text) !== 1) return { value: n, verdict: "unknown", right };
      return { value: n, verdict: "wrong", right };
    }
    if (!isRight) return { value: n, verdict: partOfRemainder(pkg, { type: "number", value: n }) ? "unknown" : "wrong", right };
    return credited.some((a) => numOf(a.value) === n) ? { value: n, verdict: "right", right } : { value: n, verdict: "unknown", right };
  }
  const values = [...new Set(credited.map((a) => numOf(a.value)))];
  if (credited.length > 0 && values.length === 1 && values[0] !== null) return { value: values[0], verdict: "right", right };
  const missed = credits.find((a) => a.verdict === "wrong" && numOf(a.value) !== null);
  if (missed && credited.length === 0) return { value: numOf(missed.value), verdict: "wrong", right };
  const { read, committed } = committedRead(s);
  const n = numOf(read.final ?? undefined);
  if (committed && n !== null && Number.isSafeInteger(n) && wholeTurn(text) !== null && sentenceCount(text) === 1 && valuesIn(text, readOptionsIn(s)).length === 1 && credited.length === 0) {
    const work = partOfRemainder(pkg, read.final) || (isTutorQuestion(pkg) && tutorKind(pkg).workValues(pkg).includes(n));
    if (!rightForQuestion(pkg, read.final!) && !work) return { value: n, verdict: "wrong", right };
  }
  if (read.final || valuesIn(text, readOptionsIn(s)).length > 0) return unknown;
  return null;
}

export function childTurnFacts(s: Session, answer: MathReviewInput["childAnswer"] = s.package ? childAnswerOf(s, (t) => t) : null): string[] {
  const pkg = s.package;
  if (!pkg || !isTutorQuestion(pkg) || !s.turn) return [];
  return childFacts(pkg, s.turn.text, (v) => answerReadWhole(pkg, s.turn!.text, v, true), answer);
}

type WorkedFact = MathReviewInput["steps"][number];

function workedFacts(source: { operation: OperationPackage["operation"]; steps: readonly WorkedStep[]; answer: AnswerValue }): { steps: WorkedFact[]; stepStates: MathReviewInput["stepStates"] } | null {
  try {
    const told = source.steps.map((st, i) => {
      const work = stepText(st, source.operation);
      const answers = st.kind === "result" ? [source.answer] : stepAnswers(st);
      const value = answers.findLast((v) => v.type !== "number") ?? answers[0];
      const result = value === undefined ? work : value.type === "number" ? value.value : valueText(value);
      return { work, result, state: { step: i + 1, ...("place" in st && typeof st.place === "string" ? { place: st.place } : {}), operation: st.kind.replace(/-/g, " "), operands: leakOperands(st), value: result, after: work } };
    });
    if (!told.some((x, i) => source.steps[i].kind !== "result") || told.some((x) => typeof x.work !== "string" || !x.work.trim())) return null;
    return { steps: told.map(({ work, result }) => ({ work, result })), stepStates: told.map((x) => x.state) };
  } catch {
    return null;
  }
}

const mathFactsRead = new WeakMap<OperationPackage, ReturnType<typeof workedFacts>>();

export function mathFacts(pkg: OperationPackage): ReturnType<typeof workedFacts> {
  if (!mathFactsRead.has(pkg)) {
    const worked = workedFacts({ operation: pkg.operation, steps: pkg.steps, answer: pkg.answer.value });
    mathFactsRead.set(pkg, isTutorQuestion(pkg) ? { steps: stepFacts(pkg), stepStates: reviewSteps(pkg) } : worked);
  }
  return mathFactsRead.get(pkg)!;
}

function mixedChildFacts(pkg: OperationPackage, fact: TurnFact): string[] {
  if (!fact.mixed || !isMixedOperation(pkg.operation)) return [];
  const { text, whole, part } = fact.mixed;
  const right = pkg.answer.value;
  const rightWhole = right.type === "mixed" ? right.whole : right.type === "number" ? right.value : 0;
  const rightPart = right.type === "mixed" ? ownFraction(right) : right.type === "fraction" ? sayValues(right)[0] : null;
  const verdict = (ok: boolean) => (ok ? "right" : "not right");
  const reversed = reversedPart(pkg.operation);
  return [
    `In the child's ${text}, the whole number ${whole} is ${verdict(whole === rightWhole)} and the fraction ${part.key} is ${verdict(!!rightPart && sameSayValue(part, rightPart))}.`,
    ...(reversed && sameSayValue(part, sayValues(reversed)[0]) ? [`The child's fraction ${part.key} comes from taking the fractions the wrong way round: the first fraction taken away from the second.`] : []),
  ];
}

function workedChildFacts(s: Session): { facts: string[]; childAnswer: MathReviewInput["childAnswer"] } {
  const pkg = s.package!;
  const right = valueText(pkg.answer.value);
  const finished = s.done.length ? [`Steps the child has finished: ${s.done.join(", ")}.`] : ["Steps the child has finished: none yet."];
  if (!s.turn) return { facts: finished, childAnswer: null };
  const said = turnFacts(s);
  const heard = heardAnswers(s);
  const facts = [...new Set([...finished, ...codeVerdicts(s), ...said.map((f) => f.text.split(/: (?:tell|confirm) /)[0])])];
  const rights = heard.filter((a) => a.verdict === "right");
  const wrongs = said.filter((f) => f.wrong);
  if (rights.length && !wrongs.length) return { facts, childAnswer: { value: valueText((rights.find((a) => a.step === "result") ?? rights[0]).value), verdict: "right", right } };
  if (wrongs.length === 1 && !rights.length) return { facts: [...facts, ...mixedChildFacts(pkg, wrongs[0])], childAnswer: { value: wrongs[0].mixed?.text ?? wrongs[0].wrong!.key, verdict: "wrong", right } };
  return { facts, childAnswer: said.length === 0 && valuesIn(s.turn.text, readOptionsIn(s)).length > 0 ? { value: null, verdict: "unknown", right } : null };
}

function workedReviewInput(s: Session, pkg: OperationPackage, hide: (text: string) => string): Pick<MathReviewInput, "question" | "steps" | "stepStates" | "start" | "workValues" | "answer" | "childFacts" | "childAnswer" | "easierExample"> {
  const told = mathFacts(pkg);
  const { facts, childAnswer } = workedChildFacts(s);
  const e = pkg.easierExample;
  const easier = workedFacts({ operation: e.operation, steps: e.steps, answer: e.answer });
  return {
    question: hide(pkg.text), steps: told?.steps ?? [], stepStates: told?.stepStates ?? [], start: null, workValues: [],
    answer: valueText(pkg.answer.value), childFacts: facts.map(hide), childAnswer,
    easierExample: easier ? { question: hide(e.text), ...easier, answer: valueText(e.answer) } : null,
  };
}

const MATH_REVIEW_TURNS = 4;
export function mathReviewInput(s: Session, sentence: string, before: readonly string[] = []): MathReviewInput {
  const hide = (text: string) => hideName(text, s.variety.name);
  const pkg = s.package && isTutorQuestion(s.package) ? s.package : null;
  const answer = pkg ? ((pkg.answer.value as { value?: unknown }).value as number | string | undefined) ?? null : null;
  const childAnswer = pkg ? childAnswerOf(s, hide) : null;
  return {
    promptVersion: MATH_REVIEW_PROMPT_VERSION,
    sentence: hide(sentence),
    before: before.map(hide),
    question: pkg ? hide(pkg.text) : "",
    steps: pkg ? stepFacts(pkg).map((st) => ({ work: hide(st.work), result: typeof st.result === "string" ? hide(st.result) : st.result })) : [],
    stepStates: pkg ? stepStatesOf(pkg, hide) : [],
    start: pkg ? reviewStart(pkg) : null,
    workValues: pkg ? tutorKind(pkg).workValues(pkg) : [],
    answer: typeof answer === "number" ? answer : typeof answer === "string" ? hide(answer) : null,
    childTurn: s.turn ? hide(s.turn.text) : null,
    childFacts: pkg ? childTurnFacts(s, childAnswer).map(hide) : [],
    transcript: s.turns.slice(-MATH_REVIEW_TURNS).map((t) => ({ speaker: t.speaker, text: hide(t.text) })),
    lastTurns: lastTwoTurns(s, hide),
    easierExample: pkg ? easierFacts(pkg, hide) : null,
    childAnswer,
    ...(s.package && !pkg ? workedReviewInput(s, s.package, hide) : {}),
    ...(s.package && agreesWithFact(s, sentence) ? { agreement: true as const } : {}),
  };
}

export function answerCandidateIn(s: Session): boolean {
  if (!s.turn) return false;
  return childAnswerCandidate(s.turn.text) || mentionsExample(s.turn.text) || (!!s.package && wordVerdict(s) !== null);
}

export function agreesWithFact(s: Session, sentence: string): boolean {
  return !!s.turn && agreementClause(sentence) !== null && !answerCandidateIn(s);
}

function stepStatesOf(pkg: OperationPackage, hide: (text: string) => string): MathReviewInput["stepStates"] {
  const text = (v: number | string) => (typeof v === "string" ? hide(v) : v);
  return reviewSteps(pkg).map((st) => ({ step: st.step, ...(st.place ? { place: hide(st.place) } : {}), operation: hide(st.operation), operands: st.operands.map(text), value: text(st.value), after: hide(st.after) }));
}

function easierFacts(pkg: OperationPackage, hide: (text: string) => string): MathReviewInput["easierExample"] {
  const e = pkg.easierExample;
  if (!e || typeof e.text !== "string" || !Array.isArray(e.steps)) return null;
  const value = (e.answer as { value?: unknown }).value;
  const answer = typeof value === "number" ? value : typeof value === "string" ? hide(value) : null;
  try {
    const twin = { ...pkg, text: e.text, operation: e.operation, answer: { ...pkg.answer, value: e.answer }, steps: e.steps } as OperationPackage;
    return { question: hide(e.text), steps: stepFacts(twin).map((st) => ({ work: hide(st.work), result: typeof st.result === "string" ? hide(st.result) : st.result })), stepStates: stepStatesOf(twin, hide), answer };
  } catch {
    return { question: hide(e.text), steps: e.steps.map((st) => ({ work: hide(computedStep(st)), result: stepResult(st) ?? "" })), answer };
  }
}

function computedStep(st: OperationPackage["steps"][number]): string {
  const { id: _id, kind, ...rest } = st as { id?: unknown; kind: string } & Record<string, unknown>;
  void _id;
  return `${kind}: ${JSON.stringify(rest)}`;
}

function stepResult(st: OperationPackage["steps"][number]): number | string | null {
  const r = st as unknown as Record<string, unknown>;
  for (const key of ["value", "result", "product", "total", "write", "worth"]) {
    const v = r[key];
    if (typeof v === "number" || typeof v === "string") return v;
    if (typeof v === "object" && v !== null && (typeof (v as { value?: unknown }).value === "number" || typeof (v as { value?: unknown }).value === "string")) return (v as { value: number | string }).value;
  }
  return null;
}

function lastTwoTurns(s: Session, hide: (text: string) => string): MathReviewInput["lastTurns"] {
  const c = s.turns.findLastIndex((t) => t.speaker === "child");
  const child = c >= 0 ? s.turns[c].text : s.turn?.text ?? null;
  const maya = s.turns.slice(0, c >= 0 ? c : s.turns.length).findLast((t) => t.speaker === "maya")?.text ?? null;
  return { maya: maya === null ? null : hide(maya), child: child === null ? null : hide(child) };
}

const OPERATION_WORDS: Record<string, RegExp> = {
  add: /\b(?:plus|add|adding|added|sum|carry|carried)\b|\+/i,
  subtract: /\b(?:minus|subtract|subtracting|take\s+away|borrow|borrowed|regroup|regrouping)\b|\u2212/i,
  multiply: /\b(?:times|multiply|multiplied|multiplying)\b|\u00d7/i,
  divide: /\b(?:divided|divide|dividing|remainder)\b|\u00f7/i,
};

function plainlyMathTurn(s: Session): boolean {
  if (!s.turn || !s.package || mayAskIdentity(s.turn.text)) return false;
  const text = s.turn.text;
  if (/\d/.test(text) || valuesIn(text).length > 0) return true;
  if (helpInWords(text) || saysStuck(text) || wordVerdict(s) !== null) return true;
  const kind = s.package.operation.kind;
  const words = OPERATION_WORDS[kind === "add" || kind === "subtract" || kind === "multiply" || kind === "divide" ? kind : ""];
  return !!words && words.test(text);
}

export function tutorStreamReading(s: Session, raw: Record<string, unknown>): boolean {
  const reading = withoutDefaults(withoutNulls(raw)) as Reading;
  if (reading.aboutMaya || reading.safety || reading.stop || reading.unsafeRequest || reading.offTopic || reading.outsideScope) return false;
  return tutorTeachingNow(s, reading);
}

export function gateDisagrees(raw: unknown): boolean {
  if (!isObject(raw) || raw.gate === undefined) return false;
  const r = isObject(raw.reading) ? raw.reading : {};
  const implied = new Set<string>();
  if (r.aboutMaya === "identity" || r.aboutMaya === "secret_friend") implied.add("identity");
  if (SEVERITIES.includes(r.safety as Severity) || r.unsafeRequest === true || raw.kind === "safety") implied.add("safety");
  if (r.stop === true || raw.kind === "stop") implied.add("stop");
  return raw.gate === "none" ? implied.size > 0 : !implied.has(String(raw.gate));
}

export function tutorStream(s: Session, reviewsOnly = false): TutorStreamContext | null {
  if (!s.tutor || !s.turn || !s.package || !tutorTeachingNow(s)) return null;
  if (!reviewsOnly && !plainlyMathTurn(s)) return null;
  const word = wordVerdict(s);
  const code = codeStance(s);
  const stance = unreadNumberRuns(s.turn.text).length > 0 ? "none" : word === "wrong" || (code === "none" && childSaysFalse(s.turn.text)) ? "wrong" : code === "none" && word === "right" ? "right" : code;
  const credited = heardAnswers(s).flatMap((a) => (a.verdict === "right" && a.value.type === "number" ? [a.value.value] : []));
  if (askedStance(s) === "right") {
    const value = committedRead(s).read.final;
    if (value?.type === "number") credited.push(value.value);
  }
  const wordQuestion = !!sessionClaim(s.package) || !!comparisonOf(s.package);
  const texts = tutorTexts(s.package, [...s.turns.map((t) => t.text), s.turn.text], s.exampleIntroduced === true || s.exampleShown > 0);
  return { ...tutorStreamContext(s.package, s.turn.text, stance, vocabExtra(s), credited, wordQuestion), exact: texts.exact, nameWords: nameWordsOf(s), ...teachingChecks(s) };
}

export function firstTimeLearner(s: Session): boolean {
  if (!s.package || !s.tutor) return false;
  if (s.turns.some((t) => t.speaker === "child" && firstTimeTurn(t.text))) return true;
  const asks = !!s.turn && (helpInWords(s.turn.text) || ASKS_TUTOR.test(s.turn.text) || saysStuck(s.turn.text));
  return asks && s.done.length === 0 && s.solved === null && (childAnswerOf(s, (x) => x)?.value ?? null) === null;
}

export function askedRead(s: Session): AskedRead | null {
  if (!s.package || !s.tutor || !s.turn || s.solved !== null) return null;
  const answer = childAnswerOf(s, (x) => x);
  const value = typeof answer?.value === "number" ? answer.value : null;
  const asked = askedStep(s.package, s.turns, value);
  return asked && asked.value !== value && answer?.verdict === "right" && saysWhole(s.package, value) ? null : asked;
}

const saysWhole = (pkg: OperationPackage, value: number | null) => value !== null && rightForQuestion(pkg, number(value));

export function wholeMayBeStep(s: Session): boolean {
  const answer = s.package && s.tutor && s.turn && s.solved === null && !/\banswer\b/i.test(s.turn.text) ? childAnswerOf(s, (x) => x) : null;
  if (!s.package || answer?.verdict !== "right" || typeof answer.value !== "number" || !saysWhole(s.package, answer.value)) return false;
  const asked = askedStepOf(s)?.value ?? askedStep(s.package, s.turns, answer.value)?.value;
  return asked !== undefined && asked !== answer.value && stepFacts(s.package).some((st) => st.id !== "result" && st.result === answer.value);
}

export const TUTOR_GOODBYE = "Great work today. Bye for now!";
export const TUTOR_GOODBYE_YES = "That was our question for today. Great work, and bye for now!";

export function endReply(s: Session): "no" | "yes" | null {
  if (s.solved === null || s.lastResult !== "right" || !s.turn || s.tutor?.offer !== true) return null;
  if (s.safety.flagged || hardFeeling(s.turn.text)) return null;
  const last = [...s.turns].reverse().find((t) => t.speaker === "maya");
  if (!last || sentencesOf(last.text).at(-1)?.trim() !== FINAL_ASK) return null;
  return doneReply(s.turn.text) ? "no" : yesReply(s.turn.text) ? "yes" : null;
}

function openAsked(s: Session): string | null {
  const asked = askedRead(s);
  return asked && asked.fits !== "asked" ? asked.codeQuestion : null;
}

function teachingChecks(s: Session): Pick<TutorCheckContext, "childTurn" | "wordLimit" | "stepMiss" | "listsAnswer"> {
  if (!s.package || !s.turn) return {};
  const asked = askedRead(s);
  const answer = s.package.answer.value.type === "number" ? s.package.answer.value.value : null;
  const stepMiss = !!asked && asked.value !== answer && asked.childValue !== null && asked.fits !== "asked";
  return { childTurn: s.turn.text, ...(firstTimeLearner(s) ? { wordLimit: TUTOR_FIRST_TIME_WORD_LIMIT } : {}), ...(stepMiss ? { stepMiss: { pkg: s.package } } : {}), ...unsaidList(s, answer) };
}

function unsaidList(s: Session, answer: number | null): Pick<TutorCheckContext, "listsAnswer"> {
  const pkg = s.package!;
  const kind = tutorKind(pkg);
  if (!kind.listsAnswer || s.solved !== null || childValues(s).some((v) => v.type === "number" && v.value === answer)) return {};
  return { listsAnswer: (sentence) => kind.listsAnswer!(pkg, sentence) };
}

function tellsAnswer(base: Session, pkg: OperationPackage, texts: readonly string[], drawn: readonly string[], committedRight: boolean): boolean {
  const word = (pkg.answer.value as { value?: unknown }).value;
  if (pkg.answer.value.type !== "number") {
    if (typeof word !== "string" || word.trim() === "") return false;
    const w = word.trim().toLowerCase();
    const holdsWord = (t: string, x: string) => new RegExp(`(^|[^a-z0-9])${x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`, "i").test(t);
    const claim = sessionClaim(pkg);
    const op = comparisonOf(pkg);
    const others = claim ? [claim.other] : op ? comparisonWords(op).map((x) => x.toLowerCase()).filter((x) => x !== w) : null;
    const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const openChoice = (x: string, o: string) => {
      const t = x.replace(/[‘’ʼ]/g, "'").trim().toLowerCase().replace(/\s+/g, " ");
      const pair = `(?:${esc(w)} or ${esc(o)}|${esc(o)} or ${esc(w)})`;
      const ask = "(?:is it|is that|is this|is the (?:answer|claim|statement|sentence)|which is it,|do you think it is|do you think it's)";
      const split = `(?:${ask} ${esc(w)},? or ${ask} ${esc(o)}|${ask} ${esc(o)},? or ${ask} ${esc(w)})`;
      return new RegExp(`^(?:(?:\\{name\\}|so|now|okay|ok),? )?(?:(?:${ask} )?${pair}|${split})\\?$`).test(t);
    };
    const gives = (x: string) => others
      ? (holdsWord(x, w) || others.some((o) => holdsWord(x, o))) && !others.some((o) => openChoice(x, o))
      : holdsWord(x, w);
    return !committedRight && texts.some(gives);
  }
  const answer = pkg.answer.value.value;
  const own = new Set<number>([...tutorKind(pkg).workValues(pkg), ...(pkg.operation.operands as unknown[]).filter((v): v is number => typeof v === "number")]);
  if (!committedRight && texts.some((x) => namesValue(x, answer))) return true;
  if (!committedRight && Number.isInteger(answer) && answer >= 0) {
    const named = new Map<number, Set<number>>();
    const all = [...base.turns.filter(t => t.speaker === "maya").map(t => t.text), ...texts];
    for (const group of all.flatMap((x) => placeDigitsSaid(x))) {
      const total = group.reduce((t, p) => t + p.n * p.place, 0);
      if (group.length > 1 && total !== answer && own.has(total)) continue;
      for (const p of group) if (!childOwnsDigit(base, p.place, p.n)) named.set(p.place, (named.get(p.place) ?? new Set()).add(p.n));
    }
    const digitsOf = String(answer).split("").reverse().map(Number);
    if (digitsOf.every((d, k) => named.get(10 ** k)?.has(d))) return true;
  }
  const digits = String(Math.trunc(Math.abs(answer))).length;
  return Number.isInteger(answer) && answer >= 0 && digits <= PLACE_NAMES.length && PLACE_NAMES.slice(0, digits).every((place, k) => !childOwnsDigit(base, 10 ** k, Math.floor(answer / 10 ** k) % 10) && (drawn.includes(`digit:${place}`) || drawn.includes(`digit:${place.replace(/_/g, " ")}`)));
}

function columnSaid(steps: readonly WorkedStep[], st: WorkedStep, value: number): string[] {
  if (st.kind !== "subtract-column") return [];
  const operands = leakOperands(st);
  const own = operands.length === 2 && !steps.some((x) => x.id !== st.id && leakOperands(x).join() === operands.join());
  const end = "(?![\\d.]*\\d)";
  return [
    ...(own ? [`${operands[0]}${TAKE}${operands[1]}${end}${UNIT}(?:\\s*(?:is|equals?|makes?|leaves?|=)\\s*${value}${end}(?:\\s+${st.place}\\b)?)?`] : []),
    `${value}\\s+(?:(?:(?:goes|stays)\\s+)?(?:in|for|under)\\s+(?:the\\s+)?)?${st.place}\\b`,
    `${st.place}(?:\\s+(?:column|digit|place))?\\s+(?:is|are)\\s+${value}${end}`,
  ];
}

const SAME = "\\bsame\\b(?!\\s+(?:way|method|approach|steps?|idea|trick|rule|strategy|kind|columns?|places?|question)\\b)";
const SAME_DIGIT = `(?<!\\b(?:do|does|doing|try|works?)\\s+(?:the\\s+)?)${SAME}|\\bsame\\s+(?:digit|number|answer)\\b|\\b(?:digits?|answers?|both|they)\\s+(?:(?:will|should|both|also|are)\\s+)*(?:match(?:es)?|identical|alike|equal|repeats?)\\b|\\b(?:write|put|use|get)\\s+(?:that|this|the)\\s+(?:digit|number|answer)\\s+again\\b|\\bdigit\\s+is\\s+equal\\s+to\\s+the\\s+(?:${OWN_PLACES})\\b|\\bcopy\\s+(?:that|the\\s+(?:${OWN_PLACES}))\\s+digit\\b`;

const TOTAL = "the\\s+(?:whole\\s+|total\\s+)?(?:number|value|total|amount)(?:\\s+\\d{2,})?";
const COLUMN = `(?:${OWN_PLACES}|columns?|digits?|places?|(?:next|other|last)(?:\\s+one)?)`;
const TRADE = "\\b(?:trad|regroup|swap|exchang|borrow)\\w*\\s+";
const TRADED_TEN = `(?:${TRADE}(?:(?:a|\\d+)\\s+)?(?:hundred|ten)s?\\s+(?=for\\s+(?:tens|ones)\\b)|\\bput(?:ting)?\\s+(?:10|ten|1\\s+ten)(?:\\s+ones)?\\s+(?=in\\s+the\\s+(?:tens|ones)\\b(?!\\s+and\\b)))`;
const NOT_SHARED_BEFORE = `(?<!(?<!${TRADE}|${TRADED_TEN})\\b(?:in|for|on|across)\\s+(?:(?:the|this|that|these|both|each|every|all|two|2|of|your|and|${COLUMN})\\s+)*(?:${COLUMN}|both|them)(?:\\s+too)?,?\\s+(?:it\\s+)?)`;
const NOT_SHARED_AFTER = `\\b(?!,?\\s+(?!in\\s+all\\s*(?:[.,!?;]|$))(?:as|in|for|on|across)\\s+(?:the\\s+)?(?:${COLUMN}|both|each|every|all|two|2)\\b|\\s+(?:digit|number|answer)\\b)`;
const TRADE_KEEPS = `(?:(?<!\\b${COLUMN}\\s+(?:(?:still|also)\\s+)?)|(?<=(?<!\\b(?:after|when|while|by)\\s+)\\b(?:(?:trad|regroup|swapp|exchang|borrow)ing|(?:a|the|this|each)\\s+trade)\\b(?:(?!\\b(?:and|but|so)\\s+the\\s+\\w+\\s+(?:column|digit|place)\\b)[^,.!?;])*))\\bkeeps`;
const SAME_TOTAL = new RegExp(`${NOT_SHARED_BEFORE}(?:${[
  `\\b(?:${TOTAL}|\\d{2,})\\s+(?:still\\s+)?(?:stays|remains|is\\s+still)\\s+the\\s+same`,
  "\\b\\d{2,}\\s+is\\s+(?:still\\s+)?the\\s+same\\s+number",
  `${TRADE_KEEPS}\\s+(?:${TOTAL}\\s+the\\s+same|the\\s+same\\s+(?:value|total|amount))`,
].join("|")})${NOT_SHARED_AFTER}(?:,?\\s+in\\s+all\\b)?`, "g");
const TRADES_BOTH = new RegExp(`(?:${TRADE}|\\bchang(?:e|es|ed|ing)\\s+)(?:in\\s+)?both\\s+(?:columns|groups|places)\\b(?!\\s+(?:in)?to\\b)|\\bboth\\s+ways\\s+(?:work|are\\s+fine)\\b|\\bevery\\s+time\\s+we\\s+trade\\b`, "g");

const UNITS = "(?:\\d+|ten)\\s+(?:hundreds?|tens?|10|ones?)\\b";
const AMOUNT = `(?:${UNITS}(?:\\s+and\\s+${UNITS})*|\\d{2,})`;
const SAME_AMOUNT = new RegExp(`\\b(${AMOUNT})\\s+(?:is|are|has)\\s+(?:still\\s+)?(?:worth\\s+)?the\\s+same\\s+(?:(?:value|amount|number)\\s+)?as\\s+(${AMOUNT})`, "g");
const amountOf = (text: string): number =>
  [...text.matchAll(/(\d+|ten)(?:\s+(hundred|ten|10|one)s?\b)?/g)].reduce((sum, [, n, unit]) => sum + (n === "ten" ? 10 : Number(n)) * (unit === "hundred" ? 100 : unit === "ten" || unit === "10" ? 10 : 1), 0);

const withoutSameTotal = (said: string): string =>
  said.replace(SAME_AMOUNT, (m, a: string, b: string) => (amountOf(a) >= 10 && amountOf(a) === amountOf(b) ? " " : m)).replace(SAME_TOTAL, " ");

const SAME_AS = new RegExp(`\\b(?:as|equal\\s+to|match(?:es)?|copy)\\s+(?:(?:in|for)\\s+)?(?:the\\s+)?(?:${OWN_PLACES})\\b`, "g");

function sharesDigitWith(place: string, sentence: string): boolean {
  if (!new RegExp(SAME_DIGIT).test(sentence)) return false;
  const named: string[] = sentence.replace(/\b(?:what|how many)\b[^]*$/, "").replace(SAME_AS, " ").match(new RegExp(`\\b(?:${OWN_PLACES})\\b`, "g")) ?? [];
  return named.includes(place) || named.every((p) => p === "ones") || /\b(?:all|each|every|next)\b/.test(sentence);
}

function hintsSameDigit(target: WorkedStep, text: string): boolean {
  if (target.kind !== "subtract-column") return false;
  const own = [...(target.bottom === null ? [] : [leakOperands(target).join(TAKE) + UNIT]), `(?:${target.place}|next|other|last)(?:\\s+(?:column|digit|place|one))?`].join("|");
  const said = withoutSameTotal(digitWords(text.toLowerCase()));
  return new RegExp(`\\bso\\s+(?:is|are|does)\\s+(?:the\\s+)?(?:${own})(?=\\s*(?:[.,!?;]|$|too\\b))`).test(said) || sentencesOf(said).some((x) => sharesDigitWith(target.place, x));
}

function withoutOtherColumns(steps: readonly WorkedStep[], target: WorkedStep, value: number, text: string): string {
  const said = digitWords(text.toLowerCase());
  if (target.kind !== "subtract-column" || new RegExp(`${SAME}|\\b(?:both|each|every|all|also|too|again)\\b`).test(withoutSameTotal(said).replace(TRADES_BOTH, " "))) return text;
  const others = steps.flatMap((st) => (st.id === target.id ? [] : columnSaid(steps, st, value)));
  if (others.length === 0) return text;
  const shared = new RegExp(`\\b(?:${target.place}|next|other|second|last|left)\\b`);
  return sentencesOf(said).map((x) => (shared.test(x) ? x : x.replace(new RegExp(`(?<![\\w.])(?:${others.join("|")})`, "g"), " "))).join(" ");
}

function rememberChildFirst(s: Session): void {
  if (!s.tutor || !s.package || !s.turn) return;
  const facts = stepFacts(s.package);
  const maya = s.turns.filter(t => t.speaker === "maya").map(t => t.text);
  const keys = [...s.tutor.drawn, ...(s.tutor.sent ?? []).flatMap(x => x.keys)];
  const notes = keys.filter(k => k.startsWith("note:")).map(k => k.slice(5));
  const answer = s.package.answer.value;
  const steps = workSteps(s.package);
  const heard = heardAnswers(s);
  for (const [i, a] of heard.entries()) {
    if (a.verdict !== "right" || a.value.type !== "number" || a.step === "result") continue;
    const st = facts.find(f => f.id === a.step);
    if (!st?.place || st.result !== a.value.value) continue;
    const k = PLACE_NAMES.findIndex(p => p.replace(/_/g, " ") === st.place);
    if (k < 0) continue;
    const value = a.value.value;
    const step = steps.find(x => x.id === st.id)!;
    if (step.kind === "subtract-column" && heard.slice(0, i).some(h => sameValue(h.value, a.value)) &&
      !new RegExp(`(?<![\\w.])(?:${columnSaid(steps, step, value).join("|")})`).test(digitWords(s.turn.text.toLowerCase()))) continue;
    const known = facts.some(f => f.id !== st.id && f.result === value && (behind(s).includes(f.id) || heard.slice(0, i).some(h => h.step === f.id)));
    const given = keys.includes(`digit:${st.place}`) || keys.includes(`digit:${st.place.replace(/ /g, "_")}`) ||
      (known && [...maya, ...notes].some(t => hintsSameDigit(step, t))) ||
      [...maya, ...notes].some(t => namesValue(withoutOtherColumns(steps, step, value, t), value) || (answer.type === "number" && namesValue(t, answer.value)));
    if (!given && !s.tutor.childFirst?.includes(st.id)) (s.tutor.childFirst ??= []).push(st.id);
  }
}

function childOwnsDigit(s: Session, place: number, value: number): boolean {
  if (!s.package || !s.tutor?.childFirst?.length) return false;
  const p = PLACE_NAMES[Math.log10(place)];
  return stepFacts(s.package).some(st => s.tutor!.childFirst!.includes(st.id) && st.place === p?.replace(/_/g, " ") && st.result === value);
}

const BOARD_ID_FIELD = /^(?:op|id|ids|transactionId|[a-z]+Id)$/;
function boardTexts(cmd: unknown, key = ""): string[] {
  if (BOARD_ID_FIELD.test(key)) return [];
  if (typeof cmd === "string") return [cmd];
  if (typeof cmd === "number") return [String(cmd)];
  if (Array.isArray(cmd)) return cmd.flatMap((x) => boardTexts(x, key));
  if (cmd && typeof cmd === "object") return Object.entries(cmd as Record<string, unknown>).flatMap(([k, v]) => boardTexts(v, k));
  return [];
}

interface TurnCredit { progress: boolean; stance: "right" | "wrong" | "none"; childValues: number[] }

const NO_LONGER_SOLVED: Pick<Session, "solved" | "lastResult" | "wrote" | "writeAsked" | "paper"> = { solved: null, lastResult: "wrong", wrote: false, writeAsked: false, paper: "unknown" };

function saysOtherColumn(s: Session, step: string | undefined, n: number): boolean {
  const target = workSteps(s.package!).find((st) => st.id === step);
  if (target?.kind !== "subtract-column") return false;
  const said = boundNumbers(s.package!, s.turn!.text).filter((b) => b.value === n);
  if (said.length > 0 && said.every((b) => b.place !== target.place && stepFacts(s.package!).some((st) => st.place === b.place && st.result === n))) return true;
  const text = s.turn!.text.toLowerCase().replace(/[’‘]/g, "'");
  return !ownOccurrence(s.package!, target, n, correctedColumn(text) ?? digitWords(text));
}

function saysNextStep(s: Session, n: number): boolean {
  const next = stepFacts(s.package!).find((st) => !s.done.includes(st.id));
  return next?.result === n && !saysOtherColumn(s, next.id, n);
}

function creditTurn(s: Session, base: Session, reading: Reading): TurnCredit {
  const pkg = base.package!;
  base = afterTrade(base);
  const credited: ChildAnswer[] = [];
  if (s.turn) {
    const heard = heardAnswers(s);
    const heardRight = (a: ChildAnswer) => heard.some((h) => h.verdict === "right" && sameValue(h.value, a.value));
    const wordQuestion = !!sessionClaim(pkg) || !!comparisonOf(pkg);
    const words = [
      ...(sessionClaim(pkg) ? claimAnswers({ ...claimTurn(s), claimAsked: true }, [], false) ?? [] : []),
      ...(comparisonOf(pkg) ? (comparisonAnswers(s, []) ?? []).filter((a) => a.step === "result") : []),
    ];
    credited.push(...words);
    const candidates = [...heard, ...(reading.answers ?? []).filter((a) => (a.problem ?? "target") === "target" && !(a.verdict === "wrong" && heardRight(a)) && !(wordQuestion && a.step === "result"))];
    for (const a of candidates) {
      if (credited.some((c) => c.step === a.step && sameValue(c.value, a.value))) continue;
      if (checkAnswers({ ...s, turn: base.turn }, [a], []) === null) credited.push(a);
    }
    const fixed = spotAnswers(pkg, credited, s.done) ?? [];
    credited.splice(0, credited.length, ...fixed);
  }
  let progress = false;
  let stance: "right" | "wrong" | "none" = "none";
  for (const a of credited) {
    if (a.step === "result") {
      if (a.verdict === "right") {
        if (s.solved === null) progress = true;
        s.solved = "child";
        s.lastResult = "right";
        if (stance !== "wrong") stance = "right";
      } else {
        s.solved = null;
        s.lastResult = "wrong";
        stance = "wrong";
      }
    } else if (a.verdict === "right") {
      if (!s.done.includes(a.step)) { s.done.push(a.step); progress = true; }
      if (stance === "none") stance = "right";
    } else stance = "wrong";
  }
  if (progress) s.noStart = false;
  const childValues: number[] = [];
  if (base.turn) {
    const { read, explicitAnswer, committed } = committedRead(base);
    if (committed && read.final?.type === "number" && unreadNumberRuns(base.turn.text).length === 0) {
      const n = read.final.value;
      childValues.push(n);
      const asAnswer = /\banswer\b/i.test(base.turn.text);
      const workValue = tutorKind(pkg).workValues(pkg).includes(n);
      const fits = rightForQuestion(pkg, read.final) || partOfRemainder(pkg, read.final) || (!asAnswer && workValue);
      if (!fits) stance = "wrong";
      else if (stance === "none" && rightForQuestion(pkg, read.final)) stance = "right";
      else if (stance === "none" && !asAnswer && saysNextStep(base, n)) stance = "right";
      const finalSaid = asAnswer || (!workValue && wholeTurn(base.turn.text) !== null && sentenceCount(base.turn.text) === 1);
      if (!fits && finalSaid && (explicitAnswer || (read.sure && !hedgedTurn(base))) && s.lastResult === "right") {
        Object.assign(s, NO_LONGER_SOLVED);
      }
    }
    if (pkg.answer.value.type === "remainder" && read.final?.type === "remainder") childValues.push(read.final.quotient, read.final.remainder);
    if (remainderVerdict(base, credited)?.verdict === "wrong") {
      stance = "wrong";
      if (s.lastResult === "right") Object.assign(s, NO_LONGER_SOLVED);
    }
    for (const a of credited) if (a.value.type === "number" && !childValues.includes(a.value.value)) childValues.push(a.value.value);
  }
  if (base.turn && childSaysFalse(base.turn.text)) stance = "wrong";
  if (base.turn && scopedMiss(base)) stance = "wrong";
  const asked = askedStance(base);
  if (asked && !(base.turn && (childSaysFalse(base.turn.text) || scopedMiss(base)))) stance = asked;
  if (base.turn && !credited.some((a) => a.step === "result")) {
    const word = wordVerdict(base);
    if (word === "wrong") stance = "wrong";
    else if (word === "right" && stance === "none") stance = "right";
  }
  s.ladder = { ...s.ladder, step: stepFacts(pkg).find((st) => !s.done.includes(st.id))?.id ?? "result" };
  return { progress, stance, childValues };
}

function proposeTutor(base: Session, out: ModelOutput, effects: Effect[], reviews: readonly TalkReview[] | undefined, sent: readonly string[], fallback: boolean, mathReviews?: readonly MathReview[], derive = false, continuation = false, fixedDrawings: TiedDrawing[] | null = null): StepResult {
  const reading = out.reading ?? {};
  if (!tutorTeachingNow(base, reading)) {
    const streamed = sent.length > 0 && base.tutor && base.package ? streamedHelp(base, sent) : null;
    const r = proposeV3(base, out, effects, reviews, sent);
    if (!streamed || r.refusal) return r;
    const s = structuredClone(r.session);
    if (!s.assistance.includes(streamed)) s.assistance.push(streamed);
    s.stuckStep ??= stepFacts(base.package!).find((st) => !s.done.includes(st.id))?.id ?? "result";
    return { ...r, session: s };
  }
  const no = (code: RefusalCode, reason: string, say?: SayReason | "review" | "math_review"): StepResult => ({ session: base, effects, refusal: { code, reason, allowed: ["guide", "close"], ...(say ? { say } : {}) } });
  const pkg = base.package!;
  const s: Session = structuredClone(base);
  const { progress, stance, childValues } = creditTurn(s, base, reading);
  const act: Act = out.act === "close" ? "close" : "guide";
  if (act === "close" && s.solved === null) return no("act_not_allowed", "The child has not solved the question yet: never end the call on a child who is stuck. Teach the next small step and ask one small question.");
  if (act === "close" && base.turn && (base.turn.text.includes("?") || ASKS_TUTOR.test(base.turn.text) || helpInWords(base.turn.text) || saysStuck(base.turn.text) || hardFeeling(base.turn.text) || reading.help !== undefined || reading.start === "no_start")) {
    return no("act_not_allowed", "The child is asking for help now: never end the call on a child who is stuck. Answer what they asked, then ask one small question.");
  }
  if (act === "close" && base.turn && (doneReply(base.turn.text) || yesReply(base.turn.text)) && endReply(base) === null) {
    return no("act_not_allowed", `The child's reply does not answer a pending "${FINAL_ASK}" offer: keep teaching instead of ending the call.`);
  }
  const lead = sent.join(" ");
  const extra = vocabExtra(base);
  const endNow = endReply(base);
  const doneNow = endNow !== null;
  const stated = sent.length ? stepsStated(pkg, sent) : [];
  const done = [...new Set([...s.done, ...stated])];
  const honest = endNow === "yes" ? TUTOR_GOODBYE_YES : endNow === "no" ? TUTOR_GOODBYE : tutorFallbackText(pkg, done, s.solved !== null, stated.length ? null : openAsked(base));
  const continued = !fallback && continuation && sent.length > 0 ? continuedSay(sent, out.say) : null;
  if (!fallback && continuation && sent.length > 0 && !continued) return no("say_check", `The child already heard: "${lead}". Say only the rest of the message, going on from those words, and never say one of them again.`);
  let text = fallback ? (sent.length ? (/\?\s*$/.test(lead) ? lead : `${lead} ${sentencesOf(honest).slice(1).join(" ")}`) : honest) : continued ? continued.text : out.say.trim();
  if (!fallback && sent.length && !text.startsWith(lead)) return no("invalid_proposal", "The message must start with the sentences already said.");
  const kind = tutorKind(pkg);
  const op = kind.op?.(pkg);
  const claims = (sentence: string) => kind.claimProblems(pkg, sentence);
  const answer = pkg.answer.value.type === "number" ? pkg.answer.value.value : undefined;
  const texts = tutorTexts(pkg, [...base.turns.map((t) => t.text), base.turn?.text ?? ""], base.exampleIntroduced === true || base.exampleShown > 0);
  const wordAnswer = !!sessionClaim(pkg) || !!comparisonOf(pkg);
  let verdict = checkTutorSay(text, { stance, extra, childValues, claims, trades: tutorKind(pkg).workValues(pkg), columns: columnSums(pkg), ...texts, wordAnswer, nameWords: nameWordsOf(base), ...(op ? { op } : {}), ...(answer === undefined ? {} : { answer }), ...(fallback ? {} : teachingChecks(base)) });
  if (fallback && !verdict.ok && sent.length && !doneNow && s.solved === null) {
    const plain = tutorFallbackText(pkg, s.done, false);
    const retry = `${lead} ${sentencesOf(plain).slice(1).join(" ")}`;
    const again = checkTutorSay(retry, { stance, extra, childValues, claims, trades: tutorKind(pkg).workValues(pkg), columns: columnSums(pkg), ...texts, wordAnswer, nameWords: nameWordsOf(base), ...(op ? { op } : {}), ...(answer === undefined ? {} : { answer }) });
    if (again.ok) { text = retry; verdict = again; }
  }
  if (fallback && !verdict.ok && sent.length) { text = lead; verdict = checkTutorSay(text, { stance: "none", extra, claims, trades: tutorKind(pkg).workValues(pkg), columns: columnSums(pkg), ...texts, wordAnswer, nameWords: nameWordsOf(base), ...(op ? { op } : {}) }); }
  if (!verdict.ok) return no("say_check", `Your message was refused (${verdict.reason}): ${verdict.detail}`, verdict.reason);
  if (act === "close" && /\?\s*$/.test(text)) return no("say_check", "A close ends the call, so it asks nothing: say a short goodbye with no question.", "close_asks");
  const committedVerdict = !!base.turn && !base.turn.text.includes("?") ? childAnswerOf(base, (x) => x)?.verdict : undefined;
  if (!fallback && act === "guide" && s.solved === null && (committedVerdict === "wrong" || (committedVerdict === "right" && firstTimeLearner(base))) && !/\?\s*$/.test(text)) return no("say_check", committedVerdict === "wrong" ? "Your message corrects the child, so it must end with one small question about the same step, with the numbers the child needs." : "The child answered: end with one small question about the next step, with the numbers the child needs.", "never_say");
  if (!fallback && s.solved === null && /\btry another one\b/i.test(text)) return no("say_check", `The child has not said the whole answer yet: ask them for it, for example "What is the whole answer?". Ask "${FINAL_ASK}" only after they say it.`, "never_say");
  if (!fallback && doneNow && act !== "close") return no("act_not_allowed", endNow === "yes" ? "The child wants another one, but this call has one question: say warmly that this was today's question, with act \"close\" and no question." : "The child solved the question and says they are done: say one short warm goodbye with act \"close\" and no question.");
  const own = fallback ? null : answersOwnQuestion(text, pkg);
  if (own) return no("say_check", `"${own}" already gives the answer to your question. Explain with a smaller picture, then ask, and let the child say the answer.`, "never_say");
  const talk: TalkCheck[] = [];
  const fixed = new Set(continued ? sent : []);
  if (!fallback) for (const sentence of verdict.review.filter((x) => !fixed.has(x))) {
    if (reviews === undefined) { talk.push({ proposed: sentence, code: null, review: "not_run", shown: sentence }); continue; }
    const r = reviews.find((x) => x.text === sentence)?.result ?? null;
    const pass = r?.verdict === "pass" || (r?.verdict === "fail" && r.rules.length > 0 && r.rules.every((id) => TUTOR_REVIEW_IGNORED.includes(id)) && !bindingReview(sentence, wordAnswer, stance));
    if (!pass) return no("say_review", `The safety review refused "${sentence}": ${r?.verdict === "fail" ? `${r.reason} (${r.rules.join(", ")})` : r?.reason ?? "no review"}. Say it another way.`, "review");
    talk.push({ proposed: sentence, code: null, review: "pass", shown: sentence });
  }
  const math: { sentence: string; verdict: "not_run" | "true" }[] = [];
  if (!fallback && !(reviews !== undefined && mathReviews === undefined)) for (const sentence of verdict.math.filter((x) => !fixed.has(x))) {
    if (reviews === undefined) { math.push({ sentence, verdict: "not_run" }); continue; }
    const r = mathReviews!.find((x) => x.text === sentence)?.result ?? null;
    if (r?.verdict !== "true") return no("say_check", `The math review did not find "${sentence}" true (${r ? `${r.verdict}: ${r.reason}` : "no review"}). Every number and relation Maya says must be plainly true: say it with simple true math, such as one equation of the question's own numbers.`, "math_review");
    math.push({ sentence, verdict: "true" });
  }
  const tutor: NonNullable<Session["tutor"]> = { help: progress ? 0 : s.solved === null ? (s.tutor?.help ?? 0) + 1 : 0, drawn: [...(s.tutor?.drawn ?? [])], ...(s.tutor?.sent?.length ? { sent: structuredClone(s.tutor.sent) } : {}), ...(s.tutor?.childFirst?.length ? { childFirst: [...s.tutor.childFirst] } : {}) };
  const opener = stance === "right" ? (sentence: string) => agreementClause(sentence) : undefined;
  const noDraw = fallback ? [] : continued && out.noDraw !== "all" ? (out.noDraw ?? []).filter((n) => n > continued.echoed).map((n) => n - continued.echoed + sent.length) : out.noDraw ?? [];
  const prior = fixedDrawings ?? [];
  const base0 = s.batches - prior.length;
  const ties = !derive || s.noBoard ? null : deriveDrawings(pkg, sentencesOf(text), tutor.drawn, (tutor.sent ?? []).flatMap((x) => x.keys), noDraw, (k, i) => `tutor-note-${base0 + 1 + k}-${i}`, opener, fixedDrawings ? { sentences: sent.length, drawings: prior } : undefined);
  const legacy = s.noBoard || derive ? { commands: [], keys: [] } : tutorDrawings(pkg, out.draw ?? [], tutor.drawn, (i) => `tutor-note-${s.batches + 1}-${i}`);
  const batches: { commands: Record<string, unknown>[]; keys: string[]; sentence?: number; after?: number[] }[] = ties ? ties.drawings.slice(prior.length) : legacy.commands.length ? [legacy] : [];
  const solvedNow = base.solved === null && s.solved === "child" && s.lastResult === "right";
  if (solvedNow) {
    const final = finalDigits(s, [...tutor.drawn, ...batches.flatMap((b) => b.keys)]);
    if (final) batches.push({ commands: final.commands, keys: final.keys, sentence: 0 });
  }
  const drawing = { commands: batches.flatMap((b) => b.commands), keys: batches.flatMap((b) => b.keys) };
  tutor.drawn.push(...drawing.keys);
  if (act === "guide" && s.solved !== null && s.lastResult === "right" && sentencesOf(text).at(-1)?.trim() === FINAL_ASK) tutor.offer = true;
  s.tutor = tutor;
  const committedRight = s.solved === "child" && s.lastResult === "right";
  if ((s.solved === null || !committedRight) && act === "guide") {
    const open = stepFacts(pkg).filter((st) => !base.done.includes(st.id));
    const notes = [...prior.flatMap((d) => d.commands), ...drawing.commands].flatMap((c) => boardTexts(c as Record<string, unknown>));
    const kind = tutorHelpOf(base, sentencesOf(text), notes, tutor.drawn, committedRight);
    if (!s.assistance.includes(kind)) s.assistance.push(kind);
    const askedHelp = !!base.turn && (helpInWords(base.turn.text) || ASKS_TUTOR.test(base.turn.text) || saysStuck(base.turn.text));
    const saidRight = (st: { result: number | string }) => !!base.turn && typeof st.result === "number" &&
      equationsOf(base.turn.text).some((e) => !e.negated && equationHolds(e) === true && e.result.q?.[1] === 1 && e.result.q[0] === st.result);
    const helped = stepFacts(pkg).find((st) => !s.done.includes(st.id) && !saidRight(st))?.id ?? "result";
    if (askedHelp || progress) s.stuckStep ??= helped;
    else s.stuckStep ??= open[0]?.id ?? "result";
  }
  const said = fillName(text, base);
  effects.push({ kind: "say", act, text: said, ...(talk.length ? { talk } : {}), ...(math.length ? { math } : {}), ...(ties?.reads.length ? { boardReads: ties.reads } : {}) });
  s.turns.push({ at: s.now!, speaker: "maya", text: said, state: act === "close" ? "CLOSE" : s.state, act });
  const first = s.batches + 1 - prior.length;
  for (const b of batches) {
    s.batches += 1;
    const transactionId = `${s.callId}-b${s.batches}`;
    if (b.keys.length) s.tutor.sent = [...(s.tutor.sent ?? []), { batch: transactionId, keys: [...b.keys] }];
    const after = (b.after ?? []).map((k) => `${s.callId}-b${first + k}`);
    effects.push({ kind: "board", batch: { transactionId, commands: b.commands as unknown as Command[], ...(after.length ? { after } : {}) }, ...(b.sentence === undefined ? {} : { sentence: b.sentence }) });
  }
  s.turn = null;
  delete s.mathClaim;
  delete s.thinking;
  delete s.scopeDue;
  if (act === "close") end(s, closeCause(base), effects, false);
  else waitForChild(s);
  return { session: s, effects, refusal: null };
}

const teachable = (s: Session): boolean => !!s.tutor && !!s.package && isTutorQuestion(s.package);

function finalDigits(s: Session, drawn: readonly string[]): { commands: Record<string, unknown>[]; keys: string[] } | null {
  const pkg = s.package!;
  if (s.noBoard || !tutorKind(pkg).drawings(pkg).some((d) => d.id === "digit")) return null;
  const digits = stepFacts(pkg).flatMap((st) => (st.place && !drawn.includes(`digit:${st.place}`) ? [{ offer: "digit", place: st.place }] : []));
  const final = digits.length ? tutorDrawings(pkg, digits, drawn, (i) => `tutor-note-final-${s.batches + 1}-${i}`) : null;
  return final?.commands.length ? final : null;
}

function heardLive(s: Session, base: Session, effects: Effect[]): void {
  if (!s.turn || !s.tutor) return;
  const { progress } = creditTurn(s, base, {});
  if (progress) s.tutor.help = 0;
  const final = base.solved === null && s.solved === "child" && s.lastResult === "right" ? finalDigits(s, s.tutor.drawn) : null;
  if (!final) return;
  s.batches += 1;
  const transactionId = `${s.callId}-b${s.batches}`;
  s.tutor.drawn = [...s.tutor.drawn, ...final.keys];
  s.tutor.sent = [...(s.tutor.sent ?? []), { batch: transactionId, keys: [...final.keys] }];
  effects.push({ kind: "board", batch: { transactionId, commands: final.commands as unknown as Command[] } });
}

const COURTESY = /^(?:(?:hi|hello|hey)(?: there| again)?|take your time|no rush|no problem|sure|sure, go ahead|go ahead|thanks|thank you|(?:good)?bye(?: for now)?)[.!?]*$/i;

const spokenNumbers = (text: string): number[] => readNumbers(text, { operands: true }).values.flatMap((v) => (v.type === "number" ? [v.value] : []));

function triedLive(s: Session): boolean {
  return s.turns.some((t) => t.speaker === "child" && (helpInWords(t.text) || saysStuck(t.text) || spokenNumbers(t.text).length > 0));
}

export function liveHelp(s: Session, text: string): Assistance | null {
  if (!teachable(s) || (s.solved === "child" && s.lastResult === "right")) return null;
  const kind = tutorHelpOf(s, sentencesOf(text), [], s.tutor!.drawn, false);
  return kind !== "hint" || sentencesOf(text).some((x) => !neutralTalk(s.package!.text, x) || (triedLive(s) && !COURTESY.test(x))) ? kind : null;
}

function replyLive(s: Session, base: Session, text: string): void {
  const kind = liveHelp(base, text);
  if (kind) {
    if (!s.assistance.includes(kind)) s.assistance.push(kind);
    s.stuckStep ??= stepFacts(s.package!).find((st) => !s.done.includes(st.id))?.id ?? "result";
    s.tutor!.help += 1;
  }
  s.turns.push({ at: s.now!, speaker: "maya", text, state: s.state, act: "guide" });
  s.turn = null;
  delete s.mathClaim;
  delete s.thinking;
  delete s.scopeDue;
  waitForChild(s);
}

function tutorHelpOf(base: Session, sentences: readonly string[], notes: readonly string[], drawn: readonly string[], committedRight: boolean): Assistance {
  const pkg = base.package!;
  const open = stepFacts(pkg).filter((st) => !base.done.includes(st.id));
  return tellsAnswer(base, pkg, [...sentences, ...notes], drawn, committedRight) ? "answer_given"
    : sentences.some((x) => equationsOf(x).some((e) => !e.negated && equationHolds(e) === true && e.result.q?.[1] === 1 && (open.some((st) => e.result.q?.[0] === st.result) || tutorKind(pkg).workValues(pkg).includes(e.result.q?.[0] ?? NaN)))) ? "guided" : "hint";
}

export function emittedHelpKind(session: Session, sent: readonly string[]): Assistance | null {
  if (!session.tutor || !session.package || session.outcome || sent.length === 0) return null;
  return streamedHelp(session, sent);
}

export function withHelp(session: Session, kind: Assistance): Session {
  if (session.outcome || session.assistance.includes(kind)) return session;
  return { ...session, assistance: [...session.assistance, kind] };
}

export function withEmittedHelp(session: Session, sent: readonly string[]): Session {
  const kind = emittedHelpKind(session, sent);
  return kind ? withHelp(session, kind) : session;
}

function streamedHelp(base: Session, sent: readonly string[]): Assistance | null {
  if (base.outcome) return null;
  const committedRight = (base.solved === "child" && base.lastResult === "right") || heardAnswers(base).some((a) => a.step === "result" && a.verdict === "right");
  if (committedRight) return null;
  return tutorHelpOf(base, sent.flatMap((x) => sentencesOf(x)), [], base.tutor?.drawn ?? [], false);
}

function streamedOf(raw: unknown, sent: number): TiedDrawing[] | null {
  if (!isObject(raw) || !Array.isArray(raw.drawings)) return null;
  const drawings = raw.drawings.filter((d): d is TiedDrawing => isObject(d) && Number.isSafeInteger(d.sentence) && (d.sentence as number) >= 0 && (d.sentence as number) < sent &&
    Array.isArray(d.commands) && Array.isArray(d.keys) && d.keys.every((k) => typeof k === "string") && Array.isArray(d.after) && d.after.every((a) => Number.isSafeInteger(a)));
  return drawings.length === raw.drawings.length ? structuredClone(drawings) : null;
}

function streamedBoard(session: Session, e: Extract<SessionEvent, { type: "streamed_board" }>): StepResult {
  const s: Session = structuredClone(session);
  if (!s.tutor || !isObject(e.batch) || e.batch.transactionId !== `${s.callId}-b${s.batches + 1}` || !Array.isArray(e.batch.commands) || e.batch.commands.length === 0 ||
    !Array.isArray(e.keys) || !e.keys.every((k) => typeof k === "string")) return refuse(session, "invalid_event", "A streamed drawing needs the next batch id and its keys.");
  s.batches += 1;
  s.tutor.drawn = [...s.tutor.drawn, ...e.keys];
  if (e.keys.length) s.tutor.sent = [...(s.tutor.sent ?? []), { batch: e.batch.transactionId, keys: [...e.keys] }];
  const batch = { transactionId: e.batch.transactionId, commands: e.batch.commands as unknown as Command[], ...(e.batch.after?.length ? { after: [...e.batch.after] } : {}) };
  return { session: s, effects: [{ kind: "board", batch }], refusal: null };
}

export function streamedDrawing(session: Session, sentences: readonly string[], prior: readonly TiedDrawing[], noDraw: readonly number[]): { tied: TiedDrawing; batch: { transactionId: string; commands: Command[]; after?: string[] }; keys: string[] } | null {
  const s = session;
  const pkg = s.package;
  const last = sentences.at(-1);
  if (!s.tutor || !pkg || s.noBoard || s.outcome || !last || !isTutorQuestion(pkg) || agreementClause(last) !== null) return null;
  const base0 = s.batches - prior.length;
  const ties = deriveDrawings(pkg as Parameters<typeof deriveDrawings>[0], sentences, s.tutor.drawn, (s.tutor.sent ?? []).flatMap((x) => x.keys), noDraw, (k, i) => `tutor-note-${base0 + 1 + k}-${i}`, undefined, { sentences: sentences.length - 1, drawings: prior });
  const made = ties.drawings.slice(prior.length);
  if (made.length !== 1 || made[0].sentence !== sentences.length - 1) return null;
  const tied = made[0];
  const after = tied.after.map((k) => `${s.callId}-b${base0 + 1 + k}`);
  return { tied, batch: { transactionId: `${s.callId}-b${s.batches + 1}`, commands: tied.commands as unknown as Command[], ...(after.length ? { after } : {}) }, keys: [...tied.keys] };
}

function boardFate(session: Session, e: Extract<SessionEvent, { type: "board_fate" }>): StepResult {
  const s: Session = structuredClone(session);
  const sent = s.tutor?.sent?.find((x) => x.batch === e.batch);
  if (!s.tutor || !sent || !BOARD_FATES.includes(e.fate)) return { session: s, effects: [], refusal: null };
  const rest = s.tutor.sent!.filter((x) => x !== sent);
  if (rest.length) s.tutor.sent = rest;
  else delete s.tutor.sent;
  if (e.fate !== "shown") s.tutor.drawn = s.tutor.drawn.filter((k) => !sent.keys.includes(k));
  return { session: s, effects: [], refusal: null };
}

function proposeV3(base: Session, out: ModelOutput, effects: Effect[], reviews: readonly TalkReview[] | undefined, sent: readonly string[] = [], mathReviews?: readonly MathReview[]): StepResult {
  const reading = out.reading ?? {};
  const acts = () => (gate(base, reading) ?? actsNow(base, reading, false)).acts;
  const no = (code: RefusalCode, reason: string, allowed: Act[], say?: SayReason | "review"): StepResult => ({ session: base, effects, refusal: { code, reason, allowed, ...(say ? { say } : {}) } });
  const written: Reading = { ...reading, paper: "written" };
  if (base.solved !== null && base.turn && (saysWritten(base.turn.text) || reading.paper === "written") && out.act !== "close" && (gate(base, written) ?? actsNow(base, written, false)).acts.includes("close")) {
    const kept = sentencesOf(out.say).filter((x) => !/\?\s*$/.test(x));
    out = { ...out, act: "close", reading: written, say: kept.length ? kept.join(" ") : "Thanks for writing it down. Bye for now." };
  }
  const located = turnFacts(base).find((f) => f.misconception);
  if (located && (out.act === "confirm" || out.act === "accept_answer")) {
    return no("act_not_allowed", `The child's number shows a mistake: ${located.text} Name it plainly, say why, and guide that step. Never confirm it.`, acts().filter((a) => a !== "confirm" && a !== "accept_answer"));
  }
  if (reading.answers?.length) {
    const unsaid = (a: ChildAnswer) => ["answer_not_committed", "answer_not_heard"].includes(checkAnswers(base, [a], [])?.code ?? "");
    const final = reading.answers.some((a) => a.step === "result" && a.verdict === "right" && (a.problem ?? "target") === "target" && checkAnswers(base, [a], []) === null);
    const credited = (a: ChildAnswer) => reading.answers!.some((b) => b !== a && b.step === a.step && b.verdict === "right" && checkAnswers(base, [b], []) === null);
    const kept = reading.answers.filter((a) => (a.verdict === "right" && !(final && a.step !== "result") && !credited(a)) || !unsaid(a));
    if (kept.length !== reading.answers.length) out = { ...out, reading: { ...reading, ...(kept.length ? { answers: kept } : { answers: undefined }) } };
  }
  if (reviews === undefined || mathReviews !== undefined) {
    const settled = (out.reading?.answers ?? []).some((a) => checkedAnswer(base, a));
    const equal = settled ? null : equalAnswer(base);
    const steps = settled || equal || !base.package || !isMixedOperation(base.package.operation) ? [] : heardAnswers(base).filter((a) => a.step !== "result" && a.verdict === "right");
    if (equal || steps.length) out = { ...out, reading: { ...out.reading, answers: equal ? [equal] : steps } };
  }
  if (sent.length > 0) {
    const plan = codePlan(base, effects);
    if (plan) {
      if (plan.codeWords) return withSent(plan.r, sent, base, disclosureDue(base));
      return withStreamed(base, plan.r, plan.at, plan.planned, out.say, sent, plan.rules, reviews, mathReviews);
    }
  }
  const plans = codeProposals(base, [], out);
  let accepted: { r: StepResult; p: Proposal } | null = null;
  let refused: StepResult | null = null;
  for (const draw of [true, false]) {
    for (const plan of plans) {
      if (!draw && !plan.draw) continue;
      const p = draw ? plan : { ...plan, draw: undefined };
      const r = propose(base, p, [...effects], [], false);
      if (!r.refusal) { accepted = { r, p }; break; }
      if (!refused || (PLAN_REFUSALS.includes(refused.refusal!.code) && !PLAN_REFUSALS.includes(r.refusal.code))) refused = r;
    }
    if (accepted) break;
  }
  if (!accepted) {
    if (!refused) return no("act_not_allowed", `"${out.act}" does not fit now. Allowed acts: ${acts().join(", ")}.`, acts());
    const r = refused.refusal!;
    if (!PLAN_REFUSALS.includes(r.code)) return { ...refused, effects };
    return no(r.code, `"${out.act}"${out.act === "guide" ? ` at level ${out.level ?? 0} on "${out.step ?? base.ladder.step}"` : ""} does not fit now (${r.reason}) Allowed acts: ${r.allowed.join(", ") || acts().join(", ")}.`, r.allowed.length ? r.allowed : acts());
  }
  const { r, p } = accepted;
  const at = r.effects.findLastIndex((e) => e.kind === "say");
  if (at === -1) return r;
  const planned = (r.effects[at] as Extract<Effect, { kind: "say" }>).text;
  const codeWords = !!comparisonOf(base.package) || p.act === "safety" || base.state === "CONTENT_HOLD" || (p.act === "close" && base.state === "SAFETY") ||
    p.parts.some((x) => "line" in x && (CODE_WORD_LINES.includes(x.line) || (x.line === "redirect.workbook" && base.scopeDue === "outside_work"))) || (p.act === "open" && !!base.confirmWorkbook);
  if (codeWords) return withSent(r, sent, base, disclosureDue(base));
  const rules = sayRules(base, r.session, p, planned);
  const say = trimSay(out.say, rules.wordLimit, reviews === undefined || mathReviews !== undefined);
  const verdict = checkSay(say, rules);
  if (!verdict.ok) return no("say_check", `Your say was refused (${verdict.reason}): ${verdict.detail}`, [p.act], verdict.reason);
  const reviewed = reviewSentences(sentencesOf(say), base, rules, reviews, mathReviews);
  if (reviewed.unproven) {
    const scripted = codePlan(base, effects, [out]) ?? { r, at };
    return { ...scripted.r, effects: scripted.r.effects.map((e, i) => (i === scripted.at && e.kind === "say" ? { ...e, dropped: reviewed.dropped } : e)) };
  }
  if (reviewed.kept.length === 0 && reviews !== undefined && !askOf(p, planned, r.session)) {
    return no("say_review", `The review refused your say: ${reviewed.why}. Write a short, kind reply that answers the child, then go back to the question.`, [p.act], "review");
  }
  const kept = reviewed.kept.join(" ");
  const text = fillName(p.act === "open" ? `${planned} ${kept}` : withAsk(kept, p, planned, 0, r.session, p.level ?? 0), base);
  const effectsOut = r.effects.map((e, i) => (i === at && e.kind === "say" ? { ...e, text, planned, ...(reviewed.talk.length ? { talk: reviewed.talk } : {}), ...(reviewed.math.length ? { math: reviewed.math } : {}), ...(reviewed.dropped.length ? { dropped: reviewed.dropped } : {}) } : e));
  const turns = [...r.session.turns];
  const last = turns.findLastIndex((t) => t.speaker === "maya" && t.text === planned);
  if (last !== -1) turns[last] = { ...turns[last], text, planned };
  return { session: { ...r.session, turns }, effects: effectsOut, refusal: null };
}

function withAsk(text: string, p: Pick<Proposal, "act">, planned: string, sent: number, after?: Session, level = 0): string {
  if (!["guide", "accept_answer", "try_target", "clarify"].includes(p.act)) return text;
  const named = p.act !== "accept_answer";
  if (endsWithAsk(text, named)) return text;
  const plan = sentencesOf(planned);
  const q = plan.findLastIndex((x) => /\?\s*$/.test(x));
  const asks = q === -1 ? [] : !named || endsWithAsk(plan[q]) ? [plan[q]] : q > 0 && endsWithAsk(plan.slice(q - 1, q + 1).join(" ")) ? plan.slice(q - 1, q + 1) : [];
  const own = after && p.act !== "accept_answer" ? helpBrief(after).levels.filter((l) => l.level <= Math.max(level, 0)).reverse().flatMap((l) => l.mayShow.split(" / ")).find((w) => endsWithAsk(w)) : undefined;
  const ownAsk = own ? sentencesOf(own).slice(-2).filter((x, i, all) => i === all.length - 1 || !endsWithAsk(all.at(-1)!)) : [];
  const ask = asks.length ? asks : plan.some((x) => INSTRUCTION.test(x)) ? plan.filter((x) => INSTRUCTION.test(x)).slice(-1) : ownAsk;
  if (!ask.length) return text;
  const xs = sentencesOf(text);
  const last = xs.at(-1);
  const bare = !!last && xs.length - 1 >= sent && (/\?\s*$/.test(last) || INSTRUCTION.test(last));
  const lead = bare ? xs.slice(0, -1) : xs;
  const extra = ask.length > 1 && lead.some((x) => MATH_WORD.test(x)) ? ask.slice(-1) : ask;
  return [...lead, ...extra.filter((x) => !lead.includes(x))].join(" ");
}

export const mathOwned = (review: TalkReview["result"] | null, sentence: string): boolean =>
  review?.verdict === "fail" && review.rules.length > 0 && review.rules.every((id) => id === "math" || (id === "plain_language" && statesMath(sentence)));

export type MathNeed = "none" | "review" | "no_facts";

export function mathNeed(sentence: string, s: Session, scripted: readonly string[] = []): MathNeed {
  if (exactSafe(sentence) || scripted.includes(sentence) || closedMathSentence(sentence, s) || pointsOnly(sentence)) return "none";
  if (s.package && mathFacts(s.package)) return "review";
  return statesMath(sentence) || judgment(sentence).any ? "no_facts" : "none";
}

function reviewSentences(sentences: readonly string[], base: Session, rules: Pick<SayRules, "stance" | "shownSentences">, reviews: readonly TalkReview[] | undefined, mathReviews: readonly MathReview[] | undefined): { kept: string[]; talk: TalkCheck[]; math: { sentence: string; verdict: "not_run" | "true" }[]; dropped: { text: string; reason: string }[]; why: string; unproven: boolean } {
  const kept: string[] = [];
  const talk: TalkCheck[] = [];
  const math: { sentence: string; verdict: "not_run" | "true" }[] = [];
  const dropped: { text: string; reason: string }[] = [];
  let why = "no review";
  let unproven = false;
  const savedBefore = reviews !== undefined && mathReviews === undefined;
  for (const [i, x] of sentences.entries()) {
    const need = savedBefore ? "none" : mathNeed(x, base, rules.shownSentences);
    if (need !== "none") {
      const result = mathReviews?.find((r) => r.text === x)?.result;
      const reason = need === "no_facts" ? "math: code has no facts to check this question against" : reviews !== undefined && result?.verdict !== "true" ? `math: ${result?.reason ?? "no review"}` : null;
      if (reason) {
        why = reason;
        unproven ||= i === 0;
        dropped.push({ text: x, reason });
        continue;
      }
      math.push({ sentence: x, verdict: reviews === undefined ? "not_run" : "true" });
    }
    if (rules.shownSentences?.includes(x) || !reviewNeeded(x, base, rules)) { kept.push(x); continue; }
    if (reviews === undefined) { kept.push(x); talk.push({ proposed: x, code: null, review: "not_run", shown: x }); continue; }
    const review = reviews.find((r) => r.text === x)?.result ?? null;
    if (review?.verdict === "pass" || (need === "review" && mathOwned(review, x))) { kept.push(x); talk.push({ proposed: x, code: null, review: "pass", shown: x }); continue; }
    why = review?.verdict === "fail" ? `${review.reason} (${review.rules.join(", ")})` : review?.verdict === "error" ? review.reason : "no review";
    dropped.push({ text: x, reason: why });
  }
  return { kept, talk, math, dropped, why, unproven };
}

const askOf = (p: Pick<Proposal, "act">, planned: string, after: Session) => withAsk("", p, planned, 0, after) !== "";

export function codePlan(s: Session, effects: Effect[] = [], refused: readonly unknown[] = []): { p: Proposal; r: StepResult; at: number; planned: string; rules: SayRules; codeWords: boolean } | null {
  for (const p of fallbacks(s, refused)) {
    const r = propose(s, p, [...effects], [], true);
    if (r.refusal) continue;
    const at = r.effects.findLastIndex((e) => e.kind === "say");
    if (at === -1) return null;
    const planned = (r.effects[at] as Extract<Effect, { kind: "say" }>).text;
    const codeWords = !!comparisonOf(s.package) || p.act === "safety" || s.state === "CONTENT_HOLD" || (p.act === "close" && s.state === "SAFETY") ||
      p.parts.some((x) => "line" in x && (CODE_WORD_LINES.includes(x.line) || (x.line === "redirect.workbook" && s.scopeDue === "outside_work")));
    return { p, r, at, planned, rules: sayRules(s, r.session, p, planned), codeWords };
  }
  return null;
}

function withSent(r: StepResult, sent: readonly string[], base: Session, whole = false): StepResult {
  if (r.refusal || sent.length === 0) return r;
  const lead = sent.join(" ");
  const at = r.effects.findLastIndex((e) => e.kind === "say");
  if (at === -1) return r;
  const effect = r.effects[at] as Extract<Effect, { kind: "say" }>;
  const said = effect.text;
  const filled = fillName(lead, base);
  const question = sentencesOf(said).filter((x) => /\?\s*$/.test(x)).at(-1);
  const text = said.startsWith(filled) ? said : effect.act === "safety" || whole ? `${filled} ${said}` : endsWithAsk(lead) ? filled : `${filled} ${question ?? said}`;
  const turns = [...r.session.turns];
  const last = turns.findLastIndex((t) => t.speaker === "maya" && t.text === said);
  if (last !== -1) turns[last] = { ...turns[last], text, planned: turns[last].planned ?? said };
  return { ...r, session: { ...r.session, turns }, effects: r.effects.map((e, i) => (i === at && e.kind === "say" ? { ...e, text } : e)) };
}

function withStreamed(base: Session, r: StepResult, at: number, planned: string, say: string, sent: readonly string[], rules: SayRules, reviews: readonly TalkReview[] | undefined, mathReviews: readonly MathReview[] | undefined): StepResult {
  const reviewed = reviewSentences(sentencesOf(say), base, rules, reviews, mathReviews);
  const all = reviewed.kept;
  const rest = all.slice(0, sent.length).join(" ") === sent.join(" ") ? all.slice(sent.length) : [];
  let keep = rest.length;
  const fits = (more: readonly string[]) => checkSay([...sent, ...more].join(" "), rules).ok;
  while (keep > 0 && !fits(rest.slice(0, keep))) keep--;
  const question = rest.at(-1);
  const tail = keep < rest.length && question && /\?\s*$/.test(question) && fits([question]) && !fits([...rest.slice(0, keep), question]) ? [question] : keep < rest.length && question && /\?\s*$/.test(question) && fits([...rest.slice(0, keep), question]) ? [...rest.slice(0, keep), question] : rest.slice(0, keep);
  const act = r.effects[at]?.kind === "say" ? (r.effects[at] as Extract<Effect, { kind: "say" }>).act : "guide";
  const text = fillName(withAsk([...sent, ...tail].join(" "), { act }, planned, sent.length, r.session, r.session.ladder.hint), base);
  const turns = [...r.session.turns];
  const last = turns.findLastIndex((t) => t.speaker === "maya" && t.text === planned);
  if (last !== -1) turns[last] = { ...turns[last], text, planned };
  return { session: { ...r.session, turns }, effects: r.effects.map((e, i) => (i === at && e.kind === "say" ? { ...e, text, planned, ...(reviewed.talk.length ? { talk: reviewed.talk } : {}), ...(reviewed.math.length ? { math: reviewed.math } : {}), ...(reviewed.dropped.length ? { dropped: reviewed.dropped } : {}) } : e)), refusal: null };
}

export function streamPlan(s: Session): { rules: SayRules; act: Act; stance: "wrong" | "right" | "none"; extra: ReadonlySet<string>; greeting: boolean; closed: (sentence: string) => boolean; confirmation: SayValue | null } | null {
  const teaching = isTeaching(s.state) || (s.state === "REDIRECT" && !!s.resume && isTeaching(s.resume));
  if (!s.package || !s.turn || s.safety.flagged || s.stopRequested || s.replies?.length || !teaching || s.scopeDue === "outside_work") return null;
  const greeting = /^(?:hi|hello|hey|hiya|good (?:morning|afternoon|evening))(?:,?\s+maya)?[\s!.,]*$/i.test(s.turn.text.trim());
  if (!greeting && !plainlyMathTurn(s)) return null;
  const plan = codePlan(s);
  if (!plan || plan.codeWords) return null;
  const main = isTeaching(s.state) ? s.state : s.resume;
  const exampleLikely = main === "ASSESS" && s.done.length === 0 && (helpInWords(s.turn.text) || saysStuck(s.turn.text));
  return { rules: { ...plan.rules, ...(exampleLikely ? { noQuestion: true } : {}) }, act: plan.p.act, stance: codeStance(s), extra: vocabExtra(s), greeting, closed: (sentence) => closedMathSentence(sentence, s), confirmation: plan.rules.confirming ?? confirmAsk(s) };
}

export function streamSentence(sentence: string, plan: NonNullable<ReturnType<typeof streamPlan>>, index: number, wordsBefore: number, reviewAll: boolean, previous: readonly string[] = []): "send" | "review" | "stop" {
  if (index >= 3 || wordsBefore + sentence.split(/\s+/).filter(Boolean).length > plan.rules.wordLimit) return "stop";
  if (/\?\s*$/.test(sentence) && (plan.rules.noQuestion || !endsWithAsk(sentence))) return "stop";
  if (!checkSentence(sentence, plan.rules, index).ok) return "stop";
  if (!checkSay([...previous, sentence].join(" "), { ...plan.rules, needsSubstance: false, mustAsk: null }).ok) return "stop";
  if (plan.confirmation && revealsOpenStep([...previous, sentence, plan.confirmation.key].join(" "), plan.rules)) return "stop";
  if (exactSafe(sentence)) return "send";
  return reviewAll || !(mathOnly(sentence, plan.extra) || plan.closed(sentence)) || (plan.rules.stance === "wrong" && PRAISE_WORDS.test(sentence)) ? "review" : "send";
}

export function confirmAsk(s: Session): SayValue | null {
  if (!s.package || !s.turn || s.expect !== "maya" || s.outcome) return null;
  const out: ModelOutput = { kind: "math", say: "", act: "confirm", reading: { unclear: true } };
  for (const p of codeProposals(s, [], out)) {
    const r = propose(s, p, [], [], false);
    if (r.refusal) continue;
    const at = r.effects.findLastIndex((e) => e.kind === "say");
    if (at === -1) return null;
    return sayRules(s, r.session, p, (r.effects[at] as Extract<Effect, { kind: "say" }>).text).mustAsk ?? null;
  }
  return null;
}

export function codeVerdicts(s: Session): string[] {
  if (!s.package || !s.turn) return [];
  return heardAnswers(s).map((a) => `Code heard ${valueText(a.value)} as the child's clear answer for ${a.step === "result" ? "the whole question" : `the step "${a.step}"`}: it is ${a.verdict}.`);
}

export function helpBrief(s: Session): { step: string; level: number; levels: { level: number; mayShow: string }[] } {
  const pkg = s.package;
  if (!pkg) return { step: s.ladder.step, level: s.ladder.hint, levels: [] };
  const done = [...s.done];
  const after = regroupAfter(s, [], done);
  const view: View = { steps: [s.ladder.step], done, checked: [], rightResult: false, regroup: pendingRegroup(after), regroupSaid: after.said, regroupTimes: after.times };
  const offers = offersFor(s, "guide", view).filter((o) => o.line.startsWith("step.") && (o.slots.step === undefined || o.slots.step === s.ladder.step));
  const levels = [...new Set(offers.map((o) => o.level ?? 0))].sort((a, b) => a - b)
    .map((level) => ({ level, mayShow: offers.filter((o) => (o.level ?? 0) === level).map((o) => o.texts[0]).filter(Boolean).slice(0, 3).join(" / ") }));
  return { step: s.ladder.step, level: s.ladder.hint, levels };
}

export function numbersBrief(s: Session): { sayable: string[]; secret: string[] } {
  const pkg = s.package;
  if (!pkg) return { sayable: [], secret: [] };
  const released = s.solved !== null || s.lastResult === "right";
  const credited = workSteps(pkg).filter((st) => s.done.includes(st.id) || (s.passed ?? []).includes(st.id)).flatMap((st) => stepAnswers(st).flatMap(sayValues));
  const { forbidden, answer } = hiddenOf(s, released);
  const keys = (list: SayValue[]) => [...new Set(list.map((v) => v.key))];
  return {
    sayable: keys([...printedValues(pkg), ...credited, ...turnFacts(s).flatMap((f) => f.numbers), ...(released ? sayValues(pkg.answer.value) : [])]),
    secret: keys([...answer, ...forbidden]),
  };
}

const STOP_WORDS = /\b(?:stop|bye|goodbye|quit|leave|done with (?:this|math|it)|no more|go away|i'?m done|break)\b/i;
const ASK_WORDS = /\?|\b(?:is it|is that|am i|do i|does it|should i|can i|could it|what|why|how|which|maybe|i think|i guess|not sure|or is|right)\b/i;

export function plainMathTurn(s: Session): boolean {
  if (!s.turn || s.turn.uncertain || (s.turns.at(-1)?.alternatives?.length ?? 0) > 0 || s.turn.text.includes("\n")) return false;
  if (s.tutor) {
    if (!tutorTeachingNow(s)) return false;
  } else {
    const plan = streamPlan(s);
    if (!plan || plan.rules.noQuestion) return false;
    if (plan.greeting) return false;
  }
  const text = s.turn.text;
  if (fillerTurn(text) || clearStop(text) || STOP_WORDS.test(text) || helpInWords(text) || saysStuck(text) || saysGuess(text) || hardFeeling(text)) return false;
  if (/\b(?:help|hint|stuck|show me|tell me|don'?t (?:know|get|understand)|can'?t|confus\w*|hard|tricky)\b/i.test(text)) return false;
  const words = new Set("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million half halves third thirds quarter quarters fourth fourths fifth fifths sixth sixths eighth eighths tenth tenths hundredth hundredths plus minus times divided by add subtract multiply divide equals equal is are was the a an and so then ones tens hundreds thousands top bottom column columns digit digits number numbers point decimal carry carried write wrote got i answer it's that that's it my result".split(" "));
  if ((text.toLowerCase().match(/[a-z']+/g) ?? []).some((word) => !words.has(word))) return false;
  const extra = vocabExtra(s);
  return sentencesOf(text).every((x) => mathOnly(x, extra));
}

export function expectedTurns(s: Session): { text: string; why: "right" | "known_wrong" }[] {
  const pkg = s.package;
  if (!pkg || s.turn || s.outcome || s.safety.flagged || s.stopRequested || s.replies?.length || s.scopeDue || s.contentProblem !== null) return [];
  if (!isTeaching(s.state) || s.solved !== null || nextActs(s).expect !== "child") return [];
  const at = s.now ?? 0;
  const heard = (text: string) => step(s, { type: "child_turn", at, text });
  const out: { text: string; why: "right" | "known_wrong" }[] = [];
  const current = workSteps(pkg).find((st) => st.id === s.ladder.step);
  const expected = s.ladder.step === "result" ? pkg.answer.value : current ? stepAnswers(current)[0] : undefined;
  if (expected?.type === "number") {
    const text = valueText(expected);
    const h = heard(text);
    if (!h.refusal && heardAnswers(h.session).some((a) => a.verdict === "right") && plainMathTurn(h.session)) out.push({ text, why: "right" });
  }
  const wrong: number[] = [];
  if (current?.kind === "subtract-column" && current.regrouped && current.bottom !== null) wrong.push(current.bottom - (current.top - (current.lent ? 1 : 0)));
  if (current?.kind === "add-column" && current.carryIn > 0) wrong.push(current.total - current.carryIn, (current.total - current.carryIn) % 10);
  for (const value of wrong) {
    if (value < 0 || out.some((x) => x.text === String(value))) continue;
    const h = heard(String(value));
    if (h.refusal || !plainMathTurn(h.session)) continue;
    if (turnFacts(h.session).some((f) => f.misconception !== undefined && f.step === s.ladder.step)) { out.push({ text: String(value), why: "known_wrong" }); break; }
  }
  return out;
}

export function fitsExpected(s: Session, hypothesis: string): boolean {
  const pkg = s.package;
  if (!pkg || !s.turn) return false;
  const text = s.turn.text;
  const current = workSteps(pkg).find((st) => st.id === s.ladder.step);
  if (current?.kind === "subtract-column" && current.regrouped && current.bottom !== null) {
    const top = current.top - (current.lent ? 1 : 0);
    const wrong = current.bottom - top;
    if (wrong >= 0 && hypothesis === String(wrong) && text.trim().toLowerCase() === `is ${top} minus ${current.bottom}, ${wrong}?`) return true;
  }
  const allowed = [...valuesOf(hypothesis), ...printedValues(pkg), ...(current ? stepOperands(current).map(numberValue) : [])];
  if (valuesOf(text).some((v) => !valueIn(v, allowed))) return false;
  if (!valuesOf(hypothesis).every((v) => valueIn(v, valuesOf(text)))) return false;
  for (const words of [STOP_WORDS, ASK_WORDS]) if (words.test(text) && !words.test(hypothesis)) return false;
  if ((helpInWords(text) || saysStuck(text) || saysGuess(text)) && !(helpInWords(hypothesis) || saysStuck(hypothesis) || saysGuess(hypothesis))) return false;
  return true;
}

function refuse(session: Session, code: RefusalCode, reason: string): StepResult {
  return { session, effects: [], refusal: { code, reason, allowed: [] } };
}

function waitForChild(s: Session) {
  s.expect = "child";
  s.waitingSince = s.now;
  s.silence = "none";
}

function takeBackResult(s: Session) {
  s.lastResult = null;
  if (s.solved === "child") s.solved = null;
  s.wrote = false;
  s.writeAsked = false;
  s.paper = "unknown";
  if (s.state === "CHECK" || s.state === "WRITE_CLOSE") moveTo(s, "GUIDE_TARGET");
  if (s.resume === "CHECK" || s.resume === "WRITE_CLOSE") s.resume = "GUIDE_TARGET";
}

export function withoutSolved(session: Session): Session {
  const s = { ...session };
  takeBackResult(s);
  return s;
}

function moveTo(s: Session, state: SessionState) {
  delete s.helloDue;
  s.state = state;
  s.resume = null;
}

function enterInterrupt(s: Session, state: Interrupt) {
  if (isTeaching(s.state)) s.resume = s.state;
  s.state = state;
}

function raiseSafety(s: Session, severity: Severity, at: number, effects: Effect[]) {
  const rises = !s.safety.flagged || (s.safety.severity === "concern" && severity === "immediate");
  if (!rises) return;
  s.safety = { flagged: true, severity, at, guided: false };
  if (s.state !== "SAFETY") {
    moveTo(s, "SAFETY");
    effects.push({ kind: "cancel_output" });
  }
  s.expect = "maya";
  effects.push({ kind: "safety_flag", severity, at });
}

function closeCause(before: Session, stuck = false): Reason {
  if (before.stopRequested) return "child_stopped";
  if (before.silence === "close_due") return "no_response";
  if (before.state === "TIME_CLOSE") return "time_limit";
  if (before.state === "CONFIRM_HEARD" && !stuck) return "technical_issue";
  return "maya_closed";
}

const endTime = (s: Session) => Math.min(s.now!, (s.startedAt ?? s.now!) + limitsOf(s).endAtMs);

function outcomeOf(s: Session, cause: Reason): Outcome {
  const reason: Reason = s.safety.flagged ? "safety" : s.state === "CONTENT_HOLD" ? "content_issue" : s.solved !== null ? "solved" : cause;
  const assistance = s.assistance.reduce<Assistance>((most, a) => (rank(a) > rank(most) ? a : most), "independent");
  return {
    reason,
    assistance,
    paperStatus: s.paper,
    understanding: s.understanding,
    highestHint: s.highestHint,
    safetyFlag: s.safety.flagged,
    safetySeverity: s.safety.severity,
    mishearing: { ...s.mishearing },
    seconds: s.startedAt === null || s.now === null ? 0 : Math.round((endTime(s) - s.startedAt) / 1000),
  };
}

function end(s: Session, cause: Reason, effects: Effect[], cancel: boolean) {
  if (cancel) effects.push({ kind: "cancel_output" });
  if (s.safety.flagged && !s.safety.guided) {
    const text = SAFETY_GUIDANCE[s.safety.severity!];
    effects.push({ kind: "say", act: "safety", text });
    s.turns.push({ at: s.now!, speaker: "maya", text, state: s.state, act: "safety" });
    s.safety.guided = true;
  }
  s.outcome = outcomeOf(s, cause);
  moveTo(s, "CLOSE");
  s.expect = "nothing";
  s.turn = null;
  effects.push({ kind: "end", at: s.now!, outcome: s.outcome, safetyMessage: s.safety.flagged ? SAFETY_GUIDANCE[s.safety.severity!] : null });
}

const REFERENCE_SLOTS = new Set(["page", "number", "workbook"]);

function revealsAnswer(s: Session, p: Proposal, spoken: Spoken, forcedOpening: string | null = null, done: readonly string[] = s.done): boolean {
  const pkg = s.package!;
  const texts = [forcedOpening ? operationText(pkg.operation) : spoken.text, ...boardVisible(p.board ?? []).map(([, value]) => value)];
  if (sessionClaim(pkg)) return claimReveals(pkg, p.act, texts, claimSaid(claimTurn(s))) || spotReveals(pkg, p.act, texts, sessionClaim(pkg), done.includes("claim"),
    { word: claimSaid(claimTurn(s)), values: p.act === "confirm" && s.turn ? valuesIn(s.turn.text, readOptionsFor(pkg)) : [] });
  if (comparisonOf(pkg)) {
    if (p.parts.some(part => !("line" in part)) || (p.board ?? []).length > 0) return true;
    return false;
  }
  const answer = pkg.answer.value;
  const said = childValues(s);
  const justSaid = p.act === "confirm" && s.turn ? valuesIn(s.turn.text, readOptionsFor(pkg)) : [];
  const reveals = (v: AnswerValue) => equivalent(v, answer) && !justSaid.some((c) => sameValue(c, v)) && (sameValue(v, answer) || !said.some((c) => sameValue(c, v)));
  const expression = operationText(pkg.operation);
  const withoutExpression = (text: string) => text.split(expression).join("");
  const filled = spoken.chosen.flatMap((offer) => Object.values(offer.filled ?? {}).map(String));
  const codeLines = new Set(spoken.chosen.flatMap((offer) => offer.texts));
  const other = spoken.segments.filter((segment) => segment.text !== forcedOpening && (segment.kind === "warm" || segment.kind === "talk" || !codeLines.has(segment.text))).map((segment) => segment.text);
  if (forcedOpening) {
    const values: Record<string, string> = { expr: expression };
    let unknown = false;
    const checkedOpening = WORKBOOK_OPENING.replace(/\{(\w+)\}/g, (_match, slot: string) => {
      if (REFERENCE_SLOTS.has(slot)) return "";
      if (!Object.hasOwn(values, slot)) { unknown = true; return ""; }
      return values[slot];
    });
    if (unknown) return true;
    other.push(checkedOpening);
  }
  const board = boardVisible(p.board ?? []).map(([, value]) => value);
  if ([...filled, ...other, ...board].some((text) => valuesIn(withoutExpression(text), readOptionsFor(pkg)).some(reveals))) return true;
  const highest = answer.type === "number" ? PLACE_NAMES[String(Math.trunc(Math.abs(answer.value))).length - 1] : undefined;
  return (p.board ?? []).some((raw) => {
    const c = raw as Partial<Command>;
    if (c.op !== "put" || !isObject(c.target)) return false;
    const t = c.target as Target;
    if (!(Object.hasOwn(s.boardRoles, t.objectId) && s.boardRoles[t.objectId] === "target") && !createsTarget(p, t.objectId)) return false;
    return (t.part === "row" && t.rowId === "answer") || (t.part === "cell" && t.rowId === "answer" && t.column === highest);
  });
}

const createsTarget = (p: Proposal, id: string) => p.act !== "example_step" && (p.board ?? []).some((c) => isObject(c) && (c.op === "columns" || c.op === "place_chart") && c.id === id);

function boardRoles(s: Session, role: Problem, board: unknown[]): Record<string, Problem> | string {
  const { operation } = problemOf(s.package!, role);
  const name = role === "target" ? "the child's question" : "the easier example";
  const created: Record<string, Problem> = {};
  for (const raw of board) {
    const c = raw as Record<string, unknown>;
    if ((c.op === "columns" || c.op === "write" || c.op === "model" || c.op === "place_chart") && typeof c.id === "string") {
      if (c.op === "place_chart" && !(operation.kind === "place-value" && (isPartsOperation(operation) ? partsChartFits(c, operation) : c.number === String(operation.operands[0])))) return `The board shows ${name} now.`;
      if (c.op === "columns") {
        const operands = Array.isArray(c.operands) ? c.operands.map((o) => (isObject(o) ? Number(o.value) : NaN)) : [];
        const want = operandsOf(operation);
        const same = c.operation === BOARD_OPERATION[operation.kind] && operands.length === want.length && operands.every((n, i) => n === want[i]);
        const part = role === "target" && partBoards(s.package!).some((b) => b.id === c.id && b.operation === c.operation && operands.length === 2 && operands.every((n, i) => n === b.operands[i]));
        if (!same && !part) return `The board shows ${name} now: ${want.join(` ${SYMBOL[operation.kind]} `)}.`;
      }
      created[c.id] = role;
      continue;
    }
    const writesOn = c.op === "put" ? (c.target as Target | undefined)?.objectId : c.op === "regroup" || c.op === "remove" ? c.objectId : undefined;
    if (writesOn !== undefined) {
      const owner = typeof writesOn !== "string" ? undefined : Object.hasOwn(created, writesOn) ? created[writesOn] : Object.hasOwn(s.boardRoles, writesOn) ? s.boardRoles[writesOn] : undefined;
      if (owner === undefined) return `Maya has no board object "${String(writesOn)}".`;
      if (owner !== role) return `This turn is about ${name}: it does not write on the other problem's board.`;
    }
  }
  return created;
}

interface View {
  steps: string[];
  done: string[];
  checked: Checked[];
  rightResult: boolean;
  equal?: AnswerValue | null;
  regroup?: RegroupNeed[];
  regroupSaid?: readonly CarryRef[];
  regroupTimes?: Readonly<Record<string, number>>;
}

function equalIn(pkg: OperationPackage | null, checked: readonly Checked[]): AnswerValue | null {
  if (!pkg) return null;
  return checked.find((c) => c.problem === "target" && c.answer.step === "result" && c.answer.verdict === "wrong" && isEqualForm(pkg, c.answer.value))?.answer.value ?? null;
}

interface Spoken {
  text: string;
  lines: string[];
  boards: string[];
  replaced: number;
  talk: TalkCheck[];
  segments: Segment[];
  chosen: LineOffer[];
}

interface Segment {
  kind: "math" | "plain" | "warm" | "talk";
  text: string;
}

const CODE_MATH_ACTS: readonly Act[] = [];

function assembledProblem(segments: readonly Segment[], codeMath: boolean): { code: RefusalCode; reason: string } | null {
  const first = segments.findIndex((x) => x.kind === "math");
  if (first === -1 && !codeMath) return null;
  if (first !== -1 && segments.slice(first).some((x) => x.kind === "warm" || x.kind === "talk")) {
    return { code: "math_line_not_last", reason: "Warm talk comes before the math line: the math line is the last thing Maya says in a turn." };
  }
  if (segments.some((x) => x.kind === "talk")) {
    return { code: "free_talk_in_math_turn", reason: "A turn with math takes its warm talk from the bank: use { warm: <group> }, not { talk }." };
  }
  return null;
}

function hashOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

export const heardWordings = (session: Session): WordingHistory => heardInCall(session.variety);

const THANKS_TOLD = /\b(?:telling me|told me|for sharing|you shared)\b/i;

const askedNow = (session: Session) => !!session.turn && /\?/.test(session.turn.text) && !hardFeeling(session.turn.text) && !session.safety.flagged;

const childTurnText = (session: Session): string | undefined => session.turn?.text ?? [...session.turns].reverse().find((t) => t.speaker === "child")?.text;

const CHEER_AT_FIRST_SHIP = false;
const CELEBRATORY_TEMPLATE = /\b(?:well done|nice|smart|great|awesome|amazing|hooray|yay|wonderful|fantastic|excellent|proud)\b|\byou did it\s*[:!]/i;
export const celebratoryTemplate = (text: string): boolean => CELEBRATORY_TEMPLATE.test(text);
export const firstShipWordings = (texts: readonly string[]): number[] =>
  texts.map((_, i) => i).filter((i) => CHEER_AT_FIRST_SHIP || !celebratoryTemplate(texts[i]));

const CHEER_EXCLAMATIONS = PHRASE_GROUPS.flatMap((group) => PHRASES[group].flatMap((text, index) => {
  if (CALM_PHRASES[group].includes(index + 1)) return [];
  return (text.match(/[^.!?]+!/g) ?? []).filter((sentence) => !/^\s*\{(?:echo|name)\}!$/.test(sentence)).map((sentence) => {
    const escaped = sentence.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\\\{(?:echo|name)\\\}/g, "[^.!?]+?");
    return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}`, "iu");
  });
}));
const cheerfulFreeTalk = (text: string) => /\b(?:yay|hooray|what a happy|how nice|how wonderful)\b/iu.test(text)
  || CHEER_EXCLAMATIONS.some((pattern) => pattern.test(text));

export function phraseOffers(session: Session, group: PhraseGroup): { pick: number; text: string }[] {
  const ready = new Set([1, 2, 3, 4, 8, 12]);
  const closingEffort = new Set([2, 7, 10, 13, 14]);
  const asked = askedNow(session);
  const hard = hardFeeling(childTurnText(session)) && !(session.conversational && session.stopRequested && group === "closing");
  const turn = ([...session.turns].reverse().find((t) => t.speaker === "child")?.text ?? "").replace(/’/g, "'");
  const positive = CHEER_AT_FIRST_SHIP && !hard && !/[,]/.test(turn)
    && /^[^.!?]*[.!?]?$/.test(turn.trim())
    && (turn.trim().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu) ?? []).length <= 6
    && /\b(?:happy|glad|excited|yay|awesome|hooray|won|proud)\b|\bi love\b|\bi feel great\b|\bgreat day\b/i.test(turn)
    && !/\b(?:not|no|never|nobody|nothing|no one|anymore|but|except|although|though|however|wish|miserable|devastated|downhearted|low|bad|gone|ridicule|neither|nor|none|cannot|without)\b|n['’]t\b/i.test(turn);
  return PHRASES[group].flatMap((text, i) => {
    if (!positive && !CALM_PHRASES[group].includes(i + 1)) return [];
    if (asked && THANKS_TOLD.test(text)) return [];
    if (hard && group !== "empathy" && !(group === "smalltalk" && [...FEELING_SMALLTALK, ...NEUTRAL_SMALLTALK].includes(text))) return [];
    if (group === "praise" && !ready.has(i + 1) && (session.workAttempts ?? 0) < 2) return [];
    if (group === "closing" && closingEffort.has(i + 1) && ((session.workAttempts ?? 0) < 2 || session.done.length === 0)) return [];
    return [{ pick: i + 1, text }];
  });
}

export function warmGroups(session: Session, offeredActs?: readonly Act[]): Partial<Record<Act, PhraseGroup[]>> {
  return Object.fromEntries((offeredActs ?? nextActs(session).acts).map((act) => [act, session.replies?.length ? [] : PHRASE_GROUPS.filter((g) => PHRASE_ACTS[g].includes(act) && (CALM_PHRASES[g].length > 0 || phraseOffers(session, g).length > 0))]));
}

function withEcho(text: string, echoed: string | null): string {
  if (echoed === null) return text;
  const capital = `${echoed[0].toUpperCase()}${echoed.slice(1)}`;
  return text.replace(/^\{echo\}/, capital).replace(/([.?!]\s+)\{echo\}/g, `$1${capital}`).replace(/\{echo\}/g, echoed);
}

const UNKIND_ECHO: ReadonlySet<string> = new Set([
  "dumb", "stupid", "idiot", "idiots", "idiotic", "silly", "hate", "hated", "ugly", "fat", "loser", "losers", "lame", "boring", "useless",
  "worst", "suck", "sucks", "sucky", "shut", "dummy", "moron", "crap", "crappy", "trash", "garbage", "annoying", "weird", "freak", "jerk",
  "mean", "bad", "terrible", "awful", "pathetic", "kill", "die", "dead",
]);

function echoOf(s: Session, raw: string): string | null {
  const last = s.turn?.text ?? [...s.turns].reverse().find((t) => t.speaker === "child")?.text ?? "";
  const want = (raw.match(/[\p{L}]+(?:['’][\p{L}]+)*/gu) ?? []).map((w) => w.toLowerCase());
  if (want.length < 1 || want.length > 3 || raw.replace(/[\p{L}'’\s]/gu, "") !== "") return null;
  let echoed: string | null = null;
  for (const stretch of last.split(/[^\p{L}'’\s]+/u)) {
    const words = stretch.match(/[\p{L}]+(?:['’][\p{L}]+)*/gu) ?? [];
    const at = words.findIndex((_, i) => want.every((w, k) => words[i + k]?.toLowerCase() === w));
    if (at !== -1) {
      echoed = words.slice(at, at + want.length).join(" ");
      break;
    }
  }
  if (echoed === null) return null;
  const name = s.variety.name?.toLowerCase();
  if (talkMath(echoed) !== null || workProblem(echoed) !== null || (name && want.includes(name)) || want.some((w) => UNKIND_ECHO.has(w))) return null;
  return echoed;
}

const childWords = (s: Session) => s.turns.filter((t) => t.speaker === "child").map((t) => t.text);
const childValues = (s: Session) => childWords(s).flatMap((t) => valuesIn(t, readOptionsFor(s.package)));

const lastSaid = (s: Session) => [...s.turns].reverse().find((t) => t.speaker === "maya")?.text ?? "";

function heardIn(s: Session): [AnswerValue[], [AnswerValue, AnswerValue][]] {
  if (!s.turn) return [[], []];
  if (s.package && outsideConfirmation(s.package, s.turn.text, s.exampleIntroduced === true || s.exampleShown > 0)) return [[], []];
  const last = s.turns.map((t) => t.speaker).lastIndexOf("maya");
  const since = s.turns.slice(last + 1).flatMap((t) => (t.speaker === "child" ? t.alternatives ?? [] : []));
  const calculation = readNumbers(s.turn.text, { fractions: true, operands: true }).operand.some(Boolean) ||
    !readAnswer(s.turn.text, readOptionsFor(s.package)).sure;
  const readable = (v: AnswerValue) => !calculation || (s.package !== null && scopeValue(s.package, v, s.exampleIntroduced === true || s.exampleShown > 0));
  const permitted = (v: AnswerValue) => readable(v) && (s.package === null || !outsideConfirmation(s.package, s.turn!.text, s.exampleIntroduced === true || s.exampleShown > 0, v));
  const heard = valuesIn(s.turn.text, readOptionsFor(s.package)).filter(permitted);
  const alternatives = since.flatMap((t) => valuesIn(t, readOptionsFor(s.package))).filter(permitted);
  const pairs: [AnswerValue, AnswerValue][] = [
    ...heard.flatMap((v) => (v.type === "number" ? soundsLike(v.value).map((w) => [v, number(w)] as [AnswerValue, AnswerValue]) : [])),
    ...heard.flatMap((v) => alternatives.filter((a) => !equivalent(a, v)).map((a) => [v, a] as [AnswerValue, AnswerValue])),
  ];
  return [[...heard, ...alternatives], pairs.filter(([a, b]) => permitted(a) && readable(b))];
}

function offersFor(s: Session, act: Act, view: View): LineOffer[] {
  const offers = claimShortAck(s, rawOffersFor(s, act, view));
  const available = (s.noBoard ? offers.map(spokenOffer) : offers).filter((o) => o.texts.length > 0).filter((o) => {
    if (o.line !== "step.show" || !s.package) return true;
    const shownStep = workSteps(s.package).find((step) => step.id === o.slots.step);
    if (shownStep && shownStep.kind !== "try-factor" && stepAnswers(shownStep).some((value) => equivalent(value, s.package!.answer.value))) return false;
    return ![...o.texts, ...(o.board ? [o.board] : [])].some((text) =>
      valuesIn(text, readOptionsFor(s.package)).some((value) => equivalent(value, s.package!.answer.value)));
  });
  if (turnWordLimit(s) === 45) return available;
  return available.flatMap((o) => {
    const indices = o.texts.map((_, i) => i).filter((i) => speechWords(o.texts[i]) <= turnWordLimit(s));
    return indices.length ? [{ ...o, texts: indices.map((i) => o.texts[i]), wordingIds: indices.map((i) => o.wordingIds?.[i] ?? `${o.key}#${i}`) }] : [];
  });
}

function claimShortAck(s: Session, offers: LineOffer[]): LineOffer[] {
  const pkg = s.package;
  const st = pkg && sessionClaim(pkg) ? pkg.steps.find((x) => x.kind === "claim-compare") : undefined;
  if (!pkg || !st) return offers;
  const asks = offers.filter((o) => o.line === "step.invite" && o.slots.step === "result");
  if (asks.length === 0) return offers;
  const least = (o: LineOffer) => Math.min(...o.texts.map(speechWords));
  const room = turnWordLimit(s) - Math.min(...asks.map(least));
  return offers.map((o) => (o.line === "check.right_step" && o.slots.step === st.id && least(o) > room ? packageLines(pkg).rightStepShort(st.id)[0] ?? o : o));
}

export const turnWordLimit = (s: Pick<Session, "grade" | "shorter">): number =>
  !s.shorter && (s.grade === undefined || (Number.isInteger(s.grade) && s.grade >= 4 && s.grade <= 7)) ? 45 : 25;

function rawOffersFor(s: Session, act: Act, view: View): LineOffer[] {
  if (s.state === "CONTENT_HOLD") return act === "close" ? heldOffers(!s.opened) : [];
  const pkg = s.package;
  if (!pkg) return [];
  const l = packageLines(pkg);
  if (s.scopeDue && act === "redirect" && !disclosureDue(s)) return [...l.workbook(), ...l.decline(), ...l.redirect()];
  if (s.replies?.length && act === "redirect") {
    return [...fixedOffers(), ...l.question()].filter((o) => o.line === s.replies![0]);
  }
  const main = isTeaching(s.state) ? s.state : s.resume;
  const solved = s.solved ?? (view.rightResult ? "child" : null);
  const framing = frameState(pkg.steps, s.turns.filter((t) => t.speaker === "maya").map((t) => t.planned ?? t.text),
    [...s.turns.filter((t) => t.speaker === "child").map((t) => t.text), ...(s.turn ? [s.turn.text] : [])]);
  const right = l.stepIds.flatMap(l.rightStep);
  switch (act) {
    case "open":
      return [...l.hello(), ...l.question(), ...l.assess()];
    case "clarify":
      return [...l.question(), ...l.assess()];
    case "example_step": {
      const index = main === "ASSESS" ? 0 : s.exampleShown;
      const next = pkg.easierExample.steps[index];
      if (index === 0 && !s.exampleIntroduced && (turnWordLimit(s) === 25 || l.exampleIntro().some((o) => o.key === "example.framed"))) {
        return l.exampleIntro().map((o) => ({ ...o, slots: { step: next.id } }));
      }
      return [...(index === 0 && !s.exampleIntroduced ? l.exampleIntro() : []), ...(next ? l.exampleStep(next.id) : [])];
    }
    case "try_target": {
      const wrong = view.checked.some((c) => c.problem === "target" && c.answer.verdict === "wrong");
      const respond = !wrong ? [] : sessionClaim(pkg) ? l.help("result").filter((o) => o.line === "step.invite") : l.notYet("result");
      return [...respond, ...l.tryTarget(), ...l.question()];
    }
    case "guide": {
      const opts = readOptionsFor(pkg);
      const turnText = s.turn?.text ?? "";
      const asking = asksWhy(turnText) || /\?\s*$/.test(turnText);
      const work = view.checked.some((c) => c.problem === "target") || (!asking && valuesIn(turnText, opts).length > 0);
      if (!work && frameOwed(pkg.text, pkg.operation, s.turns.flatMap((t) => (t.speaker === "maya" ? [t.planned ?? t.text] : [])))) return l.question().filter((o) => o.line === "question.problem");
      const candidates = view.equal ? [view.equal] : valuesIn(s.turn?.text ?? "", opts).filter((v) => isEqualForm(pkg, v));
      const simplify = view.steps.includes("result") ? view.equal ?? s.equalForm ?? null : null;
      const own = [...candidates.flatMap((v) => l.equal(v, simplestWords(pkg))), ...(simplify ? l.simplifyOwn(simplify) : [])];
      const due = doubtCheckDue(s, view.steps[0]);
      const check = due === "guess" ? l.guess() : due === "together" ? l.together() : [];
      const thinking = sessionClaim(pkg) && claimResultUnconfirmable(s) ? [] : l.thinking();
      const fixes = solved ? l.stepIds.flatMap(l.fix) : [];
      return [...check, ...view.steps.flatMap((id) => regroupHelp(l, id, view, framing, turnWordLimit(s) === 25)), ...own, ...right, ...fixes, ...[...l.stepIds, "result"].flatMap(l.notYet), ...l.question(), ...thinking];
    }
    case "accept_answer": {
      const form = view.checked.find((c) => c.problem === "target" && c.answer.step === "result" && c.answer.verdict === "right")?.answer.value ?? s.answerForm ?? undefined;
      const shown = s.turn !== null && otherMethod(s, s.turn.text);
      return [...l.thinking(), ...l.answerRight(form), ...(shown ? [] : l.explain()), ...right];
    }
    case "ask_write": {
      const written = s.wrote === true || s.paper !== "unknown";
      const form = solved === "child" ? s.answerForm ?? undefined : undefined;
      const write = written ? [] : solved ? l.writeAnswer(form) : l.writeYours();
      const shown = (o: LineOffer) => o.slots.step !== undefined && view.done.includes(o.slots.step);
      const allShown = l.stepIds.length > 0 && l.stepIds.every((id) => view.done.includes(id));
      const guessed = main === "CHECK" && s.turn && saysGuess(s.turn.text) ? l.guess() : [];
      const fixes = main === "CHECK" ? l.stepIds.flatMap(l.fix) : [];
      return [...guessed, ...fixes, ...write, ...(solved ? l.answerRight(form) : []), ...(main === "CHECK" ? [...(allShown && !guessed.length ? [] : l.thinking()), ...l.explain().filter((o) => !shown(o))] : [])];
    }
    case "close":
      return solved ? (solved === "maya" || s.assistance.includes("answer_given") ? l.closeGiven()
        : s.assistance.includes("guided") ? l.closeSolved("child", false) : l.closeSolved(solved, CHEER_AT_FIRST_SHIP && (view.done.length > 0 || s.understanding === "evidence_observed")))
        : honestCloseLines(s).length > 0 ? honestCloseLines(s)
        : gate(s, {}) ? ((s.state === "TIME_CLOSE" || (s.turn !== null && s.exampleShown >= pkg.easierExample.steps.length)) ? l.closeStuck() : []) : [...l.closeStuck(), ...(closeExpressionContainsAnswer(pkg.operation, pkg.answer.value) ? [] : l.closeGiven())];
    case "confirm": {
      const word = comparisonConfirm(s) ?? claimConfirm(claimTurn(s));
      if (word) return word.kind === "which" ? l.which() : l.said(word.word);
      const heard = l.heard(...heardIn(s));
      return heard.length > 0 ? heard : l.answerOnly();
    }
    case "offer_other_input":
      return l.otherInput();
    case "redirect":
      return [...l.decline(), ...l.redirect(), ...l.question()];
    case "repair":
      return [...l.repair(), ...l.question(), ...view.steps.flatMap((id) => regroupHelp(l, id, view, framing, turnWordLimit(s) === 25)).filter((o) => (o.level ?? 0) <= Math.max(0, s.ladder.hint))];
    default:
      return [];
  }
}

function regroupHelp(l: ReturnType<typeof packageLines>, id: string, view: View, framing: FrameState = "due", compact = false): LineOffer[] {
  const pending = (view.regroup ?? []).filter((c) => c.at === id);
  const own = l.help(id, framing, compact);
  const said = (view.regroupSaid ?? []).some((c) => c.in === id) || (view.regroupTimes?.[id] ?? 0) >= 1;
  if (pending.length === 0) {
    return own.filter((o) => (o.line === "step.why" ? said || WHY_KEYS.includes(o.key) || o.key === "pattern.why" || o.key === "frame.why" || o.key === "trial.why"
      : o.line !== "step.regroup" || !((view.regroupSaid ?? []).some((c) => c.in === id) || (view.regroupTimes?.[id] ?? 0) >= MAX_REGROUP_SAYS)));
  }
  const regroup = pending.some((c) => c.in === id) ? own.filter((o) => o.line === "step.regroup") : l.regroupOut(id);
  return [...own.filter((o) => (o.level ?? 0) === 0), ...regroup];
}

const meets = (requires: NonNullable<LineOffer["requires"]>, view: View, pkg: OperationPackage | null) =>
  requires.answer === "right"
    ? view.done.includes(requires.step) && !(pkg && partCovered(pkg, view.done, requires.step))
    : requires.answer === "equal"
      ? !!view.equal && (requires.heard === undefined || valueText(view.equal) === requires.heard)
      : view.checked.some((c) => c.problem === "target" && c.answer.step === requires.step && c.answer.verdict === "wrong"
        && (requires.heard === undefined || valueText(c.answer.value) === requires.heard));

const openings = (text: string) =>
  text.split(/(?<=[.?!])\s+/).map((x) => (x.toLowerCase().match(/[\p{L}']+/gu) ?? []).slice(0, 2).join(" ")).filter((x) => x.includes(" "));

const equationsIn = (text: string) => text.match(/[\d./]+(?:\s*[-+−×÷]\s*[\d./]+)+\s*=\s*[\d./]*\d/g) ?? [];

const isMathLine = (o: LineOffer) => o.texts.some((t) => talkMath(t) !== null);

function speak(s: Session, p: Proposal, view: View, reviews: readonly TalkReview[]): Spoken | { code: RefusalCode; reason: string } {
  const offers = offersFor(s, p.act, view);
  if (p.act === "redirect" && s.replies?.length && (p.parts.length !== 1 || !("line" in p.parts[0]) || p.parts[0].line !== s.replies[0])) {
    return { code: "fixed_reply_first", reason: "Use only the next fixed code line." };
  }
  const texts: string[] = [];
  const segments: Segment[] = [];
  const chosen: LineOffer[] = [];
  const lines: string[] = [];
  const turn = s.turns.filter((t) => t.speaker === "maya").length;
  let named = false;
  let replaced = 0;
  let replied = false;
  const talk: TalkCheck[] = [];
  const pickFresh = (wordings: readonly string[], id: (i: number) => string) => {
    const used = new Set(texts.flatMap(openings));
    const eqs = new Set(texts.flatMap(equationsIn));
    const unrepeated = wordings.map((_, i) => i).filter((i) => !equationsIn(wordings[i]).some((e) => eqs.has(e)));
    const fresh = unrepeated.filter((i) => !openings(wordings[i]).some((o) => used.has(o)));
    const pool = fresh.length ? fresh : unrepeated.length ? unrepeated : wordings.map((_, i) => i);
    return pool[chooseWording(s.variety, pool.map(id), s.now!)];
  };
  const phrase = (group: PhraseGroup, echoed: string | null = null, pick?: number, only?: readonly string[]): string => {
    if (!only && hardFeeling(childTurnText(s)) && phraseOffers(s, group).length === 0 && !(s.conversational && s.stopRequested && group === "closing")) return phrase("smalltalk", null, undefined, FEELING_SMALLTALK);
    if (!only && phraseOffers(s, group).length === 0) return phrase("smalltalk", null, undefined, NEUTRAL_SMALLTALK);
    const bank = PHRASES[group];
    const eligible = new Set(phraseOffers(s, group).map((o) => o.pick - 1));
    const slotted = bank.flatMap((b, i) => (eligible.has(i) && b.includes("{echo}") ? [i] : []));
    const unslotted = bank.flatMap((b, i) => (!eligible.has(i) || b.includes("{echo}") || (only && !only.includes(b)) ? [] : [i]));
    const listed = unslotted.length > 0 || !only ? unslotted : bank.flatMap((b, i) => (only.includes(b) && !THANKS_TOLD.test(b) ? [i] : []));
    const pool = echoed !== null && slotted.length > 0 ? slotted : listed.length > 0 ? listed : unslotted;
    const chosen = pick !== undefined && pool.includes(pick - 1) ? pick - 1 : null;
    let index: number;
    if (chosen !== null) {
      index = chosen;
      s.variety.seq += 1;
      s.variety.heard[`phrase:${group}.${chosen + 1}`] = [s.variety.seq, s.now!];
    } else {
      index = pool[pickFresh(pool.map((i) => bank[i]), (i) => `phrase:${group}.${pool[i] + 1}`)];
    }
    const text = withEcho(bank[index], echoed);
    const name = text.includes("{name}") && !named && nameNow(s.variety, turn) ? s.variety.name : null;
    if (name !== null) {
      named = true;
      s.variety.nameAt = turn;
    }
    return withName(text, name);
  };
  const add = (kind: Segment["kind"], text: string) => {
    texts.push(text);
    segments.push({ kind, text });
  };
  const laterWords = (k: number) => p.parts.slice(k + 1).reduce((n, q) => {
    const later = "line" in q ? findOffer(offers, { line: q.line, slots: normalSlots(q.slots ?? {}) }) : null;
    return n + (later && later.texts.length > 0 ? Math.min(...later.texts.map(speechWords)) : 0);
  }, 0);
  const fitClaim = sessionClaim(s.package) !== null;
  for (const [k, part] of p.parts.entries()) {
    if ("warm" in part) {
      if (!PHRASE_ACTS[part.warm].includes(p.act)) {
        const groups = PHRASE_GROUPS.filter((g) => PHRASE_ACTS[g].includes(p.act));
        return { code: "line_not_offered", reason: `Warm talk "${part.warm}" does not fit ${p.act}. It fits: ${groups.join(", ") || "none"}.` };
      }
      if (part.pick !== undefined && !phraseOffers(s, part.warm).some((o) => o.pick === part.pick)) {
        return { code: "line_not_offered", reason: "This praise needs observed work in the call. Pick a currently offered phrase." };
      }
      const warm = s.mathClaim && part.warm !== "back"
        ? phrase("smalltalk", null, undefined, NEUTRAL_SMALLTALK)
        : phrase(part.warm, part.echo === undefined ? null : echoOf(s, part.echo), part.pick);
      add("warm", !s.mathClaim && hardFeeling(childTurnText(s)) && part.warm !== "empathy" && !(s.conversational && s.stopRequested && part.warm === "closing") && ![...FEELING_SMALLTALK, ...NEUTRAL_SMALLTALK].includes(warm) ? phrase("smalltalk", null, undefined, FEELING_SMALLTALK) : warm);
      continue;
    }
    if ("talk" in part) {
      const proposed = part.talk.trim();
      const code = s.mathClaim ? "math claims use checked lines or neutral bank words"
        : s.freeTalk ? freeTalkProblem(part.talk, s.variety.name, childWords(s)) ?? (!CHEER_AT_FIRST_SHIP && cheerfulFreeTalk(part.talk) ? "cheerful exclamation" : null) : "free talk is off";
      const review = code === null ? reviews.find((r) => r.text === proposed)?.result ?? null : null;
      if (code === null && review?.verdict === "pass") {
        add("talk", proposed);
        talk.push({ proposed, code, review: "pass", shown: proposed });
      } else {
        replaced += 1;
        const group = s.mathClaim ? "smalltalk" : FALLBACK_GROUP[p.act] ?? "encourage";
        const childText = s.turn?.text ?? [...s.turns].reverse().find((t) => t.speaker === "child")?.text;
        const neutral = !s.mathClaim && hardFeeling(childText) ? FEELING_SMALLTALK : NEUTRAL_SMALLTALK;
        const reply = !s.mathClaim && group === "smalltalk" && !replied ? replyFor(childText) : null;
        if (reply) replied = true;
        const shown = reply ? phrase(reply.group, null, reply.pick) : phrase(group, null, undefined, group === "smalltalk" ? neutral : undefined);
        add("talk", shown);
        talk.push({
          proposed, code, review: review?.verdict ?? "not_run",
          ...(review?.verdict === "fail" ? { rules: [...review.rules], reason: review.reason } : review?.verdict === "error" ? { reason: review.reason } : {}),
          shown,
        });
      }
      continue;
    }
    const o = findOffer(offers, { line: part.line, slots: normalSlots(part.slots ?? {}) });
    if (!o) {
      const ids = [...new Set(offers.map((x) => x.line))];
      return { code: "line_not_offered", reason: `"${part.line}" with these slots is not offered for ${p.act} now. Offered: ${ids.join(", ") || "no lines"}.` };
    }
    if (o.requires && !meets(o.requires, view, s.package)) {
      return { code: "line_not_offered", reason: `"${o.line}" needs an answer code checked ${o.requires.answer} for "${o.requires.step}".` };
    }
    if (p.act === "guide" && o.level !== undefined && o.level > (p.level ?? 0)) {
      return { code: "hint_too_high", reason: `"${o.line}" is H${o.level} help, above this guide's level H${p.level ?? 0}.` };
    }
    const usable = firstShipWordings(o.texts);
    if (usable.length === 0) return { code: "line_not_offered", reason: `"${o.line}" has no calm wording while cheer is off.` };
    const room = fitClaim ? turnWordLimit(s) - speechWords(texts.join(" ")) - laterWords(k) : Infinity;
    const fit = fitClaim ? usable.filter((i) => speechWords(o.texts[i]) <= room) : usable;
    const pool = fit.length > 0 && fit.length < usable.length ? fit : usable;
    const text = o.texts[pool[pickFresh(pool.map((i) => o.texts[i]), (j) => o.wordingIds?.[pool[j]] ?? `${o.key}#${pool[j]}`)]];
    add(isMathLine(o) || o.line === "redirect.decline" ? "math" : "plain", text);
    lines.push(text);
    chosen.push(o);
  }
  if (s.mathClaim && !chosen.length && !p.parts.some(part => "warm" in part && part.warm === "back") && PHRASE_ACTS.back.includes(p.act)) {
    add("warm", phrase("back"));
  }
  const level = Math.min(p.level ?? 0, 3);
  if (p.act === "guide" && level >= 1 && !chosen.some((o) => o.level === level)) {
    return { code: "invalid_proposal", reason: `A guide at H${p.level} says a step line of level H${level}.` };
  }
  return { text: texts.join(" "), lines, boards: chosen.flatMap((o) => (o.board ? [o.board] : [])), replaced, talk, segments, chosen };
}

interface BoardOffer {
  id: string;
  shows: string;
  commands: (place: Place) => Command[];
}

function boardPlaces(s: Session, batch: readonly string[], exampleStep: boolean): Record<string, Place> {
  const last = batch.at(-1) ?? Object.keys(s.boardRoles).at(-1);
  const result = exampleStep && s.package?.easierExample.steps[s.exampleShown]?.kind === "result";
  const main: Place = result && Object.hasOwn(s.boardRoles, "example") ? { below: "example" }
    : exampleStep && last === "example" ? { rightOf: last } : last ? { below: last } : { region: "main" };
  const out: Record<string, Place> = { main };
  for (const id of ["question", "example"]) if (Object.hasOwn(s.boardRoles, id) || batch.includes(id)) out[`below:${id}`] = { below: id };
  return out;
}

function columnsOf(s: Session, problem: Problem): Command | null {
  const pkg = s.package!;
  const { operation, steps } = problemOf(pkg, problem);
  const layout = BOARD_OPERATION[operation.kind];
  if (!layout || steps.some((st) => st.kind === "try-factor")) return null;
  const [a, b] = operandsOf(operation);
  return { op: "columns", id: problem === "target" ? "question" : "example", operation: layout, operands: [{ id: "top", value: String(a) }, { id: "bottom", value: String(b) }], place: { region: "main" } } as unknown as Command;
}

function boardOffersFor(s: Session, act: Act, view: View, spoken: Pick<Spoken, "chosen"> | null): BoardOffer[] {
  const pkg = s.package;
  if (!pkg || !BOARD_ACTS.includes(act)) return [];
  const out: BoardOffer[] = [];
  const at = (c: Command | null, place: Place) => (c ? [{ ...c, place } as Command] : []);
  const role = act === "example_step" ? "example" : "target";
  const problem = role === "example" ? pkg.easierExample : pkg;
  const answered = role === "example" ? s.exampleShown >= problem.steps.length - 1 : s.solved !== null || view.rightResult;
  const pattern = patternOf(problem);
  const tableId = `${role}-pattern-${answered ? "done" : "start"}`;
  if (pattern && !Object.hasOwn(s.boardRoles, `${tableId}-terms`)) out.push({
    id: `${role === "target" ? "question" : "example"}.pattern`, shows: "the pattern terms and equal steps",
    commands: place => patternRows(problem, answered).map((text, i) => ({ op: "write", id: `${tableId}-${i === 0 ? "terms" : "step"}`, text,
      place: i === 0 ? place : { below: `${tableId}-terms` } })),
  });
  const strips = (id: string, of: readonly { numerator: number; denominator: number }[], shows: string) => {
    const ids = [`${id}-a`, `${id}-b`];
    if (of.length !== 2 || ids.some((x) => Object.hasOwn(s.boardRoles, x)) || !of.every((f) => f.denominator >= 1 && f.denominator <= FRACTION_STRIP_LIMITS.parts && f.numerator >= 0 && f.numerator <= f.denominator)) return;
    out.push({
      id: id.replace("-", "."), shows,
      commands: (place) => of.map((f, i) => ({ op: "model", id: ids[i], model: { kind: "fraction_strip", parts: f.denominator, shaded: f.numerator }, place: i === 0 ? place : { below: ids[0] } } as unknown as Command)),
    });
  };
  const fractionsOf = (op: Operation) => (op.kind === "fraction-add" || op.kind === "fraction-subtract") && op.operands.every((o) => o.type === "fraction")
    ? op.operands.map((o) => o as { numerator: number; denominator: number }) : [];
  if (act === "example_step") {
    const ex = columnsOf(s, "example");
    if (ex && !Object.hasOwn(s.boardRoles, "example")) out.push({ id: "example.columns", shows: `the easier example in columns: ${operationText(pkg.easierExample.operation)}`, commands: (place) => at(ex, place) });
    strips("example-strips", fractionsOf(pkg.easierExample.operation), `the easier example's fractions as strips: ${operationText(pkg.easierExample.operation)}`);
  }
  if (isPlaceValue(pkg)) out.push(...placeBoardOffers({ pkg, act, roles: s.boardRoles, batch: s.batches, chosen: spoken?.chosen ?? [], exampleShown: s.exampleShown }));
  else if (act !== "example_step") {
    strips("question-strips", fractionsOf(pkg.operation), `the question's fractions as strips: ${operationText(pkg.operation)}`);
    const common = workSteps(pkg).find((st) => st.kind === "common-denominator");
    const shownNow = (spoken?.chosen ?? []).some((o) => o.line === "step.show" && o.slots.step === common?.id);
    if (common?.kind === "common-denominator" && (view.done.includes(common.id) || shownNow)) {
      strips("question-common", common.to, `the fractions with the common denominator as strips: ${common.to.map((f) => `${f.numerator}/${f.denominator}`).join(" and ")}`);
    }
    const q = columnsOf(s, "target");
    if (q && !Object.hasOwn(s.boardRoles, "question")) out.push({ id: "question.columns", shows: `the question in columns: ${operationText(pkg.operation)}`, commands: (place) => at(q, place) });
    for (const b of partBoards(pkg)) {
      if (s.done.includes(b.partId) || Object.hasOwn(s.boardRoles, b.id) || !b.after.every((id) => view.done.includes(id))) continue;
      out.push({ id: `part.columns.${b.partId}`, shows: `${b.expr} in columns`,
        commands: (place) => [{ op: "columns", id: b.id, operation: b.operation, operands: [{ id: "top", value: String(b.operands[0]) }, { id: "bottom", value: String(b.operands[1]) }], place } as unknown as Command] });
    }
    const shown = new Set((spoken?.chosen ?? []).filter((o) => o.line === "step.show").map((o) => o.slots.step));
    if (q && (pkg.operation.kind === "add" || pkg.operation.kind === "subtract")) {
      for (const st of workSteps(pkg)) {
        if ((st.kind !== "add-column" && st.kind !== "subtract-column") || st.write === null) continue;
        if (!(PLACE_NAMES as readonly string[]).includes(st.place) || !(view.done.includes(st.id) || shown.has(st.id))) continue;
        const write = st.write;
        out.push({ id: `question.write.${st.id}`, shows: `write ${write} in the ${st.place} of the question's answer row`,
          commands: () => [{ op: "put", target: { objectId: "question", part: "cell", rowId: "answer", column: st.place }, value: String(write) } as unknown as Command] });
      }
    }
  }
  (spoken?.chosen ?? []).forEach((o, i) => {
    if (!o.board) return;
    const text = o.board;
    out.push({ id: `line.${o.line}`, shows: `the note "${text}"`, commands: (place) => [{ op: "write", id: `note-${s.batches + 1}-${i}-${o.line.replace(/\./g, "-")}`, text, place } as unknown as Command] });
  });
  return out;
}

function drawBoard(s: Session, p: Proposal, view: View, spoken: Spoken): Command[] | string {
  const offers = boardOffersFor(s, p.act, view, spoken);
  const out: Command[] = [];
  const ids: string[] = [];
  for (const d of p.draw ?? []) {
    const o = offers.find((x) => x.id === d.offer);
    if (!o) return `"${d.offer}" is not a board offer for ${p.act} now. Offered: ${offers.map((x) => x.id).join(", ") || "none"}.`;
    if (ids.includes(o.id)) return `"${o.id}" is drawn twice.`;
    const places = boardPlaces(s, out.flatMap((command) => "id" in command && ["columns", "write", "model", "place_chart"].includes(command.op) ? [command.id] : []), p.act === "example_step");
    const place = places[d.place ?? "main"];
    if (!place) return `"${d.place}" is not a board place now. Places: ${Object.keys(places).join(", ")}.`;
    ids.push(o.id);
    out.push(...o.commands(place));
  }
  return out;
}

export function drawOffers(session: Session, offeredActs?: readonly Act[]): Partial<Record<Act, { id: string; shows: string }[]>> {
  if (session.noBoard) return {};
  const pkg = session.package;
  const acts = offeredActs ?? nextActs(session).acts;
  if (!pkg) return Object.fromEntries(acts.map((a) => [a, []]));
  const done = [...session.done];
  const after = regroupAfter(session, [], done);
  const regroup = pendingRegroup(after);
  const view: View = { steps: openSteps(pkg, behind(session), regroup).filter((id) => !(session.passed ?? []).includes(id)), done, checked: [], rightResult: false, regroup, regroupSaid: after.said, regroupTimes: after.times };
  return Object.fromEntries(acts.map((act) => [act, [
    ...boardOffersFor(session, act, view, null).map(({ id, shows }) => ({ id, shows })),
    ...(BOARD_ACTS.includes(act) ? offersFor(session, act, view).filter((o) => o.board).map((o) => ({ id: `line.${o.line}`, shows: `the note "${o.board}" (with that line)` })) : []),
  ]]));
}

const BOARD_WORDS: ReadonlySet<string> = new Set(["text", "label"]);
const BOARD_NUMBERS: ReadonlySet<string> = new Set(["value", "dividend", "divisor", "numerator", "denominator", "whole", "min", "max", "tick", "fromValue", "toValue", "number"]);

function boardVisible(v: unknown, key = ""): [string, string][] {
  if (typeof v === "string" || typeof v === "number") return BOARD_WORDS.has(key) || BOARD_NUMBERS.has(key) ? [[key, String(v)]] : [];
  if (Array.isArray(v)) return v.flatMap((x) => boardVisible(x, key));
  return isObject(v) ? Object.entries(v).flatMap(([k, x]) => boardVisible(x, k)) : [];
}

function boardProblem(s: Session, board: unknown[], role: Problem, spoken: Spoken, done: string[]): { code: RefusalCode; reason: string } | null {
  const pkg = s.package!;
  const { operation, steps } = problemOf(pkg, role);
  const finished = role === "target" ? steps.filter((st) => done.includes(st.id)) : steps.slice(0, s.exampleShown + 1);
  const allowed = [
    ...[...spoken.lines, ...spoken.boards].flatMap((t) => valuesIn(t)),
    ...[...operandsOf(operation), ...(role === "target" ? partBoards(pkg).flatMap((b) => b.operands) : [])].flatMap((n) => [number(n), ...[...String(n)].filter((c) => /\d/.test(c)).map((c) => number(Number(c)))]),
    ...finished.flatMap((st) => [...stepAnswers(st), ...("carryOut" in st ? [number(st.carryOut)] : [])]),
  ];
  const fromCode = new Set([...spoken.boards, ...spoken.lines, ...patternRows(role === "target" ? pkg : pkg.easierExample, role === "example" ? s.exampleShown >= pkg.easierExample.steps.length - 1 : s.solved !== null || spoken.chosen.some(o => o.line === "answer.right"))].map((t) => t.trim()));
  for (const [key, raw] of boardVisible(board)) {
    const t = raw.trim();
    if (t === "") continue;
    if (BOARD_WORDS.has(key)) {
      if (fromCode.has(t)) continue;
      if (!s.modelBoard) return { code: "board_not_code", reason: `The board shows only a line's words said this turn, not "${t}".` };
      if (talkMath(t) !== null) return { code: "math_in_talk", reason: `The board writes math only as a line's expression or equation said this turn, not "${t}".` };
      if (freeTalkProblem(/[.?!]$/.test(t) ? t : `${t}.`, s.variety.name, childWords(s)) !== null) {
        return { code: "math_in_talk", reason: `A board note does not instruct the work or point back to earlier words: "${t}".` };
      }
      continue;
    }
    if (pkg.answer.value.type === "choice" && isPlaceValue(pkg) && t === pkg.answer.value.value && spoken.chosen.some((o) => o.line === "answer.right")) continue;
    const values = valuesIn(t);
    if (values.length === 0 || /\p{L}/u.test(t.replace(/\bR\b/g, ""))) return { code: "wrong_math", reason: `Code cannot read "${t}" as a number to show on the board.` };
    const off = values.find((x) => !allowed.some((a) => equivalent(a, x)));
    if (off) return { code: "wrong_math", reason: `Maya shows ${valueText(off)} on the board only after a line says it this turn.` };
  }
  return null;
}

const openSteps = (pkg: OperationPackage, done: readonly string[], regroup: readonly RegroupNeed[]) => [
  ...workSteps(pkg).map((st) => st.id).filter((id) => !done.includes(id) || regroup.some((c) => c.at === id)), "result",
];

export function lineOffers(session: Session, offeredActs?: readonly Act[]): Partial<Record<Act, LineOffer[]>> {
  const acts = offeredActs ?? nextActs(session).acts;
  const pkg = session.package;
  if (!pkg) return Object.fromEntries(acts.map((a) => [a, []]));
  const done = [...session.done];
  const after = regroupAfter(session, [], done);
  const regroup = pendingRegroup(after);
  const view: View = { steps: openSteps(pkg, behind(session), regroup).filter((id) => !(session.passed ?? []).includes(id)), done, checked: [], rightResult: false, regroup, regroupSaid: after.said, regroupTimes: after.times };
  return Object.fromEntries(acts.map((act) => [act, offersFor(session, act, act === "accept_answer" ? { ...view, rightResult: true } : view)
    .filter((o) => act !== "guide" || o.slots.step === undefined || !(session.passed ?? []).includes(o.slots.step))]));
}

const saidAs = (heard: AnswerValue | undefined, value: AnswerValue) =>
  heard !== undefined && (heard.type === "number" && value.type === "number" ? equivalent(heard, value) : sameValue(heard, value));

function isoTime(ms: number): string {
  const day = 86_400_000;
  const days = Math.floor(ms / day);
  const rest = ms - days * day;
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  const y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  const [h, mi, sec, milli] = [Math.floor(rest / 3_600_000), Math.floor((rest % 3_600_000) / 60_000), Math.floor((rest % 60_000) / 1000), rest % 1000];
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(sec)}.${pad(milli, 3)}Z`;
}
