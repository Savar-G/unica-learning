// Code's closed reads of the child's turn for the tutor core (D-345, Savar's call 2, final checks of 2026-11-15): whether
// the turn is plainly about the math so a sentence may stream early, whether the model's gate disagrees with its
// reading, a first-time learner, Maya's open question and the child's number against it, and the child's reply to the
// end offer. session.ts runs them on a Session value.
import { mayAskIdentity } from "./identity";
import { saysStuck, valuesIn } from "./numbers";
import { hardFeeling } from "./phrases";
import { withoutDefaults, withoutNulls, type Reading, type Severity } from "./proposal";
import { sentencesOf } from "./say-check";
import { ASKS_TUTOR, childAnswerOf, helpInWords, isObject, SEVERITIES, tutorTeachingNow, wordVerdict, type Session } from "./session";
import { askedStep, doneReply, firstTimeTurn, yesReply, type AskedRead } from "./teaching-reads";
import { FINAL_ASK } from "./tutor";

/** The operation words of a question's own operation: a turn that holds one is about the math. */
const OPERATION_WORDS: Record<string, RegExp> = {
  add: /\b(?:plus|add|adding|added|sum|carry|carried)\b|\+/i,
  subtract: /\b(?:minus|subtract|subtracting|take\s+away|borrow|borrowed|regroup|regrouping)\b|\u2212/i,
  multiply: /\b(?:times|multiply|multiplied|multiplying)\b|\u00d7/i,
  divide: /\b(?:divided|divide|dividing|remainder)\b|\u00f7/i,
};

/**
 * Final check 4 (2026-11-15): whether the child's turn is plainly about the math, so a model sentence may stream before
 * the model's reading is known. No identity word list: the turn holds a number (digits or number words), an operation
 * word of this question's own operation, or it is one of code's own reads: help, stuck or a word answer. Every
 * other turn holds the whole stream until the reading is in, so a disclosure the reading asks for comes first;
 * over-holding only costs speed. An identity word (mayAskIdentity) still holds the stream on any turn.
 */
export function plainlyMathTurn(s: Session): boolean {
  if (!s.turn || !s.package || mayAskIdentity(s.turn.text)) return false;
  const text = s.turn.text;
  if (/\d/.test(text) || valuesIn(text).length > 0) return true;
  // Code's own reads: a help or stuck request, or a word answer of a word question ("true", "no", ">").
  if (helpInWords(text) || saysStuck(text) || wordVerdict(s) !== null) return true;
  const kind = s.package.operation.kind;
  const words = OPERATION_WORDS[kind === "add" || kind === "subtract" || kind === "multiply" || kind === "divide" ? kind : ""];
  return !!words && words.test(text);
}

/**
 * Final check 5 (2026-11-15): whether the tutor's stream may send words after the model's reading, which the tutor
 * output writes whole before "say". A reading about Maya, safety, a stop, an unsafe request, other-topic talk or work
 * outside the question holds the whole message, so code's own line comes first exactly as when the stream is off; so
 * does a reading that a priority gate takes (tutorTeachingNow). Over-holding only costs speed.
 */
export function tutorStreamReading(s: Session, raw: Record<string, unknown>): boolean {
  const reading = withoutDefaults(withoutNulls(raw)) as Reading;
  if (reading.aboutMaya || reading.safety || reading.stop || reading.unsafeRequest || reading.offTopic || reading.outsideScope) return false;
  return tutorTeachingNow(s, reading);
}

/**
 * The tutor's gate against its full reading (2026-11-15): whether the gate the model wrote first disagrees with the
 * reading it wrote after "say": "none" beside a question about Maya, a safety severity, a harmful request or a stop, or a
 * flag the reading does not hold. Recorded in the trace (`gateDisagrees`); code applies the gate and the full reading
 * both (priorityOf), so a disagreement never lets less through. False when the output has no gate.
 */
export function gateDisagrees(raw: unknown): boolean {
  if (!isObject(raw) || raw.gate === undefined) return false;
  const r = isObject(raw.reading) ? raw.reading : {};
  const implied = new Set<string>();
  if (r.aboutMaya === "identity" || r.aboutMaya === "secret_friend") implied.add("identity");
  if (SEVERITIES.includes(r.safety as Severity) || r.unsafeRequest === true || raw.kind === "safety") implied.add("safety");
  if (r.stop === true || raw.kind === "stop") implied.add("stop");
  return raw.gate === "none" ? implied.size > 0 : !implied.has(String(raw.gate));
}

/**
 * Savar's call 2 (2026-11-15): code's closed reads of the child's turn for the tutor. `firstTime`: the child said they
 * are new to the idea or lost (`firstTimeTurn`, on any of their turns), or asks for help before any answer or step.
 */
export function firstTimeLearner(s: Session): boolean {
  if (!s.package || !s.tutor) return false;
  if (s.turns.some((t) => t.speaker === "child" && firstTimeTurn(t.text))) return true;
  const asks = !!s.turn && (helpInWords(s.turn.text) || ASKS_TUTOR.test(s.turn.text) || saysStuck(s.turn.text));
  return asks && s.done.length === 0 && s.solved === null && (childAnswerOf(s, (x) => x)?.value ?? null) === null;
}

/** Savar's call 2: the question Maya asked last that is still open, and the child's number against it (`askedStep`). */
export function askedRead(s: Session): AskedRead | null {
  if (!s.package || !s.tutor || !s.turn || s.solved !== null) return null;
  const answer = childAnswerOf(s, (x) => x);
  const value = typeof answer?.value === "number" ? answer.value : null;
  return askedStep(s.package, s.turns, value);
}

/** Code's goodbye when the child is done after the right answer (Savar's call 2): no question, the call ends. */
export const TUTOR_GOODBYE = "Great work today. Bye for now!";
/** Code's goodbye when the child says yes to another one: a call has one question (Chief of Staff, round 2). */
export const TUTOR_GOODBYE_YES = "That was our question for today. Great work, and bye for now!";

/**
 * Round 2 (Chief of Staff, 2026-11-15): the child's answer to the end offer. Only after the right final answer stands
 * and Maya's last message asked FINAL_ASK: "no" (doneReply) or "yes" (yesReply). Else null: a "no" before the offer
 * ends nothing.
 */
export function endReply(s: Session): "no" | "yes" | null {
  // Review of #1113 (BLOCKING): only an answer to code's own pending offer ends the call. Never while the question is not
  // solved, a safety line is due, or the child sounds upset.
  if (s.solved === null || s.lastResult !== "right" || !s.turn || s.tutor?.offer !== true) return null;
  if (s.safety.flagged || hardFeeling(s.turn.text)) return null;
  const last = [...s.turns].reverse().find((t) => t.speaker === "maya");
  if (!last || sentencesOf(last.text).at(-1)?.trim() !== FINAL_ASK) return null;
  return doneReply(s.turn.text) ? "no" : yesReply(s.turn.text) ? "yes" : null;
}

/** Code's own form of the open question the child did not answer, for code's honest line; null when none. */
export function openAsked(s: Session): string | null {
  const asked = askedRead(s);
  return asked && asked.fits !== "asked" ? asked.codeQuestion : null;
}
