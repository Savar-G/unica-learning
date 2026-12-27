import { marked, NUMBER_MARK, onTheWay } from "@/lib/maya-live-answer";
import { numbersIn } from "@/lib/maya-live-board";
import { asSaid, isUnsure } from "@/lib/maya-live-line";

export type Hold = "unfinished" | "taken_back" | "unclear";
export type Settled = { answer: string } | { hold: Hold } | null;

const DOUBTS = "(?:that|it) can't be(?: right)?|(?:that|it) (?:isn't|wasn't|doesn't (?:sound|look|seem)) right|i don't think (?:so|that's right|it's right)|(?:that's|it's|that is|that was) (?:wrong|not right|not it)";
const FIX = `(?:no+|nope|wait|hold on|hang on|oops|whoops|my bad|never ?mind|i mean|i meant|scratch that|not that|${DOUBTS})`;
const MOVES = `(?:${FIX}|actually|sorry|make (?:that|it)|change (?:that|it) to|i changed? (?:it|my answer) to)`;
const ASKS = "(?:is it|was it|could it be|would it be|should it be)";
const LEAD = "(?:it's|it is|it was|that's|that is|it should be|i got|i get|i think|(?:the|my) (?:final |whole )?answer is)";
const HUM = "um+|uh+m*|hm+|er+m*|eh+";
const FILL = `(?:${HUM}|oh|ah|an?|so|well|ok|okay|yeah|now|instead)`;
const BREAK = "[\\s,.;:!…—-]";
const alone = (words: string) => new RegExp(`(?:^|${BREAK})${words}(?=${BREAK}|$)`);
const PLAIN_GAP = new RegExp(`^${BREAK}*(?:(?:${MOVES}|${ASKS}|${LEAD}|${FILL})(?=${BREAK}|$)${BREAK}*)*$`);
const [HAS_FIX, HAS_MOVE, HAS_ASK, HAS_LEAD] = [FIX, MOVES, ASKS, LEAD].map(alone);
const NO_THEN_NUMBER = new RegExp(`(?:^|${BREAK})no+\\s*$`);
const PAUSE = `(?:${HUM}|oh|ah|like|well|you know|i think|i guess|i don't know|maybe|perhaps|probably|${ASKS}|it's|even)`;
const OR = `(?:${BREAK}+${PAUSE})*${BREAK}*or(?:${BREAK}+${PAUSE})*${BREAK}+`;
const EITHER = new RegExp(`^${OR}$`);
const SUM_FIRST = new RegExp(`^(?:${FILL}${BREAK}+)*((${NUMBER_MARK}) (plus|and|minus|times|divided by) (${NUMBER_MARK}) (?:is|makes|equals) )(?=#)`);
const LAST_TWO = new RegExp(`(${NUMBER_MARK})${OR}(${NUMBER_MARK})[^#]*$`);
const CUT_OFF = new RegExp(`(?:…|\\.\\.+|-|—|\\b(?:${HUM})[\\s.,]*)$`, "i");
const LEFT_OPEN = /^,? (?:point|or|and)[\s.,…]*$/;

const valueOf = (mark: string) => Number(mark.slice(1));
const wholeTens = (n: number) => n >= 20 && n < 100 && n % 10 === 0;
const opensWith = (part: number, whole: number) => wholeTens(part) && whole > part && whole < part + 10;
const sumIs = (a: number, op: string, b: number, result: number) => (op === "plus" ? [a + b] : op === "minus" ? [a - b] : op === "times" ? [a * b] : op === "and" ? [a + b, a - b] : [a / b]).includes(result);

