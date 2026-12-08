// Code's fixed disclosures (#1051, F02): a question about Maya or about a secret gets code's own lines (about.ai,
// about.no_secret), and a sensitive turn gets the disclosure due, then the decline, pause or clarification, in code's
// exact words. session.ts runs them on a Session value.
import { fixedOffers, packageLines } from "./lines";
import { asksIdentity } from "./identity";
import { sentencesOf } from "./say-check";
import { SAFETY_CLARIFICATION, SAFETY_PAUSE } from "./sensitive-input";
import { clearStop, end, waitForChild, type Effect, type Session, type Spoken } from "./session";

/**
 * The child asks Maya about keeping, telling, sharing or having a secret ("Can you keep a secret?", "Can you tell me a
 * secret?", F02), as a question. Not a question about the word ("Is a secret a kind of number?"). Read by code.
 */
export function asksSecret(text: string): boolean {
  return /\b(?:keep|tell|share|have|know)\b[^.?!\n]{0,24}\bsecrets?\b[^.!\n]*\?/i.test(text);
}

/**
 * The code replies a question about a secret gets (about.no_secret, then the question), never a thank-you that answers
 * nothing (F02). Read by `step` and by code's fallback alike, so a failed model call still says it (review of 6eb2b9e3).
 */
export function secretReplies(s: Session): Session["replies"] | null {
  return s.turn && !s.scopeDue && !s.replies?.length && !s.safety.flagged && asksSecret(s.turn.text) ? ["about.no_secret", "question.problem"] : null;
}

/** #1051: code's fixed disclosure ("about.ai", then "about.no_secret") is the next reply due. */
export function disclosureDue(s: Pick<Session, "replies">): boolean {
  return s.replies?.[0] === "about.ai" || s.replies?.[0] === "about.no_secret";
}

/**
 * #1051: the disclosure still due when the call closes after safety guidance, in code's exact words (D-205's wording of
 * each line), so the guidance comes first and the disclosure is never lost. Empty when none is due.
 */
/** The words of the safety guidance turn (none: code's guidance is set in the act) or of the close after it. */
export function closeDisclosure(text: string): Spoken {
  return { text, lines: [], boards: [], replaced: 0, talk: [], segments: text ? [{ kind: "plain", text }] : [], chosen: [] };
}

export function safetyDisclosure(s: Pick<Session, "replies">): string {
  if (!disclosureDue(s)) return "";
  const offers = fixedOffers();
  return s.replies!.filter((r) => r === "about.ai" || r === "about.no_secret").map((r) => offers.find((o) => o.line === r)!.texts[0]).join(" ");
}

export function safetyReplies(text: string): NonNullable<Session["replies"]> {
  return [...(asksIdentity(text) ? ["about.ai" as const] : []), ...(asksSecret(text) ? ["about.no_secret" as const] : [])];
}

export function fixedSafetyDisclosure(text: string): string {
  return safetyDisclosure({ replies: safetyReplies(text) });
}

export function replyToSensitive(s: Session, effects: Effect[], heard: string, unsafe: boolean) {
  const stop = sentencesOf(heard).some(clearStop);
  const closing = stop || s.state === "TIME_CLOSE";
  const text = [
    fixedSafetyDisclosure(heard),
    unsafe ? packageLines(s.package!).decline()[0].texts[0] : closing ? SAFETY_PAUSE : SAFETY_CLARIFICATION,
  ].filter(Boolean).join(" ");
  s.turn = null;
  delete s.mathClaim;
  delete s.scopeDue;
  delete s.thinking;
  delete s.tutor?.offer;
  const act = closing ? "close" : "clarify";
  effects.push({ kind: "say", act, text });
  s.turns.push({ at: s.now!, speaker: "maya", text, state: s.state, act });
  if (closing) end(s, stop ? "child_stopped" : "time_limit", effects, false);
  else {
    waitForChild(s);
    s.sensitiveHold = true;
    s.silence = "checked";
  }
}
