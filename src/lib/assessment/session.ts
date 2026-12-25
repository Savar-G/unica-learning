import { ADAPTIVE_BREAK_AFTER, ADAPTIVE_SECOND_BREAK_AFTER, assessmentQuestionsOnly, scoreStoredAdaptivePlacement, adaptiveEvidence, adaptiveQuestions, adaptiveTop, LEVEL_EVIDENCE_MINIMUM } from "./adaptive";
import {
  QUESTION_TIME_CAP_MS,
  UNKNOWN_RESPONSE,
  REPORTED_STRAND,
  ROUTE_DOWN_BELOW_PERCENT,
  ROUTE_UP_PERCENT,
  STAGE3_DOWN_BELOW_PERCENT,
  STAGE3_UP_PERCENT,
  STRAND_MINIMUM_QUESTIONS,
  WORKING_LEVEL_PERCENT,
  atLeast,
  bandFor,
} from "./constants";
import { levelCertainty, strandCertainty, strandStatus, workingLevelOf } from "./certainty";
import type { AreaAnswer } from "./area-level";
import { ALL_TEMPLATES, bankFor, difficultyOf } from "./bank";
import { downLevel, stage3Level, startLevel, upLevel } from "./grades";
import { factsResult, type FactsSession } from "./facts";
import { flagsFor, type HelpAnswer } from "./flags";
import { leftOutOfScore, paceOf, takeYourTime } from "./rushing";
import { rngFor } from "./rng";
import { fillTemplate, levelFor, sameQuestion, scoredAgainst } from "./question-template";
export { fillTemplate, fromRemovedRound, levelFor, sameQuestion, scoredAgainst } from "./question-template";
import type {
  AdaptiveTest,
  Answer,
  AssignedBlocks,
  ChildProfile,
  Level,
  LevelResult,
  Placement,
  PublicQuestion,
  Question,
  QuestionSession,
  ReportedStrand,
  Route,
  Session,
  Stage3Direction,
  Stage3Route,
  StrandResult,
  StoredTest,
  Template,
  TestStep,
} from "./types";

export function toPublicQuestion(q: Question): PublicQuestion {
  const { id, level, strand, format, whiteboard, prompt, readAloud, choices, say, figure } = q;
  const publicSay = say && format === "choice"
    ? Object.fromEntries([...(choices ?? [])].sort().filter((choice) => Object.hasOwn(say, choice)).map((choice) => [choice, say[choice]]))
    : undefined;
  return { id, level, strand, format, whiteboard, showWork: q.showWork === true, prompt, readAloud, choices, ...(publicSay ? { say: publicSay } : {}), ...(figure ? { figure } : {}) };
}

export interface SessionOptions {
  bank?: readonly Template[];
}

function buildStage(
  bank: readonly Template[],
  profile: ChildProfile,
  strands: readonly ReportedStrand[],
  level: Level,
  count: number,
  seed: number,
  label: string,
  seen: Set<string>,
  previous: readonly Question[] = [],
  fallDown = false,
): Question[] {
  if (scoredAgainst(profile.province) === "BC") {
    return buildBcStage(bank, profile, strands, level, count, seed, label, seen, previous, fallDown);
  }
  const rng = rngFor(seed, `stage:${label}`);
  const pools = strands
    .map((strand) => ({
      strand,
      templates: rng.shuffle(bank.filter((t) => REPORTED_STRAND[t.strand] === strand && levelFor(t, profile.province) === level)),
    }))
    .filter((p) => p.templates.length > 0);
  if (pools.length === 0) {
    throw new Error(`The question bank has no level ${level} questions for grade ${profile.grade} (${strands.join(", ")})`);
  }

  const used = new Map<ReportedStrand, number>();
  const questions: Question[] = [];
  for (let i = 0; i < count; i++) {
    const pool = pools[i % pools.length];
    const n = used.get(pool.strand) ?? 0;
    used.set(pool.strand, n + 1);
    const template = pool.templates[n % pool.templates.length];
    let q = fillTemplate(template, seed, profile.province, `${label}-${i}`);
    for (let retry = 1; seen.has(sameQuestion(q)) && retry < 20; retry++) {
      q = { ...fillTemplate(template, seed, profile.province, `${label}-${i}.${retry}`), id: `${label}-${i}` };
    }
    seen.add(sameQuestion(q));
    questions.push(q);
  }
  return questions;
}

