// What a child's turn says in the checked division lesson (#1155): requests for help or a demonstration, a known exchange,
// a misconception, a checked reason, and talk about this division's own work. checked-division.ts re-exports them.
import { divisionFacts, type DivisionMisconception } from "./checked-division";

export const DIVISION_DEMO_REQUEST = /^(?:(?:can|could|would) you (?:show|tell) me |(?:please )?show me )?(?:how (?:do (?:i|we) |to )?|why (?:do (?:i|we) |to )?)?(?:divide|share(?: the tens)?|split(?: the tens)?|regroup(?:ing)?|(?:trade|exchange) (?:a|one|1) ten)(?: again)?[.?!]*$/i;
export const DIVISION_CHILD_REQUEST = /^(?:how do (?:i|we) (?:divide|share(?: the tens)?|(?:trade|exchange) (?:a|one|1) ten)|(?:can i|i want to) (?:try (?:dividing|sharing)|share(?: the tens)?|(?:trade|exchange) (?:a|one|1) ten))(?: again)?[.?!]*$/i;
export const DIVISION_START = /^(?:i (?:still )?(?:don'?t|do not) (?:know(?: how to (?:start|divide|share|regroup))?|get it|understand(?: (?:division|dividing|sharing))?)|i(?:'m| am) (?:still )?(?:stuck|confused|new to (?:division|dividing|sharing))|i(?:'ve| have) never (?:divided|done this before)|(?:can you )?(?:teach me|explain) how to (?:divide|share))[.?!]*$/i;
export const DIVISION_HELP = /^(?:i need help|can you help me|i (?:don't|do not) know how to start)[.?!]*$/i;
export const DIVISION_KNOWS_EXCHANGE = /^(?:(?:i (?:can|would|will) |i'll |we can )?(?:trade|exchange|swap|break|regroup|turn) (?:it |(?:the |that )?(?:remaining |leftover )?ten|(?:a|one|1)(?: remaining| leftover)? ten(?: (?:rod|block))?) (?:for|into|to) (?:10|ten) ones|(?:10|ten) ones)$/;
export const DIVISION_REPEAT = /^(?:what did you say|(?:can|could) you repeat (?:that|it)|(?:say|explain) that again)[.?!]*$/i;

/**
 * Detects division-specific misconceptions in the child's turn:
 * - `ten_as_one`: treating the 1 remaining ten as 1 one (e.g. 1 + 6 = 7 on 96 ÷ 4)
 * - `drop_remainder`: ignoring the remaining ten and dividing only the printed ones (e.g. 6 ÷ 4 on 96 ÷ 4)
 * - `wrong_op`: subtracting or multiplying the dividend and divisor instead of dividing
 */
export function divisionMisconception(
  body: string | null,
  rawText: string,
  dividend: number,
  divisor: number,
  plainNumber: (s: string) => number | null,
  saysGuess: (s: string) => boolean,
): DivisionMisconception | null {
  if (!body || saysGuess(rawText)) return null;
  const facts = divisionFacts(dividend, divisor, false);
  if (!facts) return null;
  const prefix = /^(?:(?:my (?:final )?answer is |i got )?([\w -]+) because )/.exec(body);
  if (prefix && plainNumber(prefix[1]) === null) return null;
  const reason = body.slice(prefix?.[0].length ?? 0);

  if (facts.remainingTens === 1) {
    // Treating 1 remaining ten as 1 one: "1 plus 6 is 7" or "7 ones" (when 1 + ones !== onesAfterExchange)
    const addEq = /^([\w -]+?)\s*(?:plus|\+)\s*([\w -]+?)\s*(?:is|equals|makes|=)\s*([\w -]+?)(?: ones?)?$/.exec(reason);
    if (addEq) {
      const a = plainNumber(addEq[1]);
      const b = plainNumber(addEq[2]);
      const c = plainNumber(addEq[3]);
      if (((a === 1 && b === facts.ones) || (a === facts.ones && b === 1)) && c === facts.ones + 1) {
        return "ten_as_one";
      }
    }
    if (/^(?:i )?(?:added|put) (?:the )?(?:1|one) (?:and|to) /.test(reason) && reason.includes(String(facts.ones))) {
      return "ten_as_one";
    }
    // "I counted the leftover ten as a one", "I used the 1 ten as 1 one"
    if (/\b(?:count|treat|use|turn|made|ma[dk]e)\w*\s+(?:the\s+|that\s+)?(?:remaining\s+|leftover\s+|extra\s+|other\s+)?(?:1\s+|one\s+)?ten\s+(?:as|into)\s+(?:a|1|one)\s+one\b/.test(reason)) {
      return "ten_as_one";
    }
    // Dropping the remaining ten: dividing just the printed ones digit by divisor (e.g. "6 divided by 4 is ...")
    const divEq = /^([\w -]+?)\s*(?:divided by|shared (?:by|into)|÷|\/)\s*([\w -]+?)\s*(?:is|equals|makes|=)\s*([\w -]+)$/.exec(reason);
    if (divEq) {
      const a = plainNumber(divEq[1]);
      const b = plainNumber(divEq[2]);
      if (a === facts.ones && b === divisor) return "drop_remainder";
    }
    if (/\b(?:ignor|drop|skip|leav|forgot|forget)\w*\s+(?:the\s+)?(?:remaining|leftover|extra|other)?\s*(?:1|one)?\s*ten\b/.test(reason)) {
      return "drop_remainder";
    }
  }

  // Wrong operation: subtracting or multiplying dividend and divisor instead of sharing equally.
  const subEq = /^([\w -]+?)\s*(?:minus|take away|-)\s*([\w -]+?)\s*(?:is|equals|makes|=)\s*([\w -]+)$/.exec(reason);
  if (subEq && plainNumber(subEq[1]) === dividend && plainNumber(subEq[2]) === divisor) return "wrong_op";
  const mulEq = /^([\w -]+?)\s*(?:times|multiplied by|×|x|\*)\s*([\w -]+?)\s*(?:is|equals|makes|=)\s*([\w -]+)$/.exec(reason);
  if (mulEq && ((plainNumber(mulEq[1]) === dividend && plainNumber(mulEq[2]) === divisor) || (plainNumber(mulEq[1]) === divisor && plainNumber(mulEq[2]) === dividend))) {
    return "wrong_op";
  }
  const bare = plainNumber(body.replace(/^(?:my (?:final )?answer is |i got |it'?s |it is )/, ""));
  const explicitAnswer = /^(?:my (?:final )?answer is |i got )/.test(body);
  if (bare !== null && ((bare === dividend - divisor && (explicitAnswer || bare !== facts.tens * 10)) || bare === dividend * divisor)) return "wrong_op";
  // #1155 review: a named operation is wrong only on the original operands ("I subtracted 4 from 96"). "I subtracted
  // 8 from 9" is the written division's own step.
  const original = (x: string, y: string) => {
    const [a, b] = [plainNumber(x.trim()), plainNumber(y.trim())];
    return (a === dividend && b === divisor) || (a === divisor && b === dividend);
  };
  const named = /^(?:i )?(?:subtracted|took(?: away)?|multiplied) (?:the )?([\w -]+?) (?:from|away from|by|and|with|times) (?:the )?([\w -]+)$/.exec(reason);
  if (named && original(named[1], named[2])) return "wrong_op";
  return null;
}

/**
 * #1155 review: the child's reason for a quotient. `null`: no reason given. `valid`: a reason code checks against the
 * division facts (a product, a quotient of the whole or of a place, or the tens and ones in each group). `unclear`: a
 * reason code cannot check, so Maya asks how before she records success. `whole` reads the whole turn as the reason.
 */
export function divisionReason(
  body: string | null,
  dividend: number,
  divisor: number,
  plainNumber: (s: string) => number | null,
  whole = false,
): "valid" | "unclear" | null {
  const facts = divisionFacts(dividend, divisor, false);
  if (!body || !facts) return null;
  const prefix = /^(?:(?:my (?:final )?answer is |i got |it'?s |it is )?([\w -]+?) because )/.exec(body);
  if (!prefix && !whole) return null;
  const reason = body.slice(prefix?.[0].length ?? 0).replace(/[.!]+$/, "").trim();
  const n = (x: string) => plainNumber(x.trim());
  const mul = /^([\w -]+?)\s*(?:times|multiplied by|×|x|\*)\s*([\w -]+?)\s*(?:is|equals|makes|=)\s*([\w -]+)$/.exec(reason);
  if (mul) {
    const [a, b, c] = [n(mul[1]), n(mul[2]), n(mul[3])];
    if (c === dividend && ((a === divisor && b === facts.quotient) || (a === facts.quotient && b === divisor))) return "valid";
  }
  const div = /^([\w -]+?)(?: (tens?|ones?))?\s*(?:divided by|shared (?:by|into)|÷)\s*([\w -]+?)(?: (?:equal )?groups)?\s*(?:is|equals|makes|gives|=)\s*([\w -]+?)(?: (tens?|ones?))?(?: (?:in|for) each(?: group)?)?$/.exec(reason);
  if (div) {
    const [, left, leftPlace, groups, right, rightPlace] = div;
    const [a, b, c] = [n(left), n(groups), n(right)];
    const countsOnes = !leftPlace?.startsWith("ten") && !rightPlace?.startsWith("ten");
    const sharedOnes = facts.remainingTens === 1 || facts.ones > 0;
    if (countsOnes && b === divisor && ((a === dividend && c === facts.quotient) ||
      (sharedOnes && a === facts.onesAfterExchange && c === facts.onesPerGroup))) return "valid";
  }
  const places = /^(?:each group (?:gets|has) |there (?:are|is) )?([\w -]+?) tens? and ([\w -]+?) ones?(?: (?:in|for) each(?: group)?)?$/.exec(reason);
  if (places && n(places[1]) === facts.tensPerGroup && n(places[2]) === facts.onesPerGroup) return "valid";
  return "unclear";
}

/** The answer the child states before "because" ("My answer is 24 because ..."), or null. */
export function divisionBecauseAnswer(body: string | null, plainNumber: (s: string) => number | null): number | null {
  const prefix = body ? /^(?:(?:my (?:final )?answer is |i got |it'?s |it is )?([\w -]+?) because )/.exec(body) : null;
  return prefix ? plainNumber(prefix[1].trim()) : null;
}

/** #1155 review: a misconception or a checked reason about this division is the child's own work, never another problem. */
export function divisionWorkTalk(
  body: string | null,
  rawText: string,
  dividend: number,
  divisor: number,
  plainNumber: (s: string) => number | null,
  saysGuess: (s: string) => boolean,
): boolean {
  return divisionMisconception(body, rawText, dividend, divisor, plainNumber, saysGuess) !== null ||
    divisionReason(body, dividend, divisor, plainNumber, true) === "valid";
}
