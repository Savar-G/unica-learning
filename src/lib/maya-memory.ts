import { learningKey, measureLearning, methodEvidence, retentionLabels, type SkillOutcomes } from "./maya-outcomes";
import { concept } from "./maya-concept";
import { formatInZone, type FamilyZone } from "@/lib/family-time";
import { requestCue, type Intent, type Move, type Observation, type Request, type Teaching } from "@/lib/maya-observation";
import type { QuestionPackage } from "@/lib/question-package";

export type Channel = "chat" | "voice";
export type Evidence = {
  id: string;
  item: string;
  at: number;
  pkg: QuestionPackage;
  channel: Channel | "scan";
  result: "independent" | "assisted" | "revealed" | "wrong" | "unknown";
  turns: Observation[];
  hintStep?: string;
  review?: { sheet: string; snapshot: string } | { unit: string; skill: string; step: number; curriculum: { key: string; version: string } };
  sequence?: number;
};
export type MemorySource = {
  revision: number;
  preference: Request | "auto";
  styles: string[];
  assessment: { code: string; correct: number; total: number }[];
  evidence: Evidence[];
};

const DAY = 86400000;
const intentName: Record<Intent, string> = {
  trade: "why the tens change after a trade", carry: "where the carry goes", check: "how to check the answer",
  start: "where to start", repeat: "to hear the question again", why: "why a step works", help: "for another explanation",
};
const actions: Record<Move, string> = {
  picture: "a drawing", example: "an easier example", small: "a smaller calculation", explain: "a verbal explanation",
};
const itemKey = (p: QuestionPackage) => p.ref.source === "workbook" ? [p.ref.workbookId, p.ref.page, p.ref.question].join("/") : null;

export function memoryTarget(pkg: QuestionPackage, channel: Channel) {
  return { key: concept(pkg)?.signature ?? null, standard: pkg.skill.standard, item: itemKey(pkg), channel };
}

function history(source: MemorySource, now: number) {
  return source.evidence.filter(row => Number.isFinite(row.at) && row.at <= now).sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
}

function repeated<T extends string>(pairs: [string, T][]) {
  const first = pairs[0];
  return first && pairs.some(([item, key]) => item !== first[0] && key === first[1]) ? first[1] : null;
}

function strategy(rows: Evidence[], channel: Channel, outcomes: SkillOutcomes | undefined, focus?: string) {
  const opportunities = 3;
  const stats = new Map<string, { move: Move; wins: number; tried: number; lastWin: number; items: Set<string> }>();
  for (const row of rows) {
    if (row.channel !== channel) continue;
    for (const t of row.turns.toReversed()) {
      if (!t.move || (focus && t.step !== focus) || t.result === "unknown") continue;
      const key = [t.move, t.step, t.help].join("/");
      const s = stats.get(key) ?? { move: t.move, wins: 0, tried: 0, lastWin: 0, items: new Set<string>() };
      if (s.items.has(row.item) || s.tried >= opportunities) continue;
      s.items.add(row.item);
      s.tried++;
      if (t.result === "progress" && row.result !== "revealed") {
        s.wins++;
        s.lastWin = Math.max(s.lastWin, row.at);
      }
      stats.set(key, s);
    }
  }
  const methods = [...stats].map(([key, stat]) => {
    const match = outcomes?.methods.find(m => m.channel === channel && [m.move, m.step, m.help].join("/") === key);
    const delayed = match && methodEvidence(match);
    return { ...stat, delayed };
  });
  const preferred = methods.filter(m => !m.delayed?.avoid && m.tried - m.wins < 2 && (m.delayed?.promote || m.wins >= 2))
    .sort((a, b) => Number(!!b.delayed?.promote) - Number(!!a.delayed?.promote) ||
      (b.delayed?.lastWin ?? 0) - (a.delayed?.lastWin ?? 0) || b.lastWin - a.lastWin || b.wins / b.tried - a.wins / a.tried)[0];
  const reconsider = methods.some(m => m.delayed?.avoid || m.tried - m.wins >= 2);
  return { preferred, reconsider };
}