function buildBcStage(
  bank: readonly Template[], profile: ChildProfile, strands: readonly ReportedStrand[],
  level: Level, count: number, seed: number, label: string, seen: Set<string>, previous: readonly Question[],
  fallDown = false,
): Question[] {
  const rng = rngFor(seed, `stage:${label}`);
  const used = new Set(previous.map((q) => q.templateId));
  const byId = new Map(bank.map((t) => [t.id, t]));
  const standardUses = new Map<string, number>();
  const key = (t: Template) => `${REPORTED_STRAND[t.strand]}:${t.standard}`;
  for (const q of previous) {
    const t = byId.get(q.templateId);
    if (t) standardUses.set(key(t), (standardUses.get(key(t)) ?? 0) + 1);
  }
  const poolAt = (strand: ReportedStrand, at: Level) =>
    rng.shuffle(bank.filter((t) => REPORTED_STRAND[t.strand] === strand && levelFor(t, profile.province) === at));
  const pools = strands.map((strand) => ({ strand, templates: poolAt(strand, level) })).filter((p) => p.templates.length > 0);
  if (!pools.length) throw new Error(`The question bank has no level ${level} questions for grade ${profile.grade} (${strands.join(", ")})`);
  const lower = new Map<string, Template[]>();
  const unusedFor = (pool: (typeof pools)[number]): Template[] => {
    const here = pool.templates.filter((t) => !used.has(t.id));
    if (here.length || !fallDown) return here;
    for (let at = level - 1; at >= 0; at--) {
      const id = `${pool.strand}:${at}`;
      if (!lower.has(id)) lower.set(id, poolAt(pool.strand, at as Level));
      const below = lower.get(id)!.filter((t) => !used.has(t.id));
      if (below.length) return below;
    }
    return [];
  };
  const questions: Question[] = [];
  for (let i = 0; i < count; i++) {
    const pool = pools[i % pools.length];
    const available = unusedFor(pool);
    const least = Math.min(...available.map((t) => standardUses.get(key(t)) ?? 0));
    const template = available.find((t) => (standardUses.get(key(t)) ?? 0) === least);
    if (!template) throw new Error(`The BC question bank has too few unused templates at level ${level} for ${pool.strand}`);
    used.add(template.id);
    standardUses.set(key(template), least + 1);
    const id = `${label}-${i}`;
    let q = fillTemplate(template, seed, profile.province, id);
    for (let retry = 1; seen.has(sameQuestion(q)) && retry < 20; retry++) {
      q = { ...fillTemplate(template, seed, profile.province, `${id}.${retry}`), id };
    }
    seen.add(sameQuestion(q));
    questions.push(q);
  }
  return questions;
}

