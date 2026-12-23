import { sumOf } from "@/lib/maya-live-answer";
import { numbersIn } from "@/lib/maya-live-board";
import { asksSum, neutralTalk } from "@/lib/maya/neutral-talk";
import { stepFacts } from "@/lib/maya/tutor";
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

const METHOD = /\b(?:carry|carried|carrying|add|adding|subtract|subtracting|take away|taking away|borrow|borrowing|regroup|regrouping|trade|trading|plus|minus|times|multiply|divide|ones|tens)\b/i;
const ASKS_BACK = /^(?:(?:hmm+|good question|great question)[,.!]? )?(?:what|how|which|where|why|can you|could you|do you|would you)\b[^.!]*\?\W*$/i;
const SMALL_TALK = /\b(?:hear me|your name|who are you|how are you|are you (?:a|an|real|there|ai)|bathroom|washroom|toilet|a break|stop now|leave now|all done)\b/i;
const ASKS = /\?|^(?:(?:so|um|uh|but|and|okay|ok|wait|oh)[,.]? )*(?:do|does|did|should|shall|can|could|would|is|am|are|must|what|which|how|why|where) (?:i|it|that|this|we|the|you)\b/i;
export function answersChild(question: string, text: string, turns: readonly TraceTurn[]): boolean {
  const asked = plain(turns.findLast((t) => t.kind === "child")?.text ?? "");
  if (onlyWaits(text) || (ASKS_BACK.test(plain(text)) && neutralTalk(question, text))) return false;
  return (asked.match(/[^.?!]+[.?!]*/g) ?? []).some((x) => !SMALL_TALK.test(x) && (ASKS.test(x.trim()) || METHOD.test(x)));
}

const WAITS = new RegExp(`^${LEAD}(?:take your time|(?:there's )?no (?:rush|hurry)|i'm (?:listening|here)|how did you (?:get|do|work out|figure out|find) (?:that|it)(?: out)?|(?:can you )?tell me how you (?:got|did) (?:that|it)|i(?: didn't|'m sorry,? i didn't) (?:hear|catch) (?:you|that)|(?:can you )?say (?:that|it) again(?: for me)?)[?.!]*$`, "i");
export const onlyWaits = (text: string) => WAITS.test(plain(text));

export function knownValues(pkg: OperationPackage): Set<number> {
  const steps = (JSON.stringify(stepFacts(pkg)).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((x) => Number(x.replace(/,/g, "")));
  return new Set([...numbersIn(pkg.text), ...steps]);
}

export function statesWhole(text: string, question: string): boolean {
  const [said, asked] = [sumOf(text), sumOf(question.replace(/[?□_]+\s*$/, "0"))];
  return !!said && !!asked && said.a === asked.a && said.b === asked.b && said.sign === asked.sign;
}
