import { sumOf } from "@/lib/maya-live-answer";
import { numbersIn } from "@/lib/maya-live-board";
import { asksSum } from "@/lib/maya/neutral-talk";
import { stepFacts } from "@/lib/maya/tutor";
import type { TraceTurn } from "@/lib/maya-trace";
import type { OperationPackage } from "@/lib/question-package";

export type Asked = "whole" | "open" | null;

const FINAL_ASK = /^(?:(?:so|ok|okay|alright|all right|and|now|great|nice|well)[,.!]? )*(?:what(?:'s| is| was| do you think is)|(?:can you )?tell me) (?:the|your) (?:(?:final|whole|full) )?answer(?: (?:to|for) (?:the|this|your) (?:whole )?(?:question|problem|page))?(?: now| then)?[?.!]*$/i;
const IDEA_ASK = /\bwhat(?:'s| is| was) your (?:(?:first|own|best) )?(?:idea|thought|guess|answer)\b(?! (?:for|about|to|on))/i;
const PART_ASK = /\b(?:next|steps?|start|begin|parts?)\b/i;

export function lastAsked(question: string, turns: readonly TraceTurn[], since = 0): Asked {
  const talk = turns.slice(since);
  const say = talk.flatMap((t) => (t.kind === "maya" && t.output?.say.length ? [t.output.say] : [])).at(-1) ?? [];
  const ask = (say.findLast((x) => x.includes("?")) ?? say.at(-1) ?? "").trim().replace(/[’]/g, "'");
  if (FINAL_ASK.test(ask)) return "whole";
  if (PART_ASK.test(ask)) return null;
  if (asksSum(question, ask)) return "whole";
  if (talk.some((t) => t.kind === "child" && numbersIn(t.text).length > 0)) return null;
  return IDEA_ASK.test(ask) ? "whole" : "open";
}

export function knownValues(pkg: OperationPackage): Set<number> {
  const steps = (JSON.stringify(stepFacts(pkg)).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((x) => Number(x.replace(/,/g, "")));
  return new Set([...numbersIn(pkg.text), ...steps]);
}

export function statesWhole(text: string, question: string): boolean {
  const [said, asked] = [sumOf(text), sumOf(question.replace(/[?□_]+\s*$/, "0"))];
  return !!said && !!asked && said.a === asked.a && said.b === asked.b && said.sign === asked.sign;
}