function withStrandMinimum(
  bank: readonly Template[], profile: ChildProfile, strands: readonly ReportedStrand[],
  stage1: readonly Question[], form: Question[], route: Route, seed: number,
): Question[] {
  const top = startLevel(profile.grade);
  const questions = [...stage1, ...form];
  const counts = new Map(strands.map((strand) => [strand, questions.filter((q) => q.level <= top && REPORTED_STRAND[q.strand] === strand).length]));
  const seen = new Set(questions.map(sameQuestion));
  const result = [...form];
  for (const strand of strands) {
    const missing = Math.max(0, STRAND_MINIMUM_QUESTIONS - counts.get(strand)!);
    if (!missing) continue;
    const used = new Set([...stage1, ...result].map((q) => q.templateId));
    const pools = new Map<Level, Set<string>>();
    for (const template of bank) {
      const level = levelFor(template, profile.province);
      if (REPORTED_STRAND[template.strand] !== strand || level > top || used.has(template.id)) continue;
      const pool = pools.get(level) ?? new Set<string>();
      pool.add(template.id);
      pools.set(level, pool);
    }
    const level = route === "up" ? top
      : [...pools.keys()].sort((a, b) => a - b).find((level) => pools.get(level)!.size >= missing);
    if (level === undefined) throw new Error(`The BC question bank has too few unused templates at or below grade ${top} for ${strand}`);
    const added = buildStage(bank, profile, [strand], level, missing, seed, `${route}-${strand}`, seen, [...stage1, ...result]);
    for (const q of added) {
      if (route === "up") result.push(q);
      else {
        const index = result.findLastIndex((old) => counts.get(REPORTED_STRAND[old.strand])! > STRAND_MINIMUM_QUESTIONS);
        if (index < 0) throw new Error("The routed form has no slot for the strand minimum");
        const replaced = REPORTED_STRAND[result[index].strand];
        counts.set(replaced, counts.get(replaced)! - 1);
        result[index] = q;
      }
      counts.set(strand, counts.get(strand)! + 1);
    }
  }
  return result;
}

const countSuited = (questions: readonly Question[]) => questions.filter((q) => q.whiteboard).length;

function markShownWork(questions: Question[], count: number, seed: number, label: string): Question[] {
  const rng = rngFor(seed, `work:${label}`);
  const order = [
    ...rng.shuffle(questions.filter((q) => q.whiteboard)),
    ...rng.shuffle(questions.filter((q) => !q.whiteboard && q.format === "number")),
    ...rng.shuffle(questions.filter((q) => !q.whiteboard && q.format !== "number")),
  ];
  const chosen = new Set(order.slice(0, count).map((q) => q.id));
  return questions.map((q) => ({ ...q, showWork: chosen.has(q.id) }));
}

function shownWorkInStage1(total: number, stage1: readonly Question[], forms: readonly (readonly Question[])[]): number {
  const suitedInStage1 = countSuited(stage1);
  const suitedInForms = Math.min(...forms.map(countSuited));
  let count = Math.ceil(total / 2);
  if (count > suitedInStage1) count = Math.max(suitedInStage1, total - suitedInForms);
  else if (total - count > suitedInForms) count = Math.min(suitedInStage1, total - suitedInForms);
  return Math.min(Math.max(count, 0), total, stage1.length);
}

const DIFFICULTY_RANK = { easy: 0, medium: 1, hard: 2 } as const;

const easyToHard = (questions: readonly Question[], label: string): Question[] =>
  questions
    .map((q, i) => ({ q, i, rank: DIFFICULTY_RANK[difficultyOf(q.templateId)] }))
    .sort((a, b) => a.q.level - b.q.level || a.rank - b.rank || a.i - b.i)
    .map(({ q }, i) => ({ ...q, id: `${label}-${i}` }));

function stage3Form(
  bank: readonly Template[], profile: ChildProfile, direction: Stage3Direction, seed: number, seen: Set<string>, previous: readonly Question[],
): Question[] {
  const level = stage3Level(profile.grade, direction);
  if (level === null) return [];
  const band = bandFor(profile.grade);
  try {
    return buildStage(bank, profile, band.strands, level, band.stage3, seed, `s3${direction}`, new Set(seen), previous);
  } catch {
    return [];
  }
}

