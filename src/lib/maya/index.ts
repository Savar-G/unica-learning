// Maya's teaching controller (#321, spec #297): the one tested seam. Import from "@/lib/maya" only.
// Pure TypeScript: no React, DOM, network, clock or randomness. The text adapter, voice and storage live elsewhere.
// Since #372 (D-195) every sentence of math Maya says or writes is a code-written line (lines.ts); the model picks
// lines from lineOffers and may add warm talk, which talkMath checks.
export {
  createSession,
  fallbacks,
  tutorTeachingNow,
  tutorStream,
  tutorStreamReading,
  streamedDrawing,
  gateDisagrees,
  mathReviewInput,
  helpBrief,
  fillerTurn,
  PATIENT_LINES,
  numbersBrief,
  streamPlan,
  plainMathTurn,
  expectedTurns,
  fitsExpected,
  streamSentence,
  codePlan,
  confirmAsk,
  codeStance,
  fillName,
  hideName,
  withoutName,
  nameRecent,
  clearStop,
  codeVerdicts,
  turnFacts,
  type TurnFact,
  heardWordings,
  heldReason,
  mayaPackageCheck,
  learningEvent,
  transferLearningEvent,
  drawOffers,
  lineOffers,
  warmGroups,
  phraseOffers,
  nextActs,
  step,
  ASSISTANCE,
  BOARD_FATES,
  INTERRUPTS,
  MAIN_STATES,
  PAUSES,
  SAFETY_GUIDANCE,
  TEACHABLE_KINDS,
  TIME_LIMITS,
  CLOSING_LEAD_MS,
  limitsOf,
  turnWordLimit,
  type Assistance,
  type BoardFate,
  type Effect,
  type Expect,
  type Interrupt,
  type MainState,
  type Outcome,
  type PaperStatus,
  type Problem,
  type Reason,
  type Refusal,
  type RefusalCode,
  type Session,
  type SessionEvent,
  type SessionState,
  type StepResult,
  type TalkCheck,
  type TalkReview,
  type TranscriptTurn,
  type Understanding,
} from "./session";
export {
  ACTS,
  PART_LIMITS,
  PROPOSAL_SCHEMA,
  PROPOSAL_VERSION,
  withoutNulls,
  withoutDefaults,
  isModelOutput,
  readModelOutput,
  MODEL_OUTPUT_SCHEMA,
  MODEL_OUTPUT_VERSION,
  type ModelOutput,
  type Act,
  type ChildAnswer,
  type HintLevel,
  type Part,
  type Proposal,
  type Reading,
  type Severity,
  type Talk,
  type Warm,
} from "./proposal";
export { allLineTexts, heldSentences, openingLine, LINE_IDS, LINES_VERSION, TEMPLATES, type LineChoice, type LineId, type LineOffer, type Slots, type TemplateKey } from "./lines";
export { spokenQuestion } from "./spoken-question";
export { talkMath } from "./claims";
export { deriveDrawings, legacyDraw, problemFacts, READ_REASONS, sentenceCueWord, type BoardRead, type DrawRequest, type ReadReason, type TiedDrawing } from "./board-ties";
export { speechKey, speechWords } from "./speech";
export { cheerful, FEELING_SMALLTALK, FREE_TALK_LIMITS, hardFeeling, NEUTRAL_SMALLTALK, replyFor, type ReplyPick, PHRASE_ACTS, PHRASE_GROUPS, PHRASES, feelingClaim, freeTalkProblem, plainLanguageProblem, PLAIN_LANGUAGE_BANNED, workProblem, type PhraseGroup } from "./phrases";
export {
  NEVER_SAY,
  NEVER_SAY_IDS,
  NOT_OK_TALK,
  OK_TALK,
  readTalkReview,
  TALK_REVIEW_PROMPT_VERSION,
  TALK_REVIEW_SCHEMA,
  TALK_REVIEW_SYSTEM,
  CONVERSATION_REVIEW_SYSTEM,
  TUTOR_REVIEW_SYSTEM,
  type NeverSay,
  type NeverSayId,
  type TalkReviewInput,
  type TalkReviewResult,
} from "./talk-review";
export { MATH_REVIEW_PROMPT_VERSION, MATH_REVIEW_SCHEMA, MATH_REVIEW_SYSTEM, mathReviewsOf, readMathReview, type MathReview, type MathReviewInput, type MathReviewResult } from "./math-review";
export { NAME_GAP, type WordingHistory, type WordingId } from "./variety";
export { MAX_WORDINGS, memoryWordingHistoryStore, mergeHistory, type WordingHistoryStore } from "./wording-history";
export { readAnswer, readNumbers, saysWritten, unreadableAnswer, valuesIn, writtenFractions, type AnswerRead, type NumbersRead, type ReadOptions } from "./numbers";
export { asksSimplest, isEqualForm, readOptionsFor, rightForQuestion, teachSteps, TAUGHT_STEP_KINDS } from "./fractions";

export { scopeReason, scopeSkills, SCOPE_LABELS, SCOPE_REASONS, type MathRequest, type ScopeReading, type OutsideReason, type ScopeReason, type ScopeRefusal } from "./scope";
export { exactSafe, mathOnly, EXACT_SAFE, MATH_VOCAB } from "./math-vocab";
export { checkSay, checkSentence, numberValue, sentencesOf, sayNumbers, trimSay, valuesOf, SAY_REASONS, SAY_WORDS, type SayReason, type SayRules, type SayVerdict } from "./say-check";
export { bindingReview, checkTutorSay, codeAlone, exactTexts, judgment, plainTeaching, unreadMath, tutorStreamSentence, tutorStreamContext, childSaysFalse, type TutorStreamContext, childFacts, isTutorQuestion, numberMeaning, stepFacts, tutorDrawings, tutorFallbackText, tutorSteps, tutorKind, expressionKey, TUTOR_REVIEW_IGNORED, TUTOR_WORD_LIMIT, type TutorVerdict } from "./tutor";
export { isTutorBrief, tutorBrief, tutorBriefParts, TUTOR_OUTPUT_SCHEMA, TUTOR_PROMPT, TUTOR_PROMPT_VERSION, type TutorBrief } from "./tutor-prompt";
export { noteFromEquation, type TutorCommand, type TutorDrawing, type TutorKind, type TutorStepFact } from "./tutor-kind";
export { TUTOR_KINDS, tutorKindOf } from "./tutor-kinds";
export { asksIdentity, mayAskIdentity } from "./identity";