function summarizeConcept(rows: Evidence[], title: string, outcomes?: SkillOutcomes) {
  const seen = new Set<string>();
  const calculations = new Set<string>();
  const independent: Evidence[] = [];
  let lastNeed: Evidence | undefined;
  let resolvedAt = -Infinity;
  const independentDays = new Set<number>();
  for (const row of rows.toReversed()) {
    const needsHelp = ["assisted", "wrong", "revealed"].includes(row.result) || row.turns.some(t => t.check === "wrong" || t.result === "more" || t.intent === "help");
    const calculation = JSON.stringify(row.pkg.operation);
    if (needsHelp) {
      lastNeed = row;
      independentDays.clear();
    } else if (row.result === "independent" && !seen.has(row.item) && !calculations.has(calculation)) {
      independent.push(row);
      if (!lastNeed || row.at > lastNeed.at) independentDays.add(Math.floor(row.at / DAY));
      if (independentDays.size >= 2) resolvedAt = row.at;
    }
    seen.add(row.item);
    calculations.add(calculation);
  }
  const fresh = independent.filter(r => r.at > (lastNeed?.at ?? -Infinity));
  const retired = independentDays.size >= 2;
  const questions = rows.filter(r => r.at > resolvedAt).flatMap(r => r.turns.toReversed().flatMap(t => t.intent && t.intent !== "repeat" ? [{ item: r.item, ...t }] : []));
  const recentMiss = lastNeed?.turns.findLast(t => t.check === "wrong" || t.result === "more");
  const focus = recentMiss?.step ?? questions[0]?.step ?? lastNeed?.hintStep;
  const step = rows[0].pkg.steps.find(t => t.id === focus);
  const column = step?.kind === "subtract-column" || step?.kind === "add-column" ? step : null;
  const strength = repeated(rows.flatMap(row => row.turns.flatMap(t =>
    t.check === "right" && t.help === "independent" && t.step !== "result" ? [[row.item, t.step] as [string, string]] : [])));
  const strongStep = rows[0].pkg.steps.find(t => t.id === strength);
  const strongPlace = strongStep?.kind === "subtract-column" || strongStep?.kind === "add-column" ? strongStep.place : null;
  const intent = repeated(questions.flatMap(q => q.intent && q.step === focus ? [[q.item, q.intent]] : []));
  const recurring = !retired && intent ? intent === "trade" && column?.place !== "tens" ? "why a trade is needed" : intentName[intent] : null;
  const methods = { chat: strategy(rows, "chat", outcomes, focus), voice: strategy(rows, "voice", outcomes, focus) };
  const active = retired ? undefined : lastNeed;
  const practice = fresh.length || !active ? null :
    column && (recentMiss || questions.length) ? `The ${column.place} step needed attention.` : "This took some extra practice.";
  const next = fresh.length ? "Let the child try first, then check the next step." :
    active?.result === "revealed" ? "Ask for one small step before showing any work." :
    intent === "trade" && column?.kind === "subtract-column" && column.lent ? `Ask what changed in the ${column.place} after the trade.` :
    intent === "carry" ? "Ask where the extra amount belongs." :
    intent === "check" ? "Ask how to check the work before offering more help." :
    active && column ? `Check the ${column.place} step before moving on.` :
    active ? "Check one small step and wait for the child." : "Ask where to begin.";
  return { title, rows, focus, outcomes, active, independent, strongPlace, practice, fresh, retired, recurring, next, methods };
}