export function createSession(profile: ChildProfile, seed: number, options: SessionOptions = {}): Session {
  if (!Number.isInteger(seed)) throw new Error("The seed must be a whole number");
  const bank = options.bank ?? bankFor(profile.grade);
  const band = bandFor(profile.grade);
  const start = startLevel(profile.grade);
  const seen = new Set<string>();
  const stage1 = buildStage(bank, profile, band.strands, start, band.stage1, seed, "s1", seen);
  const rest = band.length - band.stage1;
  const stage2Form = (route: Route, level: Level) => {
    const fallDown = level === start && upLevel(profile.grade) === start;
    const form = buildStage(bank, profile, band.strands, level, rest, seed, route, new Set(seen), stage1, fallDown);
    return scoredAgainst(profile.province) === "BC"
      ? withStrandMinimum(bank, profile, band.strands, stage1, form, route, seed)
      : form;
  };
  const stage2 = { up: stage2Form("up", upLevel(profile.grade)), stay: stage2Form("stay", start), down: stage2Form("down", downLevel(profile.grade)) };

  const inStage1 = shownWorkInStage1(band.whiteboardRequired, stage1, Object.values(stage2));
  const mark = (route: Route) => easyToHard(markShownWork(stage2[route], band.whiteboardRequired - inStage1, seed, route), route);
  const third = (direction: Stage3Direction) =>
    easyToHard(stage3Form(options.bank ?? ALL_TEMPLATES, profile, direction, seed, new Set([...stage1, ...stage2[direction]].map(sameQuestion)), [...stage1, ...stage2[direction]]), `s3${direction}`);
  return {
    profile,
    seed,
    stage1: easyToHard(markShownWork(stage1, inStage1, seed, "s1"), "s1"),
    stage2: { up: mark("up"), stay: mark("stay"), down: mark("down") },
    stage3: { up: third("up"), down: third("down") },
    route: null,
    stage3Route: null,
    answers: [],
  };
}

const thirdStage = (test: StoredTest<AssignedBlocks>, stage3Route: Stage3Route | null | undefined): Question[] =>
  stage3Route === "up" || stage3Route === "down" ? test.stage3?.[stage3Route] ?? [] : [];

export const givenQuestions = (test: StoredTest<AssignedBlocks>, route: Route | null, stage3Route?: Stage3Route | null): Question[] =>
  test.adaptive ? adaptiveQuestions(test.adaptive) : route ? [...test.stage1, ...test.stage2[route], ...thirdStage(test, stage3Route)] : test.stage1;

export const everyQuestion = (test: StoredTest): Question[] => test.adaptive ? test.adaptive.pool : [
  ...test.stage1, ...test.stage2.up, ...test.stage2.stay, ...test.stage2.down, ...(test.stage3?.up ?? []), ...(test.stage3?.down ?? []),
];

const questionsOnRoute = (session: QuestionSession): Question[] => givenQuestions(session, session.route, session.stage3Route);

export function stage3Due(session: QuestionSession): boolean {
  const { route } = session;
  if (!route || route === "stay" || session.stage3Route != null || !session.stage3?.[route]?.length) return false;
  return session.answers.length >= session.stage1.length + session.stage2[route].length;
}

export function nextQuestion(session: QuestionSession): Question | null {
  return questionsOnRoute(session)[session.answers.length] ?? null;
}

export const allAnswered = (session: QuestionSession): boolean => session.adaptive ? adaptiveAnsweredAll(session.adaptive, session.answers.length) : session.route !== null && session.answers.length >= questionsOnRoute(session).length;

export const adaptiveAnsweredAll = (adaptive: AssignedBlocks, answered: number): boolean => adaptive.complete && answered >= adaptiveQuestions(adaptive).length;

const MINUS = /[−–]/g;
const NUMBER = /^[-+]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?$/;
function asNumber(text: string): number | null {
  const clean = text.replace(MINUS, "-").replace(/\s/g, "");
  return /\d/.test(clean) && NUMBER.test(clean) ? Number(clean.replace(/,/g, "")) : null;
}

function isSameAnswer(q: Question, a: string, b: string): boolean {
  if (q.format === "number") {
    const [x, y] = [asNumber(a), asNumber(b)];
    return x !== null && y !== null && Math.abs(x - y) < 1e-9;
  }
  return a.trim() === b.trim();
}

function routeFor(correct: number, total: number): Route {
  if (atLeast(correct, total, ROUTE_UP_PERCENT)) return "up";
  if (atLeast(correct, total, ROUTE_DOWN_BELOW_PERCENT)) return "stay";
  return "down";
}

