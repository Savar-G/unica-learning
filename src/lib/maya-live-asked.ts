import { ownTry, sumOf } from "@/lib/maya-live-answer";
import { numbersIn } from "@/lib/maya-live-board";
import { asksSum, neutralTalk } from "@/lib/maya/neutral-talk";
import { stepFacts } from "@/lib/maya/tutor";
import type { Said, TalkMarks } from "@/lib/maya-live-talk";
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
  if (FINAL_ASK.test(ask) || (asksSum(question, ask) && onlyTheSum(ask))) return "whole";
  if (PART_ASK.test(ask) && !TRIED.test(ask)) return null;
  return FIRST_ASK.test(ask) && talk.every((t) => t.kind !== "child" || HELLO.test(plain(t.text))) ? "first" : null;
}

const METHOD = /\b(?:add|count|t[ao]k(?=e|en|ing)|took|carr|borrow|split|broke|mov|subtract|multipl|divid|regroup|trad|put|wr[io]t|us)(?:e|es|ed|en|s|ies|ied|y|ing|ying)?\b|\b(?:plus|minus|times|ones|tens)\b|\bgo(?:es|ing)? (?:up|down|left|right|across|by)\b/i;
const SMALL_TALK = /\b(?:hear me|your name|who are you|how are you|are you (?:a|an|real|there|ai)|bathroom|washroom|toilet|a break|stop now|leave now|all done)\b/i;
const ASKS_IT = /^(?:(?:um|uh|okay|ok|wait|oh) )*(?:do|does|did|should|shall|can|could|would|is|am|are|must|what|which|how|why|where) (?:i|it|that|this|we|the|you)\b/i;
const chat = (question: string, part: string) => !METHOD.test(part) && !numbersIn(part).length && (HELLO.test(part) || SMALL_TALK.test(part) || (!ASKS_IT.test(part) && (ownTry(part) || neutralTalk(question, part))));
const onlyChat = (question: string, child: string) => plain(child).split(/[.?!,…]+|\b(?:and|or|but|so)\b/i).every((part) => !part.trim() || chat(question, part.trim()));

const ASKS_IDEA = new RegExp(`^${LEAD}(?:(?:good|great) question[,.!]? |hmm+[,.!]? )?(?:${[
  "what(?:'s| is) your (?:first |next |own )?(?:idea|thought|guess|answer|step|plan)", "what (?:do|did|would) you (?:think|try|do|say)(?: (?:so far|first|next|now|then|instead))?", "what did you get", "what have you (?:tried|got|done)(?: so far)?",
  "what are you thinking", "what made you (?:think|say|pick|choose) (?:that|so|it)", "how do you know", "how would you start", "why (?:do|did) you (?:think|say|pick|choose) (?:that|so|it)", "where are you now", "(?:can you )?tell me (?:more(?: about (?:that|it))?|what you(?:'re| are) thinking)",
].join("|")})[?.!]*$`, "i");
export function givesHelp(question: string, text: string, child: readonly string[]): boolean {
  if (onlyWaits(text) || ASKS_IDEA.test(plain(text)) || (asksSum(question, text) && onlyTheSum(text))) return false;
  return child.some((x) => !onlyChat(question, x));
}
export const childLines = (turns: readonly TraceTurn[], since = 0) => turns.slice(Math.max(0, since)).flatMap((t) => (t.kind === "child" ? [t.text] : []));

const WAITS = new RegExp(`^${LEAD}(?:take your time|(?:there's )?no (?:rush|hurry)|i'm (?:listening|here)|how did you (?:get|do|work out|figure out|find) (?:that|it)(?: out)?|(?:can you )?tell me how you (?:got|did) (?:that|it)|i(?: didn't|'m sorry,? i didn't) (?:hear|catch) (?:you|that)|(?:can you )?say (?:that|it) again(?: for me)?)[?.!]*$`, "i");
export const onlyWaits = (text: string) => WAITS.test(plain(text));

export const HEARD_AFTER_MS = 900;
export function helpedLate(question: string, turns: readonly TraceTurn[], marks: TalkMarks, said: Said, child: string, { since = 0, until = Infinity } = {}): boolean {
  return marks.maya.some(({ spot, from }) => {
    const turn = turns[spot.turn];
    const text = turn?.kind === "maya" ? turn.output?.say[spot.line] : undefined;
    const at = from + HEARD_AFTER_MS;
    return !!text && spot.turn >= since && at >= said.from && at <= until && givesHelp(question, text, [child]);
  });
}

export function knownValues(pkg: OperationPackage): Set<number> {
  const steps = (JSON.stringify(stepFacts(pkg)).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((x) => Number(x.replace(/,/g, "")));
  return new Set([...numbersIn(pkg.text), ...steps]);
}

export function statesWhole(text: string, question: string): boolean {
  const [said, asked] = [sumOf(text), sumOf(question.replace(/[?□_]+\s*$/, "0"))];
  return !!said && !!asked && said.a === asked.a && said.b === asked.b && said.sign === asked.sign;
}