export function settle(text: string, isStep: (n: number) => boolean): Settled {
  const asked = /\?\s*$/.test(text);
  const said = marked(text.replace(/\?\s*$/, ""));
  if (said.includes("?")) return null;
  const sum = SUM_FIRST.exec(said);
  const line = sum ? said.slice(sum[0].length) : said;
  const found = [...line.matchAll(new RegExp(NUMBER_MARK, "g"))];
  if (!found.length) return null;
  const values = found.map((x) => valueOf(x[0]));
  const gaps = [...found, null].map((x, i) => line.slice(i ? found[i - 1].index + found[i - 1][0].length : 0, x?.index));
  const [first, between, tail, last] = [gaps[0], gaps.slice(1, -1), gaps.at(-1)!, values.at(-1)!];
  if (!PLAIN_GAP.test(first)) return null;
  const two = values.length === 2 && PLAIN_GAP.test(tail);
  if (two && EITHER.test(between[0])) return { hold: "unclear" };
  if (between.some((x) => !PLAIN_GAP.test(x))) return null;
  if (!asked && two && between[0] === " " && values.every((n) => n < 10)) return { hold: "unclear" };
  const moves = between.map((gap, i) => (HAS_MOVE.test(gap) ? (NO_THEN_NUMBER.test(gap) ? "unsure" : "moved") : opensWith(values[i], values[i + 1]) && gap.trim() ? "moved" : "none"));
  if (moves.includes("none") && !asked && !isStep(last) && PLAIN_GAP.test(tail) && HAS_FIX.test(tail)) return { hold: "taken_back" };
  if (moves.includes("none") && two && values[0] !== last && !values.some((n) => n < 10 || isStep(n))) return { hold: "unclear" };
  if (asked && !sum) return null;
  if (moves.includes("none")) return null;
  const done = !!sum && sumIs(valueOf(sum[2]), sum[3], valueOf(sum[4]), last);
  if (LEFT_OPEN.test(tail)) return { hold: "unfinished" };
  if (!PLAIN_GAP.test(tail)) return null;
  if (HAS_FIX.test(tail)) return { hold: "taken_back" };
  if (!done && wholeTens(last) && CUT_OFF.test(text.trim())) return { hold: "unfinished" };
  if (moves.at(-1) === "unsure") return { hold: "unclear" };
  if (!moves.length) return null;
  const own = between.at(-1)!;
  if (asked || HAS_ASK.test(own) || (HAS_ASK.test(first) && !HAS_LEAD.test(own))) return { answer: `Is it ${last}?` };
  if (sum) return { answer: `${sum[1].replaceAll("#", "")}${last}.` };
  return { answer: `${/\banswer\b/.test(line) ? "The answer is" : "It's"} ${last}.` };
}

function eitherOf(text: string, answers: readonly unknown[], own: (n: number) => boolean): number[] | null {
  const pair = LAST_TWO.exec(marked(text.replaceAll("?", ",")))?.slice(1).map(valueOf);
  return pair && pair[0] !== pair[1] && (pair.some((n) => answers.includes(n)) || pair.every(own)) ? pair : null;
}

interface Sum { question: string; answer: unknown; known: ReadonlySet<number> }
export function settledLine(raw: string, workbook: Sum, fresh: Sum, onFresh: boolean): { heard: string; hold: Hold | null; reopens: boolean; revisits: boolean } {
  const text = asSaid(raw);
  const said = numbersIn(text);
  const { answer } = onFresh ? fresh : workbook;
  const goesBack = onFresh && workbook.answer !== answer && said.some((n) => n === workbook.answer);
  const stepOf = (x: Sum, n: number) => n !== answer && n !== x.answer && (x.known.has(n) || onTheWay(x.question, n) !== null);
  const isStep = (n: number) => (onFresh && stepOf(fresh, n)) || ((!onFresh || goesBack) && stepOf(workbook, n));
  const own = (n: number) => n === answer || (n !== workbook.answer && !isStep(n) && !(n < 10 && Number(answer) >= 10));
  const reads = typeof answer === "number" && !isUnsure(raw);
  const either = reads ? eitherOf(text, goesBack ? [answer, workbook.answer] : [answer], own) : null;
  const found: Settled = either ? { hold: "unclear" } : reads ? settle(text, isStep) : null;
  const hold = found && "hold" in found && (!goesBack || either || found.hold === "taken_back") ? found.hold : null;
  const aboutFirst = either ? either.some((n) => n === workbook.answer) && !either.some((n) => n === answer) : said.findLast((n) => !isStep(n)) === workbook.answer;
  return { heard: found && "answer" in found && !goesBack ? found.answer : text, hold, revisits: goesBack && hold !== null && aboutFirst, reopens: hold !== null && hold !== "unfinished" && said.some((n) => own(n) && !stepOf(workbook, n)) };
}

const NO_VERDICT = "Don't say if any number they said is right or wrong, and don't say a number yourself.";
const HOLDS: Record<Hold, string> = {
  unfinished: `They have not finished their number. ${NO_VERDICT} Let them finish. If they stop there, ask them to say the whole number.`,
  taken_back: `They took back what they said and have not given a new answer yet. ${NO_VERDICT} Give them time to say the new one.`,
  unclear: `It is not clear which number they mean. ${NO_VERDICT} Ask them to say just their answer once more.`,
};
export const holdNote = (hold: Hold) => HOLDS[hold];
