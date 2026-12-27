import { bareAnswer } from "@/lib/maya-live-answer";
import { childLines, onlyChat } from "@/lib/maya-live-asked";
import { numbersIn } from "@/lib/maya-live-board";
import { asksSum, neutralTalk } from "@/lib/maya/neutral-talk";
import { askedStep, stepFacts, stepsStated } from "@/lib/maya/tutor";
import type { TraceTurn } from "@/lib/maya-trace";
import type { OperationPackage } from "@/lib/question-package";

const NOT_A_TRY = new RegExp([
  "\\b(?:show me|teach me|tell me the answer|just tell me|what(?:'s| is) the answer|(?:do|work) it (?:out )?for me)\\b",
  "\\blet me (?:think|try|see)\\b|\\b(?:hold on|hang on|(?:still )?thinking)\\b|\\b(?:a|one) (?:sec|second|minute|moment)\\b|\\bwait[\\s.!…]*$",
  "\\b(?:can't|cannot|couldn't|didn't) hear\\b|\\b(?:don't|do not|no|without|not) (?:need |want |any |your )*help\\b",
].join("|"), "i");
const ONLY_JUDGES = /^(?:(?:that's|it's|isn't|that|this|it|you|is|not|quite|right|yet|there|almost|very|so|close|no|wrong|good|nice|try|again|hmm+)\b\W*)+$/i;
const NAMES_PLACE = /\b(?:in|for|with|at|add|do|are|about) the (ones|tens|hundreds)\b/i;
const OWN_WAY = /\b(?:round\w*|count\w*|split\w*|jump\w*|number line|in my head)\b/i;
const TEN_SHOWN = /\b(?:trad(?:e|es|ed|ing)|regroup\w*|bundl\w*|loose ones|carry|carried)\b|\b(?:makes?|made|into|get) (?:a|one|1|another) (?:new )?ten\b/i;
const plain = (text: string) => text.trim().replace(/[’]/g, "'");

const STILL_STUCK = "They are still stuck. What you tried is not working. Slow down and use a different picture or a different way, or do this step with them. Don't ask the same question again.";
const SHOW_TEN = {
  add: "put both groups of loose ones together, bundle 10 of them into 1 ten, and see how many ones are left over",
  subtract: "open 1 ten into 10 loose ones, put them with the ones already there, and then take the ones away",
};

function showTen({ operation, steps }: OperationPackage): string | null {
  if (operation.kind !== "add" && operation.kind !== "subtract") return null;
  const operands: readonly number[] = operation.operands;
  const ones = steps.find((s) => s.id === "ones");
  const trades = (ones?.kind === "add-column" && ones.carryOut > 0) || (ones?.kind === "subtract-column" && ones.regrouped);
  return trades && operands.length === 2 && operands.every((n) => Number.isInteger(n) && n < 100) ? SHOW_TEN[operation.kind] : null;
}

interface Miss { heard: string; talk: readonly TraceTurn[]; done: readonly string[]; wrong: unknown; lone: number | null; struggling: boolean }

export function stuckSteps(pkg: OperationPackage) {
  const steps = stepFacts(pkg);
  const ten = showTen(pkg);
  const misses = new Map<string, number>();
  let last: { lines: number; value: unknown } | null = null;
  return {
    clear() { misses.clear(); last = null; },
    missed({ heard, talk, done, wrong, lone, struggling }: Miss): string | null {
      const lines = talk.flatMap((t) => (t.kind === "maya" ? t.output?.say ?? [] : []));
      const ask = lines.findLast((x) => x.includes("?")) ?? "";
      const [asked, inAsk] = [askedStep(pkg, ask), numbersIn(ask)];
      const past = [...done, ...stepsStated(pkg, lines)];
      const left = steps.flatMap((s) => (past.includes(s.id) ? [] : [s.id]));
      const place = NAMES_PLACE.exec(ask)?.[1].toLowerCase() ?? (inAsk.length > 1 && inAsk.every((n) => n >= 10 && n % 10 === 0) ? "tens" : null);
      const named = asked?.step ?? steps.find((s) => s.place === place)?.id;
      const step = named && left.includes(named) ? named : left[0] ?? "end";

      const sinceMaya = childLines(talk, talk.findLastIndex((t) => t.kind === "maya" && !!t.output?.say.length) + 1);
      const offStep = lone !== null && asked?.step === step && lone !== asked.value && !(lone < 10 && asked.value >= 10) && bareAnswer(heard) && sinceMaya.every(onlyChat);
      const value = wrong ?? (offStep ? lone : null);
      if (value === null && (!struggling || NOT_A_TRY.test(plain(heard)))) return null;
      const since = lines.slice(last?.lines ?? 0);
      const helped = since.some((x) => !neutralTalk(pkg.text, x) && !ONLY_JUDGES.test(plain(x)));
      if (last && !helped && !(since.length && value !== null && value !== last.value)) return null;
      last = { lines: lines.length, value: value ?? last?.value ?? null };

      const on = wrong === null ? step : "whole";
      const count = (misses.get(on) ?? 0) + 1;
      misses.set(on, count);
      if (count < 2) return null;
      const fits = step === "ones" && (on === "whole" || asksSum(pkg.text, ask) || inAsk.every((n) => n < 20)) && !lines.some((x) => TEN_SHOWN.test(x)) && ![...childLines(talk), heard].some((x) => OWN_WAY.test(x));
      return ten && count === 2 && fits ? `${STILL_STUCK} For the ones, you could ${ten}. If they have their own way that works, stay with it. Don't say the answer to the whole question.` : STILL_STUCK;
    },
  };
}
