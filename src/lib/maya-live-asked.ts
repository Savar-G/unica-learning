import { sumOf } from "@/lib/maya-live-answer";
import { numbersIn } from "@/lib/maya-live-board";
import { asksSum } from "@/lib/maya/neutral-talk";
import { stepFacts } from "@/lib/maya/tutor";
import type { TraceTurn } from "@/lib/maya-trace";
import type { OperationPackage } from "@/lib/question-package";

const LEAD = "(?:(?:so|ok|okay|alright|all right|and|great|nice|well)[,.!]? )*";
const FINAL_ASK = new RegExp(`^${LEAD}(?:what(?:'s| is| was| do you think is)|(?:can you )?tell me) (?:the|your) (?:(?:final|whole|full) )?answer(?: (?:to|for) (?:the|this|your) (?:whole )?(?:question|problem|page))?[?.!]*$`, "i");
const FIRST_ASK = /\bwhat(?:'s| is| was) your (?:(?:first|own|best) )?(?:idea|thought|guess|answer)\b(?! (?:about|on))|\bwhat (?:have you tried|do you think)\b/i;
const PART_ASK = /\b(?:next|steps?|start|begin|parts?|now|where|left)\b/i;
const HELLO = /^(?:\W*(?:hi|hello|hey|there|maya|yes|yeah|yep|ok|okay|good|fine|great|ready|i'm|sure|thanks|thank you)\b)*\W*$/i;
const plain = (text: string) => text.trim().replace(/[’]/g, "'");

export function askedWhole(question: string, turns: readonly TraceTurn[], since = 0): boolean {
  const talk = turns.slice(since);
  const say = talk.flatMap((t) => (t.kind === "maya" && t.output?.say.length ? [t.output.say] : [])).at(-1) ?? [];
  const ask = plain(say.findLast((x) => x.includes("?")) ?? say.at(-1) ?? "");
  if (FINAL_ASK.test(ask)) return true;
  if (PART_ASK.test(ask)) return false;
  const first = talk.every((t) => t.kind !== "child" || HELLO.test(plain(t.text)));
  return (asksSum(question, ask) && (first || !/\bso far\b/i.test(ask))) || (first && FIRST_ASK.test(ask));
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
