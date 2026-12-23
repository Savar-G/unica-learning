import { ownTry, sumOf } from "@/lib/maya-live-answer";
import { numbersIn } from "@/lib/maya-live-board";
import { asksSum, neutralTalk } from "@/lib/maya/neutral-talk";
import { stepFacts } from "@/lib/maya/tutor";
import { endOf, type Said, type TalkMarks } from "@/lib/maya-live-talk";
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
const ASKS_BACK = /^(?:(?:hmm+|good question|great question)[,.!]? )?(?:what (?!if\b|about\b)|which\b|where\b|(?:how|why) (?:did|do|would|can|could) you\b|(?:can|could) you (?:tell|show) me (?:more|what|how|why|which|where)\b)[^.!]*\?\W*$/i;
const SMALL_TALK = /\b(?:hear me|your name|who are you|how are you|are you (?:a|an|real|there|ai)|bathroom|washroom|toilet|a break|stop now|leave now|all done)\b/i;
const ASKS_IT = /^(?:(?:so|um|uh|but|and|okay|ok|wait|oh)[,.]? )*(?:do|does|did|should|shall|can|could|would|is|am|are|must|what|which|how|why|where) (?:i|it|that|this|we|the|you)\b/i;
const JUDGES_IT = /^(?:(?:oh|ooh|well|hmm+|and|so)[,.!]? )*(?:yes|yeah|yep|yup|no|nope|not (?:quite|yet|exactly)|right|exactly|correct|perfect|absolutely|definitely|of course|totally|sure|go ahead|go for it|mm-?hmm|uh-?huh|you (?:do|did|don't|can|could|should|got it|nailed it|are|were)|(?:that|it)(?:'s| is| works| would| will| makes| sounds)|sounds (?:good|great|right)|(?:good|great|nice|smart|clever|lovely)(?: (?:idea|plan|start|thinking|work|job|call|move|step|way|choice|one))?(?=[.!,]|$))(?!\w)/i;
const COMFORTS = /^(?:no (?:worries|problem|rush|hurry|pressure)|(?:that|it)(?:'s| is) (?:totally |perfectly |all )?(?:ok|okay|fine|right to|alright|normal|a (?:good|great) question)|you (?:can do|don't have to))\b/i;
const WORKS = /\b(?:add|count|t[ao]ke|took|carr|borrow|split|broke|mov|subtract|multipl|divid|put|wr[io]te|us)(?:e|ed|ied|y|ing|ying)?\b/i;
const patient = (asked: string) => HELLO.test(asked) || SMALL_TALK.test(asked) || (ownTry(asked) && !numbersIn(asked).length && !WORKS.test(asked));
const methodAsked = (x: string) => METHOD.test(x) || (SMALL_TALK.test(x) ? x.split(/,|\bor\b/i).some((part) => !SMALL_TALK.test(part) && ASKS_IT.test(part.trim())) : x.includes("?") || ASKS_IT.test(x.trim()));
export const lastChild = (turns: readonly TraceTurn[]) => turns.findLast((t) => t.kind === "child")?.text ?? "";
export function answersChild(question: string, text: string, child: string, said = true): boolean {
  const asked = plain(child);
  if (onlyWaits(text) || (ASKS_BACK.test(plain(text)) && neutralTalk(question, text))) return false;
  return (asked.match(/[^.?!]+[.?!]*/g) ?? []).some(methodAsked) || (said && !!asked && JUDGES_IT.test(plain(text)) && !COMFORTS.test(plain(text)) && !patient(asked));
}

const WAITS = new RegExp(`^${LEAD}(?:take your time|(?:there's )?no (?:rush|hurry)|i'm (?:listening|here)|how did you (?:get|do|work out|figure out|find) (?:that|it)(?: out)?|(?:can you )?tell me how you (?:got|did) (?:that|it)|i(?: didn't|'m sorry,? i didn't) (?:hear|catch) (?:you|that)|(?:can you )?say (?:that|it) again(?: for me)?)[?.!]*$`, "i");
export const onlyWaits = (text: string) => WAITS.test(plain(text));

export const HEARD_AFTER_MS = 900;
export function helpedLate(question: string, turns: readonly TraceTurn[], marks: TalkMarks, said: Said, child: string): boolean {
  const next = Math.min(...marks.child.filter((x) => x.from > said.from).map((x) => x.from));
  return marks.maya.some(({ spot, from }) => {
    const turn = turns[spot.turn];
    const text = turn?.kind === "maya" ? turn.output?.say[spot.line] : undefined;
    return !!text && from + HEARD_AFTER_MS >= endOf(said) && from + HEARD_AFTER_MS <= next && answersChild(question, text, child);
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
