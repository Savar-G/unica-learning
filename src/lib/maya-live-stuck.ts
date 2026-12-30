import { bareAnswer, marked, NUMBER_MARK, sumText, turnsBack } from "@/lib/maya-live-answer";
import { childLines, onlyChat } from "@/lib/maya-live-asked";
import { numbersIn } from "@/lib/maya-live-board";
import { GUESSED } from "@/lib/maya-live-words";
import { asksSum, neutralTalk } from "@/lib/maya/neutral-talk";
import { saysStuck } from "@/lib/maya/numbers";
import { equationHolds, equationsOf, sentencesOf } from "@/lib/maya/say-check";
import { askedStep, expressionKey, questionExpressions, stepFacts, stepsStated } from "@/lib/maya/tutor";
import type { TraceTurn } from "@/lib/maya-trace";
import type { OperationPackage } from "@/lib/question-package";

const NOT_A_TRY = new RegExp([
  "\\b(?:show me|teach me|tell me the answer|just tell me|what(?:'s| is) the answer|(?:do|work) it (?:out )?for me)\\b",
  "\\blet me (?:think|try|see)\\b|\\b(?:hold on|hang on|(?:still )?thinking)\\b|\\b(?:a|one) (?:sec|second|minute|moment)\\b|\\bwait[\\s.!…]*$",
  "\\b(?:can't|cannot|couldn't|didn't) hear\\b|\\b(?:don't|do not|no|without|not) (?:need |want |any |your )*help\\b",
].join("|"), "i");
const ONLY_JUDGES = /^(?:(?:that's|it's|isn't|you're|that|this|it|you|is|not|quite|right|yet|there|almost|very|so|close|no|wrong|good|nice|try|again|hmm+)\b\W*)+$/i;
const ASKS_BACK = new RegExp(`^(?:(?:sorry|i'm sorry|oh|ah|oops|hmm+|ok|okay|alright|all right|got it|i see|so|and|well|that)[,.]? )*(?:(?:${[
  "how(?:'d| did| do) you (?:get|know|find|work out|figure out|come up with)", "how(?:'d| did) you get to", "what did you do to get(?: to)?", "what (?:makes|made) you (?:think|say|pick|choose)", "why (?:do|did) you (?:think|say|pick|choose)", "(?:(?:can|could) you )?(?:please )?(?:(?:tell|show) me|explain(?: to me)?) how you (?:got(?: to)?|found|came up with|worked out|figured out)",
  "i (?:didn't|did not|couldn't|can't) (?:hear|catch)", "(?:(?:can|could) you )?(?:please )?(?:say|repeat)", "(?:what )?did you say", "you(?:'ve)? (?:said|say|got|think|thought)", "i heard", "(?:is (?:that )?)?your answer", "(?:did |do )?you mean(?:t)?", "that(?=[?.!, ]*$)",
].join("|")})(?:,? (?:(?:that|it)(?:'s)?|this|so|but|okay|is|are|was|be|right|the|answer|your|you(?! say)|for|from|and|plus|minus|times|out|again|please(?! say| repeat)))*[?.!, ]*)+$`, "i");
const NAMES_PLACE = /\b(?:in|for|with|at|add|do|are|about|now|to|on|try|check) the (ones|tens|hundreds)\b/i;
const WHOLE = /\b(?:whole|final)\b/i;
const FIRST_STEP = "(?:(?:how|where|what)(?:['’]d| (?:would|will|should|could|can|do)) (?:you|we) (?:(?:want|like) to )?(?:start|begin|(?:do|try) first)|what(?:['’]d| (?:would|will|should|could|can|do)) (?:you|we) (?:(?:want|like) to )?(?:try|do)|what(?:['’]s| is| would be) (?:the|your|our) first step|what (?:do you (?:notice|know)|are you thinking))\\b";
const HOW_OR_WHY = "(?<!\\band )(?:why (?!(?:don['’]t|not)\\b)\\w+|how (?:can|could) (?:you|we) (?:please )?(?:try|add))\\b";
const RESULT = "(?:(?:(?:can|could) you )?(?:please )?tell me )?(?:what (?:(?:answer|number|total) )?(?:(?:do|did|would|will|can|could) )?(?:you|we) (?:get|got|have(?! to\\b))|what(?:['’]s| is)|what (?:does|would|will) (?:it|that|this)|how (?:much|many))\\b(?![^?]*\\b(?:first|step|ideas?|thoughts?)\\b)";
const BEFORE_ASK = new RegExp(`(?:,\\s+|\\s+(?=(?:and\\s+)?(?:then|now)\\b))(?=[^?]*\\b(?:what|how)\\b[^?]*\\?)|(?<=\\b(?:${FIRST_STEP}|${HOW_OR_WHY}|how would (?:you|we)\\b)(?![^?]*\\bthe (?:ones|tens|hundreds)\\b)[^?]*)\\s+and\\s+(?=${RESULT})`, "i");
const OWN_WAY = /\b(?:round\w*|count\w*|split\w*|jump\w*|number line|in my head)\b/i;
const TEN_SHOWN = /\b(?:trad(?:e|es|ed|ing)|regroup\w*|bundl\w*|loose ones|carry|carried)\b|\b(?:makes?|made|into|get) (?:a|one|1|another) (?:new )?ten\b/i;
const REPORTED = /(?<!^|\b(?:i|we)(?:'\w+)?,? (?:[\w',]+ |(?:[\w',]+ )+(?:and|then) )?)\b(?:said|says|told|tells|thinks|thought|wrote|(?<=\bheard [\w' ]+ )say)\b[\s,:"]*(?:(?!\b(?:and|but|so|because|i|we)\b)[^,;])*$/i;
const REPORTED_AFTER = /^[\s,"]*(?!(?:and|but|so|because)\b)(?:(?!(?:i|we)\b)[\w']+ )*(?:said|says|told|tells|thinks|thought|wrote)(?: (?:so|that|it|me|us|my \w+))*[\s"]*(?:[.,;!?]|$)/i;
const STEP_SUM = new RegExp(`${NUMBER_MARK}(?: (?:plus|and|minus|times|divided by) ${NUMBER_MARK})+`);
const ASKS_TRY = new RegExp(`(?:^|,)(?:(?!\\b(?:how|why|what)\\b)[^?,])*\\b(?:can|could) you (?:please )?(?:try|add) (${STEP_SUM.source})(?: (?:again|now|for me))*[?]$`);
const ONCE_MORE = /(?<!\b(?:why(?! (?:don['’]t|not)\b)|how(?! (?:about|much|many)\b))\b[^,.!?]*)\b(?:once more|one more time)\b/gi;
const ASKS_PART = /\b(?:what|which|where|how)\b[^?]*\b(?:start|begin|first|step|loose|ones|tens|(?:want|like) to (?:try|do)|(?:would|will|should|could|can) (?:you|we) (?:try|do|solve))\b/i;
const NOT_WHOLE = new RegExp(`\\b(?:${FIRST_STEP}|${HOW_OR_WHY})`, "i");
const FIRST_NUMBER = /\bwhat\b[^?]*\bfirst\b|\bwhat \w+ (?:do|did|would|will|should|could|can) (?:you|we) (?:(?:want|like) to )?(?:start|begin)\b/i;
const COUNT_HINT = /\b(?:count|jump)(?:ing)? (?:up|on|back|down|by|from|forwards?|backwards?)\b/i;
const COUNTS_BACK = /\b(?:count|jump)(?:ing)?(?:,? (?:(?:by|from|starting (?:at|from)) #?[\w-]+|on your fingers|and|going))*,? (?:back|down)/i;
const TELL_WHOLE = /^(?!.*\b(?:when|once|after|until|if)\b)(?:.*(?:[,.!]|\b(?:and|then|now|please)) )?(?:(?:so|ok|okay|just) )*(?:tell me|give me|say) (?:the|your) (?:(?:final|whole) )?(?:answer|total)(?: (?:now|please|again))*[.!]*$/i;
const ONLY_NUMBER = new RegExp(`^(?:(?:um+|uh+|hmm+|oh|so|well|ok|okay|yeah|and|then|now)[,.]* )*${NUMBER_MARK}[.!]*$`);
const ASKS_OR_HOW = /[?]|\bhow you /;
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

function asksAll(pkg: OperationPackage, ask: string): boolean {
  const [said, whole] = [ask, sumText(pkg).replace(/ = \?$/, "?")].map((x) => questionExpressions(x).map((e) => expressionKey(e.operands, e.ops)).join());
  return [pkg.text, sumText(pkg)].some((x) => asksSum(x, ask)) || (said !== "" && said === whole);
}

const askFor = (sum: string) => `What is ${sum.replaceAll("#", "").replaceAll("and", "plus")}?`;

function toldAsk(line: string): string {
  const sum = equationsOf(line).length ? null : STEP_SUM.exec(marked(line));
  return sum ? askFor(sum[0]) : "";
}
const toldStep = (pkg: OperationPackage, line: string) => askedStep(pkg, toldAsk(line));

function directAsk(line: string): string {
  const sum = ASKS_TRY.exec(marked(line))?.[1];
  return sum ? askFor(sum) : line;
}

function falseSum(pkg: OperationPackage, heard: string): { on: string | null; value: number | null } | null {
  const unsettled = turnsBack(heard) || NOT_A_TRY.test(plain(heard));
  const all = sentencesOf(plain(heard)).flatMap((x) => equationsOf(x).map((e) => ({ e, quoted: REPORTED.test(x.slice(0, Math.min(e.operands[0].at, e.result.at))) || REPORTED_AFTER.test(x.slice(Math.max(e.operands.at(-1)!.end, e.result.end))) })));
  const sums = all.flatMap((x) => (x.quoted ? [] : [x.e])).filter((e) => !e.negated && equationHolds(e) === false).map((e) => {
    const asks = `What is ${e.operands.map((o, i) => (i ? `${e.ops[i - 1]} ${o.key}` : o.key)).join(" ")}?`;
    return { on: unsettled ? null : asksAll(pkg, asks) ? "whole" : askedStep(pkg, asks)?.step ?? null, value: e.result.q?.[0] ?? null };
  });
  return sums.find((x) => x.on) ?? sums[0] ?? (all.some((x) => x.quoted && x.e.result.q?.[0] === numbersIn(heard).at(-1)) ? { on: null, value: null } : null);
}

function countsByTens({ operation, answer }: OperationPackage, lines: readonly string[], heard: string, lone: number): boolean {
  const since = lines.slice(lines.findLastIndex((x) => x.includes("?")) + 1);
  const at = since.findLastIndex((x) => COUNT_HINT.test(x));
  if (at < 0 || since.slice(at).some((x) => TELL_WHOLE.test(x)) || !ONLY_NUMBER.test(marked(heard)) || (operation.kind !== "add" && operation.kind !== "subtract") || answer.value.type !== "number") return false;
  const whole = answer.value.value;
  const [a, b] = operation.operands;
  const counts = operation.kind === "add" ? operation.operands.map((n) => [n, whole]) : [COUNTS_BACK.test(marked(since[at])) ? [a, whole] : [b, a]];
  return counts.some(([from, to]) => (lone - from) % 10 === 0 && lone > Math.min(from, to) && lone < Math.max(from, to));
}

function placeIn(line: string): string | null {
  const said = numbersIn(line);
  return NAMES_PLACE.exec(line)?.[1].toLowerCase() ?? (said.length > 1 && said.every((n) => n >= 10 && n % 10 === 0) ? "tens" : null);
}

function guesses(heard: string, asked: readonly number[]): boolean {
  const said = numbersIn(heard);
  const onlyTheAsk = said.every((n) => asked.includes(n)) && asked.every((n) => said.includes(n));
  return (GUESSED.test(plain(heard)) || /\bprobably\b/i.test(heard)) && said.length > 0 && !onlyTheAsk;
}

function onOpening(pkg: OperationPackage, talk: readonly TraceTurn[]): boolean {
  const asks = (t: TraceTurn) => t.kind === "maya" && !!t.output?.say.some((x) => x.includes("?"));
  const [first, now] = [talk.findIndex(asks), talk.findLastIndex(asks)];
  const given = numbersIn(pkg.text);
  return childLines(talk.slice(0, first)).every((x) => numbersIn(x).every((n) => given.includes(n))) && childLines(talk.slice(first, now)).every((x) => onlyChat(x) && !saysStuck(x));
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
      const says = talk.flatMap((t) => (t.kind === "maya" && t.output?.say.length ? [t.output.say.map((x) => x.replace(ONCE_MORE, "again"))] : []));
      const lines = says.flat();
      const turn = says.findLast((say) => say.some((x) => x.includes("?") || placeIn(x) || toldStep(pkg, x))) ?? [];
      const question = turn.findLast((x) => x.includes("?")) ?? "";
      const inAsk = numbersIn(question);
      const parts = turn.flatMap((x) => x.split(BEFORE_ASK)).map((x) => x.replace(/^(?:and )?then,? /i, ""));
      const ask = directAsk(parts.findLast((x) => x.includes("?")) ?? "");
      const cue = numbersIn(ask).length || WHOLE.test(ask) ? "" : parts.findLast((x) => (WHOLE.test(x) && question.includes(x)) || placeIn(x) || toldStep(pkg, x) || asksAll(pkg, toldAsk(x))) ?? "";
      const asked = askedStep(pkg, ask) ?? toldStep(pkg, cue);
      if (guesses(heard, inAsk)) return [];
      const past = [...done, ...stepsStated(pkg, lines)];
      const left = steps.flatMap((s) => (past.includes(s.id) ? [] : [s.id]));
      const place = parts.map(placeIn).findLast((x) => x);
      const named = asked?.step ?? steps.find((s) => s.place === place)?.id;
      const step = named && left.includes(named) ? named : left[0] ?? "end";

      const sinceMaya = childLines(talk, talk.findLastIndex((t) => t.kind === "maya" && !!t.output?.say.length) + 1);
      const starts = last !== null && (NOT_WHOLE.test(ask) || (FIRST_NUMBER.test(ask) && !asksAll(pkg, ask))) && !onOpening(pkg, talk);
      const whole = !starts && (asksAll(pkg, question) || asksAll(pkg, ask) || (ask !== "" && !ASKS_PART.test(ask) && asksAll(pkg, toldAsk(cue)) && neutralTalk(pkg.text, ask)));
      const wanted = whole && pkg.answer.value.type === "number" ? { step: "whole", value: pkg.answer.value.value } : asked?.step === step ? asked : null;
      const off = lone !== null && wanted && lone !== wanted.value && !(lone < 10 && wanted.value >= 10) && bareAnswer(heard) && sinceMaya.every(onlyChat) && !(whole && countsByTens(pkg, lines, heard, lone));
      const sum = falseSum(pkg, heard);
      const said = sum ?? (wrong ? { on: "whole", value: wrong.value } : off ? { on: wanted.step, value: lone } : null);
      const miss = said?.on ? { on: said.on, value: said.value } : null;
      if (!miss && (!struggling || NOT_A_TRY.test(plain(heard)))) return [];
      const value = miss?.value ?? null;
      const since = lines.slice(last?.lines ?? 0);
      const given = [pkg.text, ...lines.slice(0, last?.lines ?? 0)].flatMap(numbersIn);
      const known = [...given, ...childLines(talk).flatMap(numbersIn)];
      const helped = since.some((x) => {
        const echoOf = (fits: (n: number) => boolean) => marked(x).replace(/#(\d+(?:\.\d+)?)/g, (all, n) => (fits(Number(n)) ? "that" : all));
        const echo = echoOf((n) => known.includes(n));
        const asksBack = ASKS_OR_HOW.test(echo) && neutralTalk(pkg.text, echoOf((n) => n === last?.value && !given.includes(n)));
        return !neutralTalk(pkg.text, x) && !ONLY_JUDGES.test(echo) && !ASKS_BACK.test(echo) && !asksBack;
      });
      if (last && !helped && !(since.length && value !== null && value !== last.value)) return [];

      const asksWhole = whole || (!starts && !named && !ASKS_PART.test(ask) && (!inAsk.length || WHOLE.test(ask)) && !!last?.whole);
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