export interface Submission {
  questionId: string;
  response: string;
  timeMs: number;
}

function marked(q: Question, response: string, timeMs: number): Answer {
  if (!Number.isFinite(timeMs) || timeMs < 0) throw new Error("timeMs must be a time in milliseconds");
  const correct = response !== UNKNOWN_RESPONSE && isSameAnswer(q, response, q.answer);
  const misconception = correct || response === UNKNOWN_RESPONSE ? null : (q.wrong.find((w) => isSameAnswer(q, response, w.value))?.misconception ?? null);
  return {
    questionId: q.id,
    response,
    timeMs,
    correct,
    misconception: misconception === "compensation-direction" ? "compensation-dir" : misconception,
  };
}

export function submitAnswer<A extends AssignedBlocks>(session: Session<A>, submission: Submission): Session<A> {
  const q = nextQuestion(session);
  if (!q) throw new Error("No question takes an answer now: the test is complete, or stage 1 waits on its lock");
  if (submission.questionId !== q.id) throw new Error(`Expected an answer to ${q.id}, got ${submission.questionId}`);
  return { ...session, answers: [...session.answers, marked(q, submission.response, submission.timeMs)] };
}

export function lockStage1<A extends AssignedBlocks>(session: Session<A>): Session<A> {
  if (session.route) throw new Error("Stage 1 is already locked");
  if (session.answers.length < session.stage1.length) throw new Error("Stage 1 locks only once every stage 1 question is answered");
  const stage1 = session.answers.slice(0, session.stage1.length);
  return { ...session, route: routeFor(stage1.filter((a) => a.correct).length, stage1.length) };
}

function stage3RouteFor(session: Session): Stage3Route {
  const { route, profile, stage1, stage2, answers } = session;
  if (route !== "up" && route !== "down") return "none";
  const level = route === "up" ? upLevel(profile.grade) : downLevel(profile.grade);
  const scored = stage2[route].flatMap((q, i) => (q.level === level ? [answers[stage1.length + i]] : []));
  if (!scored.length) return "none";
  const correct = scored.filter((a) => a.correct).length;
  const goesOn = route === "up"
    ? atLeast(correct, scored.length, STAGE3_UP_PERCENT)
    : !atLeast(correct, scored.length, STAGE3_DOWN_BELOW_PERCENT);
  return goesOn ? route : "none";
}

export function lockStage2(session: Session): Session {
  if (!stage3Due(session)) throw new Error("Stage 2 locks only when every stage 2 question is answered and it has no lock record");
  return { ...session, stage3Route: stage3RouteFor(session) };
}

export type SectionName = "stage1" | "stage2" | "stage3" | `block-${number}`;

export interface SectionAnswer {
  position: number;
  question: Question;
  answer: Answer;
}

export interface OpenSection {
  name: SectionName;
  first: number;
  end: number;
  answered: SectionAnswer[];
}

export function openSection(session: QuestionSession): OpenSection {
  const questions = questionsOnRoute(session);
  if (session.adaptive) {
    const index = session.adaptive.locked;
    const first = session.adaptive.blocks.slice(0, index).reduce((n,b) => n + b.questions.length, 0);
    const end = first + (session.adaptive.blocks[index]?.questions.length ?? 0);
    return { name: `block-${index + 1}`, first, end, answered: session.answers.slice(first,end).map((answer,i) => ({ position: first+i, question: questions[first+i], answer })) };
  }
  const third = thirdStage(session, session.stage3Route).length;
  const [name, first, end]: [SectionName, number, number] = !session.route
    ? ["stage1", 0, session.stage1.length]
    : third
      ? ["stage3", questions.length - third, questions.length]
      : ["stage2", session.stage1.length, questions.length];
  const answered = session.answers.slice(first, end).map((answer, i) => ({ position: first + i, question: questions[first + i], answer }));
  return { name, first, end, answered };
}

