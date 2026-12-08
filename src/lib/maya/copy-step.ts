// Whether a child's turn only copies an addition column Maya showed at H3 (PR #698), in that column's own numbers.
import type { WorkedStep } from "@/lib/question-package";
import { nextStepQuestion, plainNumber, readNumbers, wholeSum } from "./numbers";

type AddColumn = Extract<WorkedStep, { kind: "add-column" }>;
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Filler words a clause of a copy may start with. */
const COPY_FILLER = /^(?:so|and|then|okay|ok|oh|um+|uh|yes|yeah|wait|now|but|alright|well)\b[,\s]*/;
/** Maya's words or her example named as the source, before the copy ("You said", "Like you said", "Like your example"). */
const COPY_SOURCE = /^(?:you said(?: that)?(?: to)?|like you said|like you showed(?: me)?|you showed(?: me)?(?: to)?|like (?:in )?(?:your|the) example|like you did(?: in the example)?)\b[,\s]*/;
/** A source or check tag after the copy ("like you said", "right"). */
const COPY_TAIL = /(?:,?\s*\b(?:like (?:you said|you showed(?: me)?|(?:in )?(?:your|the) example|you did)|right|first|too|again|already|now))+$/;
/** A whole clause that is only a check of what was said, in a question ("Is that right?", "Right?"). */
const CHECK_TAG = /^(?:is that right|is it right|right|correct|is that correct|did i get it right|am i right|is that it|okay)$/;
/** A whole clause that is only an acknowledgement ("Okay, I'm ready.", "I see."). */
const COPY_ACK = /^(?:i see|got it|i get it(?: now)?|i understand(?: now)?|i'?m ready|i'?ll try|thanks?|thank you|sorry)$/;
/** A first-person help statement ("I still don't know what to do with the tens."). */
const HELP_STATEMENT = /^(?:i (?:still )?(?:don't|do not|didn't) (?:know|get|understand|see)|i'?m (?:still )?(?:stuck|lost|not sure|confused))\b/;

/**
 * One clause restates this addition column in its own numbers (copiesStep), with its filler, source and check tag
 * removed: its sum ("7 plus 9 is 16"), its total ("16", "I got 16 for the ones"), its written digit ("I wrote the
 * 6", "So I write the 6", "the 6 goes in the ones"), its carry ("carry the 1 ten", "I carried the 1 up top"), both joined by
 * "and", or that the child did it ("I did that", "I already did the ones"). "copy" for one with its sum, total or written
 * digit; "weak" (round 5) for a carry alone or "I did that", which say none of the column's own numbers; "tag" for a
 * clause that says nothing ("Okay", "like your example", "right" in a question); null for anything else: another number,
 * a hedge, a negation, another speaker, another column.
 */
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
  // Round 5: a carry alone is "weak" (the easier example may carry the same digit); a written digit makes it a copy.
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

/**
 * The child's turn copies or acknowledges this addition column, which Maya showed at H3, in the column's own numbers (PR
 * #698 round 4: "You said 7 plus 9 is 16. So I write the 6, right?", "Okay, I wrote the 6. What do I do with the tens?",
 * "I'd write the 6 and carry the 1 ten, like your example." each got the ones again, until the stuck close). An allow-list
 * over the whole turn, fail-closed: at least one clause restates the column with its sum, total or written digit
 * (copyClause "copy"), or, only right after the show (`just`, round 5), with a carry alone or "I did that" ("weak"); and
 * every other sentence is one of:
 * - a filler, an acknowledgement or, in a question, a check tag ("Okay.", "Is that right?");
 * - a next-step question (nextStepQuestion), or any question whose only numbers are the carry or the next column's own
 *   numbers and which does not name this column ("Now the tens?", "Do I add the 1 ten to the tens now?");
 * - a help statement whose only number is the carry, not about this column ("But I still don't know the tens.");
 * - a clause about the easier example (`example`, its step with the same id) in that step's own numbers, led by "in your
 *   example": a tag, never a copy;
 * - work after it: a question, or a sentence led by "then", "next", "now", "so", "yes", "I think", "my answer" or "the
 *   answer", that does not name this column, say a carry, claim a digit written, or add this column's numbers, and whose
 *   numbers are the next column's sum or larger than this column can make ("Then 2 plus 3 is 5, so I got 56.", "Is it 66?").
 * A wrong total, digit, carry or column, a negation, a hedge before the copy, or another speaker fits none of them. A copy
 * is no credit: the ladder only goes past the column (copiedStep), and the reading judges the work after it.
 */
export function copiesStep(step: AddColumn, next: AddColumn | null, text: string, example: AddColumn | null, just: boolean): boolean {
  const t = text.trim().replace(/[’‘]/g, "'").toLowerCase();
  if (t === "" || t.includes("\n")) return false;
  const place = new RegExp(`\\b${escapeRe(step.place)}\\b`);
  const nextNumbers = next ? [...next.digits, next.carryIn, next.total] : [];
  const most = 9 * step.digits.length + step.carryIn;
  const operands = (step.carryIn > 0 ? [...step.digits, step.carryIn] : step.digits).slice().sort((a, b) => a - b).join(",");
  // The numbers said, with "1 ten" read as the carried 1; NaN for a value that is not a whole number.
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
      // Any other clause says nothing about this column: no place word, carry, written digit or this column's sum.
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
  // Round 5 (#698, P1-1): "I did that" or a carry alone passes only right after the show (`just`).
  return copies > 0 || (weak > 0 && just);
}
