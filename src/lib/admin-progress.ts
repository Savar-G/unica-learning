import { ADAPTIVE_BREAK_AFTER, FACTS_SECONDS, type Route, type Stage3Route } from "@/lib/assessment";
import type { AssessmentStatus } from "@/lib/test-api";

export interface ProgressInput {
  status: AssessmentStatus;
  route: Route | null;
  stage3Route?: Stage3Route | null;
  blocks?: { lengths: number[]; locked: number; complete: boolean };
  lengths: { stage1: number; up: number; stay: number; down: number; stage3Up?: number; stage3Down?: number };
  answered: number;
  nextPrompt: string | null;
  lastShown: { position: number; at: string } | null;
  startedAt: string;
  lastAnswerAt: string | null;
  completedAt: string | null;
  resumeUntil: string;
  breakStartedAt: string | null;
  breakEndedAt: string | null;
  factsStartedAt: string | null;
  factsAnswered: number;
  factsTried: number;
  factsDrawn: number;
}

export type ProgressPhase =
  | "question"
  | "check"
  | "break"
  | "facts"
  | "finished"
  | "closed";

export type ProgressPart = `Part ${number}`;

export interface TestProgress {
  phase: ProgressPhase;
  text: string;
  short: string;
  answered: number;
  total: number;
  part1: number;
  part3: number;
  current: { number: number; part: ProgressPart; prompt: string | null } | null;
  since: string;
  sinceText: string;
  lastActivityAt: string;
  facts: { answered: number; done: boolean } | null;
  open: boolean;
}

export interface ProgressSnapshot { now: string; tests: Record<string, TestProgress> }

export function progressSnapshot(inputs: ReadonlyMap<string, ProgressInput>, now: Date): ProgressSnapshot {
  const tests: Record<string, TestProgress> = {};
  for (const [id, input] of inputs) tests[id] = testProgress(input, now.getTime());
  return { now: now.toISOString(), tests };
}

const ms = (iso: string | null) => (iso ? Date.parse(iso) : -Infinity);
const newest = (...times: (string | null)[]) => times.reduce<string | null>((a, b) => (b && ms(b) > ms(a) ? b : a), null);

export function testProgress(t: ProgressInput, now: number): TestProgress {
  const { lengths: l } = t;
  const part1 = t.blocks ? ADAPTIVE_BREAK_AFTER : l.stage1;
  const part3 = t.stage3Route === "up" ? l.stage3Up ?? 0 : t.stage3Route === "down" ? l.stage3Down ?? 0 : 0;
  const total = t.blocks ? t.blocks.lengths.reduce((n,x) => n+x, 0) : part1 + (t.route ? l[t.route] : Math.max(l.up, l.stay, l.down)) + part3;
  const n = Math.min(t.answered, total);
  const legacy = !t.blocks && !t.route && t.answered > part1;
  const allDone = t.blocks ? t.blocks.complete : t.route ? t.answered >= total : legacy && t.answered >= part1 + Math.min(l.up, l.stay, l.down);
  const factsEnd = t.factsStartedAt ? ms(t.factsStartedAt) + FACTS_SECONDS * 1000 : null;
  const factsEarly = t.factsDrawn > 0 && t.factsTried >= t.factsDrawn;
  const factsDone = factsEnd !== null && (factsEarly || now >= factsEnd);
  const facts = factsEnd === null ? null : { answered: t.factsAnswered, done: factsDone };
  const lastActivityAt = newest(t.startedAt, t.lastAnswerAt, t.lastShown?.at ?? null, t.breakStartedAt, t.breakEndedAt, t.factsStartedAt, t.completedAt)!;

  const next = n < total && (t.blocks || n < part1 || t.route || legacy) ? {
    number: n + 1,
    part: (t.blocks ? `Part ${t.blocks.locked + 1}` : n < part1 ? "Part 1" : n < total - part3 ? "Part 2" : "Part 3") as ProgressPart,
    prompt: t.nextPrompt,
  } : null;
  const of = (number: number) => `${number} of ${total}`;
  const shownNow = t.lastShown?.position === n ? t.lastShown.at : null;
  const lastAnswer = { since: t.lastAnswerAt ?? t.startedAt, sinceText: t.lastAnswerAt ? "last answer" : "started" };
  const base = { answered: n, total, part1, part3, facts, lastActivityAt, current: null, open: true };
  const onQuestion = (): TestProgress => ({
    ...base, phase: "question", current: next, text: `Next question: ${of(n + 1)}`, short: `Next: Q ${of(n + 1)}`,
    ...(shownNow ? { since: shownNow, sinceText: "shown" } : lastAnswer),
  });

  if (t.status === "completed") return { ...base, open: false, phase: "finished", text: `Finished: ${n} of ${total} answered`, short: "Finished", since: t.completedAt ?? lastActivityAt, sinceText: "finished" };
  if (t.status === "expired" || (now >= ms(t.resumeUntil) && !allDone)) {
    return {
      ...base, open: false, phase: "closed", current: next, since: t.resumeUntil, sinceText: "closed",
      text: next ? `Stopped before question ${of(n + 1)}` : "Stopped", short: next ? `Stopped before Q ${n + 1}` : "Stopped",
    };
  }

  if (t.blocks && n === total) return { ...base, phase: "check", text: t.blocks.complete ? "On the last step" : `Checking the Part ${t.blocks.locked + 1} answers`, short: t.blocks.complete ? "Finishing" : `Checking Part ${t.blocks.locked + 1}`, ...lastAnswer };
  if (t.blocks && n !== ADAPTIVE_BREAK_AFTER) return onQuestion();
  if (n < part1) return onQuestion();
  if (!t.blocks && !t.route && !legacy) return { ...base, phase: "check", text: "Checking the Part 1 answers", short: "Checking Part 1", ...lastAnswer };
  if (n === part1 && !shownNow) {
    if (factsEnd !== null && !factsDone) return { ...base, phase: "facts", text: `Doing the quick facts: ${t.factsAnswered} answered`, short: "Quick facts", since: t.factsStartedAt!, sinceText: "started" };
    if (factsEnd !== null) {
      return { ...base, phase: "facts", current: next, text: `Quick facts done (${t.factsAnswered} answered). Next question: ${of(n + 1)}`, short: `Facts done, next Q ${n + 1}`, ...(now >= factsEnd ? { since: new Date(factsEnd).toISOString(), sinceText: "facts ended" } : { since: t.factsStartedAt!, sinceText: "facts started" }) };
    }
    if (t.breakStartedAt && !t.breakEndedAt) return { ...base, phase: "break", text: "On the halfway break", short: "On the break", since: t.breakStartedAt, sinceText: "break started" };
    if (t.breakEndedAt) return { ...base, phase: "facts", text: "On the quick facts start screen", short: "Quick facts next", since: t.breakEndedAt, sinceText: "break ended" };
    return { ...base, phase: "break", text: "At the halfway break", short: "Halfway", ...lastAnswer };
  }
  if (n < total) return onQuestion();
  return { ...base, phase: "check", text: `Checking the ${part3 ? "Part 3" : "Part 2"} answers, or on the last step`, short: "Checking or finishing", ...lastAnswer };
}
