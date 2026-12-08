// Whether a child's turn holds an answer candidate (#1072): a closed reader of step requests ("I don't get 3 minus 4").

const CAND_NUM = String.raw`(?:\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)`;
const CAND_UNIT = String.raw`(?:ones?|tens?|hundreds?|thousands?)`;
const CAND_OP = String.raw`(?:plus|minus|take away|times|multiplied by|divided by|\+|-|×|÷|x)`;
/** An operation of numbers with no result: "3 minus 4", "2 - 8", "thirteen take away four". */
const CAND_OPERATION = String.raw`(?:the\s+)?${CAND_NUM}(?:\s+${CAND_UNIT})?(?:\s+${CAND_OP}\s+${CAND_NUM}(?:\s+${CAND_UNIT})?)+`;
/**
 * #1072 review (P1): the closed reader of a step request. The WHOLE turn must be one request about a step: a short spoken
 * lead-in, then "I don't get", "I can't do", "I'm stuck on", "how do I do" (or the like), then one operation with no
 * result, and nothing else but "please", "yet" or "at all". This reads requests, never answers.
 */
const STEP_REQUEST = new RegExp(String.raw`^(?:(?:um|uh|so|but|well|okay|ok|hmm)[,\s]+)*(?:i\s+(?:still\s+)?(?:don't|do not|can't|cannot|can not)\s+(?:get|understand|do|figure out|work out|solve)|i\s+(?:don't|do not)\s+know how to\s+(?:do|solve|work out)|(?:i'm|i am)\s+(?:stuck|confused)\s+(?:on|with|about|by)|how\s+(?:do|can|should)\s+(?:i|we|you)\s+(?:do|solve|work out)|(?:can you\s+|please\s+)?(?:help me with|help me do|explain|show me how to do))\s+${CAND_OPERATION}(?:\s+(?:please|yet|at all))?$`, "i");

/**
 * #1072 (2026-11-15): whether the child's turn holds an answer candidate. Review of #1074 (P1), fail closed: the turn
 * holds none only when the closed reader STEP_REQUEST accepts the whole turn as one request about a step ("I don't get
 * 3 minus 4", "I can't do 2 minus 8", "How do I do 13 minus 4?"). Any answer word ("answer", "is", "=", "I got",
 * "it's"), any other word code does not read, a second sentence, or an offered expression ("My final answer: twelve
 * minus eight") makes it a candidate. A judgment word of Maya's after a turn with a candidate is a verdict on an answer:
 * code's stance and the math review's verdict rule read it, as before.
 */
export function childAnswerCandidate(text: string): boolean {
  const said = text.replace(/[‘’ʼ]/g, "'").replace(/[−–]/g, "-").replace(/\s+/g, " ").trim();
  const asks = /^how\b/i.test(said);
  // One sentence only, with one final mark: "?" only on a "how" question.
  const body = said.replace(asks ? /\s*[?.!]?$/ : /\s*[.!]?$/, "");
  if (!body || /[.!?;:,]/.test(body.replace(/^(?:(?:um|uh|so|but|well|okay|ok|hmm),\s*)+/i, ""))) return true;
  return !STEP_REQUEST.test(body);
}