export function changeAnswer(session: Session, change: Submission): Session {
  const at = openSection(session).answered.find((a) => a.question.id === change.questionId);
  if (!at) throw new Error(`${change.questionId} is not an answered question of the open section`);
  if (!Number.isFinite(change.timeMs) || change.timeMs < 0) throw new Error("timeMs must be a time in milliseconds");
  const answer = marked(at.question, change.response, Math.min(at.answer.timeMs + change.timeMs, QUESTION_TIME_CAP_MS));
  return { ...session, answers: session.answers.map((a, i) => (i === at.position ? answer : a)) };
}

export function storedTest(session: Session): StoredTest {
  const { profile, seed, stage1, stage2, stage3, adaptive } = session;
  return { profile, seed, stage1, stage2, ...(stage3 && { stage3 }), ...(adaptive && { adaptive }) };
}

export function restoreSession<A extends AssignedBlocks = AdaptiveTest>(stored: StoredTest<A>, submissions: readonly Submission[], route: Route | null = null, stage3Route: Stage3Route | null = null): Session<A> {
  if (stored.adaptive) {
    const questions = adaptiveQuestions(stored.adaptive);
    if (submissions.length > questions.length) throw new Error("Answers exceed stored blocks");
    const answers = submissions.map((s,i) => {
      if (s.questionId !== questions[i].id) throw new Error("Answer does not fit stored block");
      return marked(questions[i], s.response, s.timeMs);
    });
    return { ...stored, route: "stay", answers };
  }
  const { profile, seed, stage1, stage2, stage3 } = stored;
  let session: Session<A> = { profile, seed, stage1, stage2, ...(stage3 && { stage3 }), route: null, stage3Route, answers: [] };
  for (const [i, { questionId, response, timeMs }] of submissions.entries()) {
    if (i === session.stage1.length) session = route ? { ...session, route } : lockStage1(session);
    session = submitAnswer(session, { questionId, response, timeMs });
  }
  if (route && !session.route) {
    if (session.answers.length < session.stage1.length) throw new Error("A stored route needs every stage 1 answer");
    session = { ...session, route };
  }
  return session;
}

export function testLength(test: StoredTest<AssignedBlocks>, route: Route | null, stage3Route?: Stage3Route | null): number {
  if (test.adaptive) return adaptiveQuestions(test.adaptive).length;
  return route ? givenQuestions(test, route, stage3Route).length : bandFor(test.profile.grade).length;
}

export function testStep(session: QuestionSession): TestStep {
  if (session.adaptive) {
    const a = session.adaptive;
    const total = adaptiveQuestions(a).length;
    if (a.complete) return { status: "complete", total, sufficientEvidence: a.sufficientEvidence };
    const section = openSection(session);
    const breakAfter = ADAPTIVE_BREAK_AFTER;
    if (session.answers.length === total) return { status: "check", section: section.name, numbers: section.answered.map(x => x.position + 1), total, breakAfter };
    return { status: "question", question: toPublicQuestion(nextQuestion(session)!), number: session.answers.length + 1, total, breakAfter, ...(a.version === 2 && { secondBreakAfter: ADAPTIVE_SECOND_BREAK_AFTER }), takeYourTime: takeYourTime(session.answers), block: { number: a.locked + 1, first: section.first + 1, end: section.end } };
  }
  const breakAfter = session.stage1.length;
  const main = session.route
    ? testLength(session, session.route, session.stage3Route)
    : breakAfter + Math.max(...Object.values(session.stage2).map((form) => form.length));
  const total = main;
  if (!session.route && session.answers.length === breakAfter) {
    return { status: "check", section: "stage1", numbers: Array.from({ length: breakAfter }, (_, i) => i + 1), total, breakAfter };
  }
  if (stage3Due(session)) {
    const first = breakAfter + 1;
    return { status: "check", section: "stage2", numbers: Array.from({ length: session.answers.length - breakAfter }, (_, i) => first + i), total, breakAfter };
  }
  const q = nextQuestion(session);
  if (!q) return { status: "complete", total };
  const number = session.answers.length + 1;
  const third = thirdStage(session, session.stage3Route).length;
  return {
    status: "question",
    question: toPublicQuestion(q),
    number,
    total,
    breakAfter,
    takeYourTime: takeYourTime(session.answers),
    ...(third > 0 ? { stage3After: total - third } : {}),
  };
}

