import { otherRemainder } from "@/lib/maya/remainder-answer";
import { bareAnswer, endClaim, plainAnswer, sumOf } from "@/lib/maya-live-answer";
import { numbersIn } from "@/lib/maya-live-board";
import { compoundOnly, twoHalves } from "@/lib/maya-live-line";
import { step, type Session } from "@/lib/maya";
import { asksSum } from "@/lib/maya/neutral-talk";
import { stepFacts } from "@/lib/maya/tutor";
import { spotId } from "@/lib/maya-live-math";
import { endOf, HEARD_AFTER_MS, hearing, type Said, type TalkMarks } from "@/lib/maya-live-talk";
import type { LiveEvent } from "@/lib/maya-live-report";
import type { TraceTurn } from "@/lib/maya-trace";
import type { OperationPackage } from "@/lib/question-package";

const LEAD = "(?:(?:so|ok|okay|alright|all right|and|great|nice|well)[,.!]? )*";
const FINAL_ASK = new RegExp(`^${LEAD}(?:what(?:'s| is| was| do you think is)|(?:can you )?tell me) (?:the|your) (?:(?:final|whole|full) )?answer(?: (?:to|for) (?:the|this|your) (?:whole )?(?:question|problem|page))?[?.!]*$`, "i");
const FIRST_ASK = /\bwhat(?:'s| is| was) your (?:(?:first|own|best) )?(?:idea|thought|guess|answer)\b(?! (?:about|on))|\bwhat (?:have you tried|do you think)\b/i;
const TRIED = /\bwhat have you tried so far\b/i;
const PART_ASK = /\b(?:next|steps?|start|begin|parts?|now|where|left|far)\b/i;
const HELLO = /^(?:\W*(?:hi|hello|hey|there|maya|yes|yeah|yep|ok|okay|good|fine|great|ready|i'm|sure|thanks|thank you)\b)*\W*$/i;
const WHOLE_WORDS = new Set(`what what's is are does do did you get got for to make makes equal equals the answer total sum can could tell me want wanna like would so ok okay alright great nice well right now then and
  plus minus times divided by add subtract multiply try solve on your own yourself this one new last quick more question problem`.split(/\s+/));
const plain = (text: string) => text.trim().replace(/[’]/g, "'");
const onlyTheSum = (text: string) => text.toLowerCase().replace(/[^\p{L}' ]+/gu, " ").split(/\s+/).every((w) => !w || WHOLE_WORDS.has(w) || numbersIn(w).length > 0);

export type Asked = "whole" | "first" | null;

export function lastAsked(question: string, turns: readonly TraceTurn[], since = 0): Asked {
  const talk = turns.slice(since);
  const say = talk.flatMap((t) => (t.kind === "maya" && t.output?.say.length ? [t.output.say] : [])).at(-1) ?? [];
  const ask = plain(say.findLast((x) => x.includes("?")) ?? say.at(-1) ?? "");
  const sinceAsk = talk.slice(talk.findLastIndex((t) => t.kind === "maya" && !!t.output?.say.length) + 1);
  if (childLines(sinceAsk).some((x) => !onlyChat(x)) || childLines(talk).some((x) => !onlyChat(x) && !bareAnswer(x))) return null;
  if (FINAL_ASK.test(ask) || (asksSum(question, ask) && onlyTheSum(ask))) return "whole";
  if (PART_ASK.test(ask) && !TRIED.test(ask)) return null;
  return FIRST_ASK.test(ask) && talk.every((t) => t.kind !== "child" || HELLO.test(plain(t.text))) ? "first" : null;
}

const LEAVES = "(?:stop|leave|go|finish|be done|take a break|have a break)(?: now| please| home)?";
const SMALL_TALK = `(?:can|could|do) you (?:even )?hear me(?: now| okay)?|(?:what's|what is) your name|who are you|how are you(?: doing| today)?|are you (?:a |an )?(?:real|robot|ai|person|human|computer|teacher|there|still there)(?: person| human| teacher)?|(?:can|may|could) (?:i|we) (?:please )?(?:go to the (?:bathroom|washroom|toilet)|${LEAVES})|i (?:need|have|want|wanna) (?:to )?(?:go to )?(?:the )?(?:bathroom|washroom|toilet|a break|${LEAVES})|(?:can|could) you say (?:that|it) again|say (?:that|it) again|i (?:didn't|can't|couldn't) hear you|what did you say|i'm all done|all done`;
const MOMENT = "(?:sec|second|minute|moment)";
const CHAT = new RegExp(`^(?:(?:hi|hello|hey|there|maya|and|or|but|yes|yeah|yep|no|nope|ok|okay|sure|alright|cool|good|fine|great|ready|i'm|i am|thanks|thank you|please|bye|goodbye|um+|uh+|er+|hmm+|mm+|oh|ah|so|well|wait|hold on|hang on|(?:just )?one ${MOMENT}|(?:give me |just )?a ${MOMENT}|let me (?:think|see|try)|thinking|i think|i guess|let's (?:go|start|do (?:it|this)|try(?: it| this)?)|i(?:'ll| can| will| want to| wanna) (?:do|try) (?:it|this)|i got this|i don't know|i dunno|(?:i'm )?not sure|no idea|i'm stuck|(?:this|it|that)(?: is|'s) (?:easy|hard|fun)|${SMALL_TALK})(?:[\\s,]+|$))*$`, "i");
export const onlyChat = (child: string) => plain(child).split(/[.?!,…]+/).every((part) => CHAT.test(part.trim()));

const ASKS_IDEA = new RegExp(`^${LEAD}(?:(?:good|great) question[,.!]? |hmm+[,.!]? )?(?:${[
  "what(?:'s| is) your (?:first |next |own )?(?:idea|thought|guess|answer|step|plan)", "what (?:do|did|would) you (?:think|try|do|say)(?: (?:so far|first|next|now|then|instead))?", "what did you get", "what have you (?:tried|got|done)(?: so far)?",
  "what are you thinking", "what made you (?:think|say|pick|choose) (?:that|so|it)", "how do you know", "how would you start", "why (?:do|did) you (?:think|say|pick|choose) (?:that|so|it)", "where are you now", "(?:can you )?tell me (?:more(?: about (?:that|it))?|what you(?:'re| are) thinking)",
].join("|")})[?.!]*$`, "i");
const CONFIRMS = /\b(?:great|nice|good|right|alright|perfect|yes|yeah|yep|yup|exactly|correct|sure|ok|okay|cool|awesome|well|uh-huh|mhm)\b/i;
export function givesHelp(question: string, text: string, child: readonly string[]): boolean {
  if (child.every(onlyChat)) return false;
  if (CONFIRMS.test(plain(text).replace(/\b(?:good|great) question\b/i, ""))) return true;
  return !(onlyWaits(text) || ASKS_IDEA.test(plain(text)) || (asksSum(question, text) && onlyTheSum(text)));
}
export const childLines = (turns: readonly TraceTurn[], since = 0) => turns.slice(Math.max(0, since)).flatMap((t) => (t.kind === "child" ? [t.text] : []));

const FROM_MAYA = /\byou (?:just )?(?:told|showed|helped|gave|said)\b/i;
export function triedBeforeHelp(events: readonly LiveEvent[], turns: readonly TraceTurn[], known: ReadonlySet<number>, taught: boolean, within: number): boolean {
  const at = events.findLast((e) => e.kind === "fresh_wrong")?.at ?? Infinity;
  const offered = events.findLast((e) => e.kind === "fresh_offered")?.at ?? 0;
  const heard: { later: boolean; text: string; at: number; turn: number }[] = [];
  turns.forEach((t, turn) => {
    if (t.kind !== "child" || t.at < offered) return;
    const last = heard.at(-1);
    const joined = last?.turn === turn - 1 && t.at - last.at <= within ? twoHalves(last.text, t.text) : null;
    if (last && joined) Object.assign(last, { text: joined, at: t.at, turn });
    else heard.push({ later: t.at > at, text: t.text, at: t.at, turn });
  });
  const lines = heard.map((x) => ({ ...x, said: numbersIn(compoundOnly(x.text)) }));
  const first = lines.flatMap((x) => (x.later ? [] : x.said));
  return lines.some((x) => x.later && ((taught && FROM_MAYA.test(x.text)) || x.said.some((n) => !known.has(n) && !first.includes(n))));
}

const WAITS = new RegExp(`^${LEAD}(?:take your time|(?:there's )?no (?:rush|hurry)|i'm (?:listening|here)|how did you (?:get|do|work out|figure out|find) (?:that|it)(?: out)?|(?:can you )?tell me how you (?:got|did) (?:that|it)|i(?: didn't|'m sorry,? i didn't) (?:hear|catch) (?:you|that)|(?:can you )?say (?:that|it) again(?: for me)?)[?.!]*$`, "i");
export const onlyWaits = (text: string) => WAITS.test(plain(text));

export function heardTalk(turns: readonly TraceTurn[], marks: TalkMarks, said: Said | undefined, partly = false): TraceTurn[] {
  const later = new Set(said ? marks.maya.filter((x) => { const heard = hearing(x, said.from); return heard === "none" || (heard === "part" && !partly); }).map((x) => spotId(x.spot)) : []);
  return turns.map((t, turn) => (t.kind === "maya" && t.output ? { ...t, output: { ...t.output, say: t.output.say.filter((_, line) => !later.has(spotId({ turn, line }))) } } : t));
}
export function saidJustBefore(turns: readonly TraceTurn[], marks: TalkMarks, within: number): string[] {
  const said: string[] = [];
  const now = turns.at(-1);
  for (let i = turns.length - 2, next = now; i >= 0 && next; i--) {
    const turn = turns[i];
    const [mark, after] = [i, turns.indexOf(next)].map((at) => marks.child.find((x) => x.turn === at));
    if (turn.kind === "maya" && !after) break;
    if (turn.kind !== "child") continue;
    if ((mark && after ? after.from - endOf(mark) : next.at - turn.at) > within || (after && next !== now && (!mark || marks.maya.some((x) => x.from > mark.from && hearing(x, after.from) === "all")))) break;
    said.unshift(turn.text);
    next = turn;
  }
  return said;
}
export function helpedLate(question: string, turns: readonly TraceTurn[], marks: TalkMarks, said: Said, child: string, { since = 0, until = Infinity, tried = false } = {}): boolean {
  return marks.maya.some(({ spot, from }) => {
    const turn = turns[spot.turn];
    const text = turn?.kind === "maya" ? turn.output?.say[spot.line] : undefined;
    const at = from + HEARD_AFTER_MS;
    return !!text && spot.turn >= since && at >= said.from && at <= until && ((tried && !onlyWaits(text)) || givesHelp(question, text, [child]));
  });
}

export function readable(session: Session, at: number, heard: string, question: string, answer: unknown): string {
  const [text, claim] = [plainAnswer(heard), endClaim(heard, question, answer)];
  if (!claim) return text;
  const read = step(session, { type: "child_turn", at, text }).session;
  return step(read, { type: "live_heard", at }).session.solved === "child" ? text : claim;
}

export function knownValues(pkg: OperationPackage): Set<number> {
  const steps = (JSON.stringify(stepFacts(pkg)).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((x) => Number(x.replace(/,/g, "")));
  return new Set([...numbersIn(pkg.text), ...steps]);
}

export const changesParts = (pkg: OperationPackage, heard: string): boolean => otherRemainder(pkg, plainAnswer(heard));

export function statesWhole(text: string, question: string): boolean {
  const [said, asked] = [sumOf(text), sumOf(question.replace(/[?□_]+\s*$/, "0"))];
  return !!said && !!asked && said.a === asked.a && said.b === asked.b && said.sign === asked.sign;
}
