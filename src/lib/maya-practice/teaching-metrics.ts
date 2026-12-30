import { valuesIn } from "@/lib/maya";
import { traceCounts, type MayaTrace, type TraceTurn } from "@/lib/maya-trace";

export const OVERRIDE_TARGET = 0.05;
export const LONGEST_RUN_TARGET = 1;

export interface Misconception {
  wrong: readonly number[];
  right: number;
}

export interface TeachingMetrics {
  teachingTurns: number;
  overrides: number;
  overrideRate: number | null;
  longestMayaRun: number;
  mayaWords: number;
  childWords: number;
  wordsPerChildWord: number | null;
  firstAttempt: { mayaTurns: number; seconds: number } | null;
  misconception: { held: boolean; fixed: boolean } | null;
}

const WORD = /\S+/g;
const wordCount = (text: string) => text.match(WORD)?.length ?? 0;

const NUMBER_WORDS = /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\b/i;
const STEP_WORDS = /\b(?:ones?|tens?|hundreds?|carry|carried|borrow|borrowed|trade|traded|regroup\w*|plus|minus|add|subtract|take away|times|multiply|divided)\b/i;
const HELP_REQUEST = /\b(?:don'?t|do not|didn'?t|can'?t|cannot)\s+(?:get|know|understand|see|do|start)\b|\bteach me\b|\bhelp\b|\bhow (?:do|to|can)\b|\bstuck\b|\bconfused\b|\bnot sure\b|\bno idea\b|\bwhat (?:is|do|does|are)\b|\bwhy\b/i;

export const isHelpRequest = (text: string) => HELP_REQUEST.test(text);

export function isAttempt(text: string): boolean {
  if (isHelpRequest(text) && !/\b\d+\s*(?:is|=)\s*\d+/.test(text)) return false;
  return /\d/.test(text) || NUMBER_WORDS.test(text) || STEP_WORDS.test(text);
}

export function numbersIn(text: string): number[] {
  return valuesIn(text).flatMap((v) => (v.type === "number" ? [Math.abs(v.value)] : []));
}

const saidTurns = (turns: readonly TraceTurn[]) => turns.filter((t): t is Extract<TraceTurn, { kind: "maya" }> => t.kind === "maya" && t.output !== null && t.output.say.length > 0);
export const isSafetyTurn = (t: TraceTurn) => t.kind === "maya" && (t.output?.act === "safety" || (t.output?.act === "close" && t.state === "SAFETY"));
const isTeaching = (t: Extract<TraceTurn, { kind: "maya" }>) => t.attempts[0]?.source !== "controller";

export function misconceptionFixed(trace: MayaTrace, m: Misconception): { held: boolean; fixed: boolean } {
  const children = trace.turns.flatMap((t, i) => (t.kind === "child" ? [{ i, text: t.text }] : []));
  const wrong = children.find((c) => numbersIn(c.text).some((n) => m.wrong.includes(n)));
  if (!wrong) return { held: false, fixed: false };
  const later = children.find((c) => c.i > wrong.i && numbersIn(c.text).includes(m.right));
  if (!later) return { held: true, fixed: false };
  const credited = trace.turns.some((t, i) => i > later.i && t.kind === "maya" && t.attempts.some((a) => creditsRight(a.proposal, m.right)));
  return { held: true, fixed: trace.outcome?.reason === "solved" || credited };
}

function creditsRight(proposal: unknown, right: number): boolean {
  const answers = (proposal as { reading?: { answers?: unknown } } | null | undefined)?.reading?.answers;
  if (!Array.isArray(answers)) return false;
  return answers.some((a) => {
    const x = a as { verdict?: unknown; value?: { type?: unknown; value?: unknown } } | null;
    return x?.verdict === "right" && x.value?.type === "number" && x.value.value === right;
  });
}

export function teachingMetrics(trace: MayaTrace, misconception?: Misconception): TeachingMetrics {
  const turns = trace.turns.filter((t) => !isSafetyTurn(t));
  const counts = traceCounts(turns);
  const said = saidTurns(turns);
  const teaching = said.filter(isTeaching);
  const overrides = counts.overrides ?? 0;
  const mayaWords = said.reduce((n, t) => n + t.output!.say.reduce((k, s) => k + wordCount(s), 0), 0);
  const childWords = trace.turns.reduce((n, t) => n + (t.kind === "child" ? wordCount(t.text) : 0), 0);

  let firstAttempt: TeachingMetrics["firstAttempt"] = null;
  const start = trace.turns[0]?.at ?? 0;
  let mayaBefore = 0;
  for (const t of trace.turns) {
    if (t.kind === "maya" && t.output && t.output.say.length > 0) mayaBefore++;
    else if (t.kind === "child" && isAttempt(t.text)) {
      firstAttempt = { mayaTurns: mayaBefore, seconds: Math.max(0, (t.at - start) / 1000) };
      break;
    }
  }
  return {
    teachingTurns: teaching.length,
    overrides,
    overrideRate: teaching.length > 0 ? overrides / teaching.length : null,
    longestMayaRun: counts.longestMayaRun ?? 0,
    mayaWords,
    childWords,
    wordsPerChildWord: childWords > 0 ? mayaWords / childWords : null,
    firstAttempt,
    misconception: misconception ? misconceptionFixed(trace, misconception) : null,
  };
}

export function metricProblems(m: TeachingMetrics): string[] {
  const out: string[] = [];
  if (m.overrideRate !== null && m.overrideRate >= OVERRIDE_TARGET) out.push(`override rate ${(m.overrideRate * 100).toFixed(1)}% is not under ${OVERRIDE_TARGET * 100}%`);
  if (m.longestMayaRun > LONGEST_RUN_TARGET) out.push(`${m.longestMayaRun} Maya turns in a row; the target is ${LONGEST_RUN_TARGET}`);
  if (m.misconception?.held && !m.misconception.fixed) out.push("the child held the set misconception and did not fix it");
  return out;
}
