import { bareAnswer, marked, sumText, turnsBack } from "@/lib/maya-live-answer";
import { childLines, onlyChat } from "@/lib/maya-live-asked";
import { numbersIn } from "@/lib/maya-live-board";
import { GUESSED } from "@/lib/maya-live-words";
import { asksSum, neutralTalk } from "@/lib/maya/neutral-talk";
import { equationHolds, equationsOf, sentencesOf } from "@/lib/maya/say-check";
import { askedStep, stepFacts, stepsStated } from "@/lib/maya/tutor";
import type { TraceTurn } from "@/lib/maya-trace";
import type { OperationPackage } from "@/lib/question-package";

const NOT_A_TRY = new RegExp([
  "\\b(?:show me|teach me|tell me the answer|just tell me|what(?:'s| is) the answer|(?:do|work) it (?:out )?for me)\\b",
  "\\blet me (?:think|try|see)\\b|\\b(?:hold on|hang on|(?:still )?thinking)\\b|\\b(?:a|one) (?:sec|second|minute|moment)\\b|\\bwait[\\s.!…]*$",
  "\\b(?:can't|cannot|couldn't|didn't) hear\\b|\\b(?:don't|do not|no|without|not) (?:need |want |any |your )*help\\b",
].join("|"), "i");
const ONLY_JUDGES = /^(?:(?:that's|it's|isn't|that|this|it|you|is|not|quite|right|yet|there|almost|very|so|close|no|wrong|good|nice|try|again|hmm+)\b\W*)+$/i;
const ASKS_BACK = new RegExp(`^(?:(?:sorry|i'm sorry|oh|oops|hmm+|ok|okay|alright|so|and|well)[,.]? )*(?:${[
  "how (?:did|do) you (?:get|know|find|work out|figure out)", "what (?:makes|made) you (?:think|say|pick|choose)", "why (?:do|did) you (?:think|say|pick|choose)", "(?:can you )?tell me how you got",
  "i (?:didn't|did not|couldn't|can't) (?:hear|catch)", "(?:(?:can|could) you )?(?:please )?(?:say|repeat)", "(?:what )?did you say",
].join("|")})(?: (?:that|this|it|so|is|are|was|be|right|the|answer|your|you|for|from|and|plus|minus|times|out|again|please))*[?.!]*$`, "i");
const NAMES_PLACE = /\b(?:in|for|with|at|add|do|are|about|now|to|on|try|check) the (ones|tens|hundreds)\b/i;
const OWN_WAY = /\b(?:round\w*|count\w*|split\w*|jump\w*|number line|in my head)\b/i;
const TEN_SHOWN = /\b(?:trad(?:e|es|ed|ing)|regroup\w*|bundl\w*|loose ones|carry|carried)\b|\b(?:makes?|made|into|get) (?:a|one|1|another) (?:new )?ten\b/i;
const REPORTED = /(?<!^|\b(?:i|we)(?:'\w+)?,? (?:[\w',]+ |(?:[\w',]+ )+(?:and|then) )?)\b(?:said|says|told|tells|thinks|thought|wrote)\b[\s,:"]*(?:(?!\b(?:and|but|so|because|i|we)\b)[^,;])*$/i;
const plain = (text: string) => text.trim().replace(/[’]/g, "'");

const STILL_STUCK = "They are still stuck. What you tried is not working. Slow down and use a different picture or a different way, or do this step with them. Don't ask the same question again.";
const SHOW_TEN = {
  add: "put both groups of loose ones together, bundle 10 of them into 1 ten, and see how many ones are left over",
  subtract: "open 1 ten into 10 loose ones, put them with the ones already there, and then take the ones away",
};

function showTen({ operation, steps }: OperationPackage): string | null {
  if (operation.kind !== "add" && operation.kind !== "subtract") return null;
  const ones = steps.find((s) => s.id === "ones");
  const trades = (ones?.kind === "add-column" && ones.carryOut > 0) || (ones?.kind === "subtract-column" && ones.regrouped);
  return trades && operation.operands.every((n) => n < 100) ? SHOW_TEN[operation.kind] : null;
}

function falseSum(pkg: OperationPackage, heard: string): { on: string | null; value: number | null } | null {
  const unsettled = turnsBack(heard) || NOT_A_TRY.test(plain(heard));
  const own = (x: string) => equationsOf(x).filter((e) => !REPORTED.test(x.slice(0, Math.min(e.operands[0].at, e.result.at))));
  const sums = sentencesOf(plain(heard)).flatMap(own).filter((e) => !e.negated && equationHolds(e) === false).map((e) => {
    const asks = `What is ${e.operands.map((o, i) => (i ? `${e.ops[i - 1]} ${o.key}` : o.key)).join(" ")}?`;
    return { on: unsettled ? null : asksSum(sumText(pkg), asks) ? "whole" : askedStep(pkg, asks)?.step ?? null, value: e.result.q?.[0] ?? null };
  });
  return sums.find((x) => x.on) ?? sums[0] ?? null;
}

function placeIn(line: string): string | null {
  const said = numbersIn(line);
  return NAMES_PLACE.exec(line)?.[1].toLowerCase() ?? (said.length > 1 && said.every((n) => n >= 10 && n % 10 === 0) ? "tens" : null);
}

function guesses(heard: string, asked: readonly number[]): boolean {
  const said = numbersIn(heard);
  const onlyTheAsk = said.every((n) => asked.includes(n)) && asked.every((n) => said.includes(n));
  return GUESSED.test(plain(heard)) && said.length > 0 && !onlyTheAsk;
}

interface Miss { heard: string; talk: readonly TraceTurn[]; done: readonly string[]; wrong: { value: unknown } | null; lone: number | null; struggling: boolean }

export function stuckSteps(pkg: OperationPackage) {
  const steps = stepFacts(pkg);
  const ten = showTen(pkg);
  const misses = new Map<string, number>();
  let last: { lines: number; value: unknown; whole: boolean } | null = null;
  return {
    clear() { misses.clear(); last = null; },
    missed({ heard, talk, done, wrong, lone, struggling }: Miss): string[] {
      const says = talk.flatMap((t) => (t.kind === "maya" && t.output?.say.length ? [t.output.say] : []));
      const lines = says.flat();
      const turn = says.findLast((say) => say.some((x) => x.includes("?") || placeIn(x))) ?? [];
      const ask = turn.findLast((x) => x.includes("?")) ?? "";
      const [asked, inAsk] = [askedStep(pkg, ask), numbersIn(ask)];
      if (guesses(heard, inAsk)) return [];
      const past = [...done, ...stepsStated(pkg, lines)];
      const left = steps.flatMap((s) => (past.includes(s.id) ? [] : [s.id]));
      const place = turn.map(placeIn).findLast((x) => x);
      const named = asked?.step ?? steps.find((s) => s.place === place)?.id;
      const step = named && left.includes(named) ? named : left[0] ?? "end";

      const sinceMaya = childLines(talk, talk.findLastIndex((t) => t.kind === "maya" && !!t.output?.say.length) + 1);
      const offStep = lone !== null && asked?.step === step && lone !== asked.value && !(lone < 10 && asked.value >= 10) && bareAnswer(heard) && sinceMaya.every(onlyChat);
      const sum = falseSum(pkg, heard);
      const said = sum ?? (wrong ? { on: "whole", value: wrong.value } : offStep ? { on: step, value: lone } : null);
      const miss = said?.on ? { on: said.on, value: said.value } : null;
      if (!miss && (!struggling || NOT_A_TRY.test(plain(heard)))) return [];
      const value = miss?.value ?? null;
      const since = lines.slice(last?.lines ?? 0);
      const known = [pkg.text, ...childLines(talk), ...lines.slice(0, last?.lines ?? 0)].flatMap(numbersIn);
      const helped = since.some((x) => {
        const echo = marked(x).replace(/#(\d+(?:\.\d+)?)/g, (all, n) => (known.includes(Number(n)) ? "that" : all));
        return !neutralTalk(pkg.text, x) && !ONLY_JUDGES.test(echo) && !ASKS_BACK.test(echo);
      });
      if (last && !helped && !(since.length && value !== null && value !== last.value)) return [];

      const asksWhole = [pkg.text, sumText(pkg)].some((x) => asksSum(x, ask)) || (!named && !inAsk.length && !!last?.whole);
      const on = miss ? [miss.on] : asksWhole ? ["whole", step] : [step];
      last = { lines: lines.length, value: value ?? last?.value ?? null, whole: on[0] === "whole" };
      for (const x of on) misses.set(x, (misses.get(x) ?? 0) + 1);
      const count = Math.max(...on.map((x) => misses.get(x)!));
      if (count < 2) return [];
      const onOnes = (miss && miss.on !== "whole" ? miss.on : step) === "ones" && (!!miss || asksWhole || inAsk.every((n) => n < 20));
      const fits = onOnes && !lines.some((x) => TEN_SHOWN.test(x)) && ![...childLines(talk), heard].some((x) => OWN_WAY.test(x));
      return [ten && count === 2 && fits ? `${STILL_STUCK} For the ones, you could ${ten}. If they have their own way that works, stay with it. Don't say the answer to the whole question.` : STILL_STUCK];
    },
  };
}