export function summarize(source: MemorySource, now: number, target?: QuestionPackage) {
  const chronological = source.evidence.filter(r => r.sequence !== undefined).sort((a, b) => a.sequence! - b.sequence!);
  const gap = chronological.findIndex((r, i) => r.sequence !== i + 1);
  const complete = chronological.length ? chronological.slice(0, gap < 0 ? undefined : gap) : source.evidence;
  const scores = new Map(measureLearning(complete, now).map(g => [g.key, g]));
  const groups = new Map<string, { title: string; rows: Evidence[] }>();
  const focus = target && learningKey(target);
  for (const row of history(source, now)) {
    const key = learningKey(row.pkg);
    if (!key || (target && key !== focus)) continue;
    const group = groups.get(key) ?? { title: concept(row.pkg)!.title, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups].map(([key, group]) => ({ key, ...summarizeConcept(group.rows, group.title, scores.get(key)) }));
}

function followUpNote(group?: SkillOutcomes) {
  if (!group) return null;
  const interval = group.retention.findLastIndex(check => check.total > 0);
  const timing = interval === 2 ? "90 days or later" : interval >= 0 ? `${retentionLabels[interval]} after a lesson` : "after a lesson";
  const score = interval >= 0 ? group.retention[interval] : group.followUp;
  if (!score.total) return null;
  if (score.total === 1) {
    const work = score.right ? "your child got the answer right without recorded help" : "your child still needed practice";
    return `On a similar question ${timing}, ${work}.`;
  }
  return `On similar questions ${timing}, your child solved ${score.right} of ${score.total} without recorded help.`;
}

export function insightFor(s: ReturnType<typeof summarize>[number], zone: FamilyZone) {
  const n = s.independent.length;
  const chat = s.methods.chat.preferred, voice = s.methods.voice.preferred;
  const useChat = (chat?.lastWin ?? 0) >= (voice?.lastWin ?? 0);
  const method = useChat ? chat : voice;
  const channel = useChat ? "chat" : "voice sessions";
  return {
    title: s.title,
    lastPractice: formatInZone(s.rows[0].at, zone, { month: "long", day: "numeric", year: "numeric" }),
    strength: n ? `Solved ${n} ${n === 1 ? "question" : "questions"} independently.` :
      s.strongPlace ? `Worked out the ${s.strongPlace} step independently on multiple questions.` : null,
    practice: s.practice,
    question: s.recurring && !s.fresh.length ? `Asked several times ${s.recurring}.` : null,
    later: followUpNote(s.outcomes),
    method: method && method.wins ? `In ${channel}, ${actions[method.move]} was followed by a correct step ${method.wins} out of ${method.tried} times.` : null,
    next: s.next,
  };
}

export function memoryFor(source: MemorySource, pkg: QuestionPackage, channel: Channel, now: number): Teaching {
  const s = summarize(source, now, pkg)[0];
  const requests = history(source, now).filter(row => row.channel === channel)
    .flatMap(r => r.turns.toReversed().flatMap(t => t.request ? [[r.item, t.request] as [string, Request]] : []));
  const preference = source.preference !== "auto" ? source.preference : repeated(requests);
  const cues: string[] = [];
  if (s) {
    const same = s.rows.find(r => r.item === itemKey(pkg));
    if (same) {
      const last = same.turns.findLast(t => t.check === "right" && t.help !== "answer_given");
      const place = pkg.steps.find(st => st.id === last?.step);
      const where = place && (place.kind === "add-column" || place.kind === "subtract-column") ? ` after the ${place.place} step` : "";
      cues.push(`Same problem. Check where to resume${where}.`);
    } else if (s.fresh.length) cues.push(`Previously solved independently. ${s.next}`);
    else if (s.active || s.recurring) cues.push(s.next);
    if (!same && s.strongPlace && !s.fresh.length && s.focus !== s.strongPlace) cues.push(`Let them lead the ${s.strongPlace} step.`);
    if (!s.fresh.length && s.recurring) cues.push(`Previously asked ${s.recurring} several times. Check first.`);
    const { preferred, reconsider } = s.methods[channel];
    if (!s.fresh.length && !preference) {
      if (preferred) cues.push(`If needed, try ${actions[preferred.move]}.`);
      else if (reconsider) cues.push("If help is needed, try a different explanation.");
    }
    if (!s.retired && repeated(s.rows.filter(r => r.turns.some(t => t.borrow)).map(r => [r.item, "borrow"]))) cues.push('They use "borrow".');
  } else {
    const base = source.assessment.find(a => a.code === pkg.skill.standard && a.total >= 3);
    if (base && base.correct === base.total) cues.push("Let the child try first. Check this specific skill.");
    else if (base && base.correct * 2 < base.total) cues.push("Check the starting step before choosing a hint.");
  }
  if (preference) cues.push(requestCue[preference]);
  else if (!s?.methods[channel].preferred && !s?.methods[channel].reconsider && !s?.fresh.length && s?.active?.result !== "revealed") {
    if (source.styles.includes("pictures")) cues.push(requestCue.picture);
    else if (source.styles.includes("worked")) cues.push(requestCue.example);
  }
  return { revision: source.revision, turns: [], ...(s?.focus && !s.retired ? { focus: s.focus } : {}), ...(cues.length ? { cue: cues.join(" ") } : {}) };
}