function scoredPart(session: Session) {
  const questions = questionsOnRoute(session);
  const done = session.answers.length >= questions.length && (!session.adaptive || (session.adaptive.complete && session.adaptive.sufficientEvidence));
  if (!session.route || !done) throw new Error(`The test is not complete: ${session.answers.length} of ${questions.length} answered`);
  const count = session.adaptive ? assessmentQuestionsOnly(session.adaptive) : questions.length;
  return { questions: questions.slice(0, count), answers: session.answers.slice(0, count), route: session.route };
}

export function testAreaAnswers(session: Session): AreaAnswer[] {
  const { questions, answers } = scoredPart(session);
  const out = leftOutOfScore(answers);
  return questions.flatMap((q, i) => (out[i] ? [] : [{ area: REPORTED_STRAND[q.strand], level: q.level, correct: answers[i].correct }]));
}

export function finish(session: Session, facts: FactsSession | null = null, help: HelpAnswer | null = null): Placement {
  const { questions, answers: mainAnswers, route } = scoredPart(session);
  const marked = questions.map((q, i) => ({ q, correct: mainAnswers[i].correct }));
  const tally = (items: typeof marked) => ({ correct: items.filter((m) => m.correct).length, total: items.length });
  const out = leftOutOfScore(mainAnswers);
  const scored = marked.filter((_, i) => !out[i]);

  const levels: LevelResult[] = [...new Set(marked.map((m) => m.q.level))]
    .sort((a, b) => a - b)
    .map((level) => ({ level, ...tally(scored.filter((m) => m.q.level === level)) }));
  const current = session.adaptive?.version === 2 ? scoreStoredAdaptivePlacement(session) : null;
  const workingLevel = current ? current.level : session.adaptive ? adaptiveEvidence(session).level : workingLevelOf(levels);
  const placementLevels = session.adaptive ? levels.filter(l => l.total >= LEVEL_EVIDENCE_MINIMUM) : levels;

  const atOrBelowGrade = scored.filter((m) => m.q.level <= session.profile.grade);
  const strands: StrandResult[] = bandFor(session.profile.grade)
    .strands.map((strand) => ({ strand, ...tally(atOrBelowGrade.filter((m) => REPORTED_STRAND[m.q.strand] === strand)) }))
    .filter((s) => s.total > 0)
    .map((s) => ({ ...s, status: strandStatus(s.correct, s.total), certainty: strandCertainty(s.correct, s.total) }));

  return {
    grade: session.profile.grade,
    province: session.profile.province,
    scoredAgainst: scoredAgainst(session.profile.province),
    workingLevel,
    ...(current && { adaptiveVersion: 2, mastered: current.outcome === "placed" && current.passed }),
    ...(session.adaptive?.workbookStart && { workbookStart: session.adaptive.workbookStart }),
    confidence: (current ? current.outcome === "placed" && current.passed : placementLevels.some((l) => atLeast(l.correct, l.total, WORKING_LEVEL_PERCENT))) ? "normal" : "low",
    levelCertainty: current ? (current.outcome === "placed" && current.clear ? "clear" : "early-sign") : levelCertainty(placementLevels),
    atCeiling: session.adaptive ? workingLevel === adaptiveTop(session.adaptive) : session.route === "up" && workingLevel === (session.stage3Route === "up" ? stage3Level(session.profile.grade, "up") : upLevel(session.profile.grade)),
    route,
    ...(session.stage3Route && { stage3Route: session.stage3Route }),
    stage1: tally(marked.slice(0, session.adaptive?.blocks[0].questions.length ?? session.stage1.length)),
    levels,
    strands,
    facts: facts ? factsResult(facts) : null,
    flags: flagsFor(mainAnswers, help),
    pace: paceOf(mainAnswers),
  };
}
