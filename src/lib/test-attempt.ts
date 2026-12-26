import { ATTEMPT_MOVES, createAdaptiveSession, lockAdaptiveBlock, UNKNOWN_RESPONSE, type AdaptiveTest } from "@/lib/assessment";
import { next as nextStatus } from "@/lib/state-machine";
import {
  allAnswered,
  attemptState,
  breakDue,
  changeAnswer as remark,
  decideStart,
  finish,
  lockStage1,
  lockStage2,
  nextQuestion,
  openSection,
  recordAnswer,
  restoreSession,
  stage3Due,
  startAttempt,
  startState,
  storedTest,
  submitAnswer,
  testStep,
  toPublicQuestion,
  workProblem,
  type Answer,
  type AssignedBlocks,
  type Attempt,
  type ChildProfile,
  type OpenSection,
  type Grade,
  type HelpAnswer,
  type Placement,
  type Province,
  type QuestionSession,
  type Route,
  type Stage3Route,
  type Session,
  type StartState,
  type StoredTest,
  type Submission,
  type TestStep,
} from "@/lib/assessment";
import { FACTS_SECONDS, createFacts, factsStep, restoreFacts, storedFacts, submitFact, type FactAnswer, type FactsSession, type FactsStep, type FactsTest, type FactSubmission } from "@/lib/assessment";
import { ANSWER_MAX, QUESTION_TIME_CAP_MS } from "@/lib/test-api";
import { mergeEvents, type AnswerEvents } from "@/lib/answer-events";
import { readStrokes, type StoredWork, type StrokeRecording } from "@/lib/strokes";
import type { BreakRecord, BreakResume, TestDevice } from "@/lib/test-context";

export interface AttemptChild {
  id: string;
  grade: Grade;
  province: Province;
  workbookPlacement?: true;
}

export type StoredAttempt = Attempt & { childId: string; seed: number };

export interface LoadedAttempt<A extends AssignedBlocks = AdaptiveTest> {
  attempt: Attempt;
  test: StoredTest<A>;
  answers: Submission[];
  break?: BreakResume;
  help?: HelpAnswer | null;
  route?: Route | null;
  stage3Route?: Stage3Route | null;
}

export interface NewAttempt {
  attempt: Attempt;
  seed: number;
  test: StoredTest;
}

export interface NewAnswer extends Answer {
  position: number;
  templateId: string;
  values: Record<string, number>;
  workRequired: boolean;
  workPath: string | null;
  workText: string | null;
  strokesPath?: string;
  timeline: AnswerTimeline;
}

export interface ChangedAnswer extends Answer {
  position: number;
  answeredAt: number;
  events: AnswerEvents | null;
  work?: { workPath: string | null; workText: string | null; strokesPath: string | null; keepDrawing?: boolean };
}

export interface ReplacedWork {
  workPath: string | null;
  strokesPath: string | null;
}

export interface AnswerWorkRow {
  position: number;
  workPath: string | null;
  workText: string | null;
  strokesPath: string | null;
  strokes: string | null;
}

export interface AnswerTimeline {
  shownAt: number | null;
  answeredAt: number;
  events: AnswerEvents | null;
}

type LoadAttempt<A extends AssignedBlocks> = (parent: string, id: string) => Promise<LoadedAttempt<A> | null>;

export interface AttemptStore extends FactsStore, ShownStore, ContextStore {
  lockBlock(id: string, lock: { expected: number; adaptive: AdaptiveTest; answers: readonly Submission[]; resumeUntil: number }): Promise<"stored" | "changed" | "closed">;
  child(parent: string, childId: string): Promise<AttemptChild | null>;
  attempts(parent: string, childId?: string): Promise<StoredAttempt[]>;
  load: LoadAttempt<AdaptiveTest>;
  loadQuestions: LoadAttempt<AssignedBlocks>;
  expire(id: string, now: number): Promise<void>;
  openAnswerWindow(id: string, now: number, until: number): Promise<boolean>;
  recordAnswerTime(id: string, at: number): Promise<void>;
  undoAnswerWindow(id: string, until: number, previous: number): Promise<void>;
  storeDrawing(parent: string, id: string, questionId: string, png: Uint8Array): Promise<string>;
  removeDrawing(path: string): Promise<void>;
  storeStrokes(parent: string, id: string, questionId: string, json: string): Promise<string>;
  removeStrokes(path: string): Promise<void>;
  insertAnswer(id: string, answer: NewAnswer): Promise<"stored" | "taken">;
  answerEvents(id: string, position: number): Promise<AnswerEvents | null>;
  answerWork(id: string, positions: readonly number[]): Promise<AnswerWorkRow[]>;
  changeAnswer(id: string, change: ChangedAnswer, unansweredFrom: number): Promise<ReplacedWork | "closed">;
  lockStage1(id: string, lock: { route: Route; answers: readonly Pick<Submission, "questionId" | "response">[] }): Promise<Route | "changed" | "closed">;
  lockStage2(id: string, lock: { stage3Route: Stage3Route; answers: readonly Pick<Submission, "questionId" | "response">[]; resumeUntil: number }): Promise<Stage3Route | "changed" | "closed">;
  complete(id: string, finished: { at: number; placement: Placement; help: HelpAnswer | null; answers: readonly Submission[] }): Promise<"done" | "changed">;
  create(parent: string, child: AttemptChild, test: NewAttempt): Promise<{ id: string } | "taken">;
}

export class StoreError extends Error {
  constructor(readonly what: string, readonly detail: string) {
    super(`${what}: ${detail}`);
    this.name = "StoreError";
  }
}

export type Refusal =
  | { ok: false; error: "not_found" }
  | { ok: false; error: "expired" }
  | { ok: false; error: "conflict"; step?: TestStep }
  | { ok: false; error: "invalid"; message?: string }
  | { ok: false; error: "typing_off" }
  | { ok: false; error: "work_too_big"; message: string }
  | { ok: false; error: "incomplete" }
  | { ok: false; error: "not_ready" }
  | { ok: false; error: "signup_paused" }
  | { ok: false; error: "busy" }
  | { ok: false; error: "retake_closed"; opensAt: number }
  | { ok: false; error: "use_v2" }
  | StoreFailed;

type StoreFailed = { ok: false; error: "store_failed"; unreadable?: true };

const messageOf = (e: unknown) => (e instanceof Error ? e.message : e);

function storeFailed(e: unknown): StoreFailed {
  if (e instanceof StoreError) console.error(`[test] ${e.what}`, e.detail);
  else console.error("[test]", messageOf(e));
  return { ok: false, error: "store_failed" };
}

export type StartOutcome = { ok: true; id: string; resumed: boolean } | Refusal;

const ROUNDS = 3;

export async function startTest(
  store: AttemptStore,
  parent: string,
  childId: string,
  now: number,
  { restart, newSeed, refuseNew }: { restart: boolean; newSeed: () => number; refuseNew?: (child: AttemptChild) => Promise<"use_v2" | "signup_paused" | null> },
): Promise<StartOutcome> {
  let child: AttemptChild | null;
  try {
    child = await store.child(parent, childId);
  } catch (e) {
    return storeFailed(e);
  }
  if (!child) return { ok: false, error: "not_found" };
  try {
    return await startFor(store, parent, child, now, { restart, newSeed, refuseNew });
  } catch (e) {
    console.error("[test] start failed", messageOf(e));
    return { ok: false, error: "store_failed" };
  }
}

async function startFor(
  store: AttemptStore,
  parent: string,
  child: AttemptChild,
  now: number,
  { restart, newSeed, refuseNew }: { restart: boolean; newSeed: () => number; refuseNew?: (child: AttemptChild) => Promise<"use_v2" | "signup_paused" | null> },
): Promise<StartOutcome> {
  for (let round = 0; round < ROUNDS; round++) {
    const attempts = await withAnswers(store, parent, child.id);
    const decision = decideStart(attempts, now, { restart });
    if (decision.action === "refuse") return decision.error === "expired" ? { ok: false, error: "expired" } : { ok: false, error: "retake_closed", opensAt: decision.opensAt };
    if (decision.action === "resume") return { ok: true, id: decision.attemptId, resumed: true };
    const newError = await refuseNew?.(child);
    if (newError) return { ok: false, error: newError };
    if (decision.expire) await store.expire(decision.expire, now);
    const used = new Set(attempts.map((a) => a.seed));
    let seed = newSeed();
    while (used.has(seed)) seed = newSeed();
    let session: Session;
    try {
      session = createAdaptiveSession({ grade: child.grade, province: child.province }, seed, undefined, { workbookPlacement: child.workbookPlacement });
    } catch (e) {
      console.error("[test] cannot build a test", child.grade, messageOf(e));
      return { ok: false, error: "not_ready" };
    }
    const created = await store.create(parent, child, { attempt: startAttempt("", now), seed, test: storedTest(session) });
    if (created !== "taken") return { ok: true, id: created.id, resumed: false };
  }
  return { ok: false, error: "busy" };
}

export async function withAnswers(store: AttemptStore, parent: string, childId?: string): Promise<StoredAttempt[]> {
  return (await withReads(store, parent, childId)).attempts;
}

async function withReads(store: AttemptStore, parent: string, childId?: string): Promise<{ attempts: StoredAttempt[]; reads: Map<string, QuestionRead> }> {
  const attempts = await store.attempts(parent, childId);
  const results = await Promise.all(attempts.map((a) => (a.status === "in_progress" ? readTest(store.loadQuestions, parent, a.id) : null)));
  const reads = new Map<string, QuestionRead>();
  const withAll = attempts.map((a, i) => {
    const read = results[i];
    if (!read) return a;
    if (!read.ok) throw new Error("open test read failed");
    reads.set(a.id, read);
    return { ...a, answeredAll: read.attempt.answeredAll, ...(read.attempt.insufficientEvidence ? { insufficientEvidence: true } : {}) };
  });
  return { attempts: withAll, reads };
}

export async function startStates(store: AttemptStore, parent: string, now: number, childId?: string): Promise<Map<string, StartState> | null> {
  let loaded: Awaited<ReturnType<typeof withReads>>;
  try {
    loaded = await withReads(store, parent, childId);
  } catch (e) {
    console.error("[test]", messageOf(e));
    return null;
  }
  const byChild = new Map<string, Attempt[]>();
  for (const a of loaded.attempts) byChild.set(a.childId, [...(byChild.get(a.childId) ?? []), a]);
  return new Map([...byChild].map(([id, list]): [string, StartState] => {
    const state = startState(list, now);
    if (state.kind === "resume") return [id, { ...state, afterBreak: loaded.reads.get(state.attemptId)?.session.route != null }];
    if (state.kind !== "finish") return [id, state];
    const read = loaded.reads.get(state.attemptId);
    return [id, read && stepOf(read).status === "check" ? { ...state, checkGrid: true } : state];
  }));
}

export const stateFor = (states: Map<string, StartState>, childId: string): StartState => states.get(childId) ?? { kind: "start", retake: false };

export type RetakeState = { kind: "open"; resume: boolean } | { kind: "opens"; at: number };

export async function retakeState(store: AttemptStore, parent: string, childId: string, now: number): Promise<RetakeState | null> {
  let attempts: StoredAttempt[];
  try {
    attempts = await withAnswers(store, parent, childId);
  } catch (e) {
    console.error("[test]", messageOf(e));
    return null;
  }
  const state = startState(attempts, now);
  if (state.kind === "wait") return { kind: "opens", at: state.opensAt };
  return { kind: "open", resume: state.kind === "resume" || state.kind === "finish" };
}

export type StepOutcome = { ok: true; step: TestStep; break?: BreakResume } | Refusal;

export async function nextStep(store: AttemptStore, parent: string, id: string, now: number): Promise<StepOutcome> {
  const open = await openTest(store, parent, id, now, store.loadQuestions);
  if (!open.ok) return open;
  const step = await sendStep(store, id, open);
  await shown(store, id, open.session, step, now);
  return { ok: true, step, ...(open.break && { break: open.break }) };
}

export interface AnswerWork {
  png: Uint8Array | null;
  text: string;
  strokes?: string | null;
}

export interface AnswerInput {
  questionId: string;
  response: string;
  timeMs: number;
  work: AnswerWork;
  events?: AnswerEvents | null;
}

export async function answerQuestion(store: AttemptStore, parent: string, id: string, input: AnswerInput, now: number): Promise<StepOutcome> {
  const open = await openTest(store, parent, id, now, store.loadQuestions);
  if (!open.ok) return open;
  const { attempt, session } = open;
  const q = nextQuestion(session);
  if (!takesAnswers(open) || !q || input.questionId !== q.id) {
    const step = await sendStep(store, id, open);
    if (takesAnswers(open)) await shown(store, id, session, step, now);
    return { ok: false, error: "conflict", step };
  }
  const response = input.response.trim();
  const valid = response === UNKNOWN_RESPONSE || (q.format === "choice" ? (q.choices ?? []).includes(response) : response.length > 0 && response.length <= ANSWER_MAX);
  if (!valid || !Number.isFinite(input.timeMs) || input.timeMs < 0) return { ok: false, error: "invalid" };
  const problem = workProblem(session, { drawn: input.work.png !== null, text: input.work.text });
  if (problem) return { ok: false, error: problem };
  const next = submitAnswer(session, { questionId: q.id, response, timeMs: Math.min(Math.round(input.timeMs), QUESTION_TIME_CAP_MS) });
  const marked = next.answers.at(-1)!;
  const until = recordAnswer(attempt, now).resumeUntil;
  let opened: boolean;
  let questionShown: QuestionShown | null;
  try {
    [opened, questionShown] = await Promise.all([store.openAnswerWindow(id, now, until), shownOf(store, id, session.answers.length)]);
  } catch (e) {
    console.error("[test]", messageOf(e));
    return { ok: false, error: "store_failed" };
  }
  if (!opened) return freshConflict(store, parent, id, now);
  const failed = async (): Promise<Refusal> => {
    await bestEffort("[test] deadline undo failed", () => store.undoAnswerWindow(id, until, attempt.resumeUntil));
    return { ok: false, error: "store_failed" };
  };

  const strokesUpload = storeStrokes(store, parent, id, q.id, input.work.strokes);
  let workPath: string | null = null;
  if (input.work.png) {
    try {
      workPath = await store.storeDrawing(parent, id, q.id, input.work.png);
    } catch (e) {
      logFailure("[work] upload failed", e);
      await removeStrokes(store, await strokesUpload);
      return failed();
    }
  }
  const strokesPath = await strokesUpload;
  let inserted: "stored" | "taken";
  try {
    inserted = await store.insertAnswer(id, {
      ...marked,
      position: session.answers.length,
      templateId: q.templateId,
      values: q.values,
      workRequired: q.showWork === true,
      workPath,
      workText: input.work.text || null,
      strokesPath,
      timeline: { shownAt: questionShown?.questionId === q.id ? questionShown.at : null, answeredAt: now, events: input.events ?? null },
    });
  } catch (e) {
    await removeDrawing(store, workPath);
    await removeStrokes(store, strokesPath);
    logFailure("[test] answer save failed", e);
    return failed();
  }
  if (inserted === "taken") {
    await removeDrawing(store, workPath);
    await removeStrokes(store, strokesPath);
    return freshConflict(store, parent, id, now);
  }
  const plain = stepOf({ ...open, session: next });
  const [step] = await Promise.all([
    withWork(store, id, { ...open, session: next }, plain),
    bestEffort("[test] answer time save failed", () => store.recordAnswerTime(id, now)),
    shown(store, id, next, plain, now),
  ]);
  return { ok: true, step };
}

export interface ChangeInput extends AnswerInput {
  workChanged: boolean;
}

function changeable(read: QuestionRead): OpenSection | null {
  return takesAnswers(read) && read.session.stage3Route !== "none" && !read.session.adaptive?.complete ? openSection(read.session) : null;
}

export async function changeAnswer(store: AttemptStore, parent: string, id: string, input: ChangeInput, now: number): Promise<StepOutcome> {
  const open = await openTest(store, parent, id, now, store.load);
  if (!open.ok) return open;
  const { attempt, session } = open;
  const section = changeable(open);
  const at = section?.answered.find((a) => a.question.id === input.questionId);
  if (!section || !at) return { ok: false, error: "conflict", step: await sendStep(store, id, open) };
  const q = at.question;
  const response = input.response.trim();
  const valid = response === UNKNOWN_RESPONSE || (q.format === "choice" ? (q.choices ?? []).includes(response) : response.length > 0 && response.length <= ANSWER_MAX);
  if (!valid || !Number.isFinite(input.timeMs) || input.timeMs < 0) return { ok: false, error: "invalid" };
  if (input.workChanged) {
    const problem = workProblem(session, { drawn: input.work.png !== null, text: input.work.text }, q);
    if (problem) return { ok: false, error: problem };
  }
  const next = remark(session, { questionId: q.id, response, timeMs: Math.min(Math.round(input.timeMs), QUESTION_TIME_CAP_MS) });

  const eventsRead = store.answerEvents(id, at.position).then((events) => ({ ok: true as const, events }), (e: unknown) => ({ ok: false as const, e }));
  const until = allAnswered(session) ? null : recordAnswer(attempt, now).resumeUntil;
  const failed = async (): Promise<Refusal> => {
    if (until !== null) await bestEffort("[test] deadline undo failed", () => store.undoAnswerWindow(id, until, attempt.resumeUntil));
    return { ok: false, error: "store_failed" };
  };
  if (until !== null) {
    let opened: boolean;
    try {
      opened = await store.openAnswerWindow(id, now, until);
    } catch (e) {
      await eventsRead;
      console.error("[test]", messageOf(e));
      return { ok: false, error: "store_failed" };
    }
    if (!opened) {
      await eventsRead;
      return freshConflict(store, parent, id, now);
    }
  }
  const stored = await eventsRead;
  if (!stored.ok) {
    logFailure("[test] answer events load failed", stored.e);
    return failed();
  }

  let work: ChangedAnswer["work"];
  if (input.workChanged && !input.work.png && !input.work.strokes) {
    work = { workPath: null, workText: input.work.text || null, strokesPath: null, keepDrawing: true };
  } else if (input.workChanged) {
    const strokesUpload = storeStrokes(store, parent, id, q.id, input.work.png ? input.work.strokes : null);
    let workPath: string | null = null;
    if (input.work.png) {
      try {
        workPath = await store.storeDrawing(parent, id, q.id, input.work.png);
      } catch (e) {
        logFailure("[work] upload failed", e);
        await removeStrokes(store, await strokesUpload);
        return failed();
      }
    }
    work = { workPath, workText: input.work.text || null, strokesPath: (await strokesUpload) ?? null };
  }
  const discard = () => Promise.all([removeDrawing(store, work?.workPath ?? null), removeStrokes(store, work?.strokesPath ?? undefined)]);

  let replaced: ReplacedWork | "closed";
  try {
    replaced = await store.changeAnswer(id, {
      ...next.answers[at.position],
      position: at.position,
      answeredAt: now,
      events: mergeEvents(stored.events, at.answer.timeMs, input.events ?? null),
      ...(work && { work }),
    }, section.end);
  } catch (e) {
    await discard();
    logFailure("[test] answer change failed", e);
    return failed();
  }
  if (replaced === "closed") {
    await discard();
    if (until !== null) await bestEffort("[test] deadline undo failed", () => store.undoAnswerWindow(id, until, attempt.resumeUntil));
    return freshConflict(store, parent, id, now);
  }
  if (work && !work.keepDrawing) {
    const { workPath, strokesPath } = replaced;
    await Promise.all([
      workPath !== work.workPath ? removeDrawing(store, workPath) : null,
      strokesPath !== work.strokesPath ? removeStrokes(store, strokesPath ?? undefined) : null,
    ]);
  }
  const [step] = await Promise.all([
    sendStep(store, id, { ...open, session: next }),
    bestEffort("[test] answer time save failed", () => store.recordAnswerTime(id, now)),
  ]);
  return { ok: true, step };
}

export type CheckSection = "stage1" | "stage2" | "stage3" | `block-${number}`;

export async function doneChecking(store: AttemptStore, parent: string, id: string, section: CheckSection, now: number): Promise<StepOutcome> {
  for (let round = 0; round < ROUNDS; round++) {
    const open = await openTest(store, parent, id, now, store.load);
    if (!open.ok) return open;
    const step = stepOf(open);
    if (open.session.adaptive) {
      const a = open.session.adaptive;
      const requested = /^block-([1-9][0-9]*)$/.exec(section);
      if (!requested) return { ok: false, error: "conflict", step };
      const index = Number(requested[1]);
      if (index <= a.locked) return carryOn(store, id, open, now);
      if (step.status !== "check" || step.section !== section) return { ok: false, error: "conflict", step };
      const next = lockAdaptiveBlock(open.session);
      try {
        const result = await store.lockBlock(id, { expected: a.locked, adaptive: next.adaptive!, answers: open.session.answers, resumeUntil: recordAnswer(open.attempt, now).resumeUntil });
        if (result === "changed") continue;
        if (result === "closed") return freshConflict(store, parent, id, now);
      } catch (e) { return storeFailed(e); }
      return carryOn(store, id, { ...open, session: next }, now);
    }
    if (step.status !== "check" || step.section !== section) {
      if (!passed(open, section)) return { ok: false, error: "conflict", step: await withWork(store, id, open, step) };
      if (section === "stage1" && open.attempt.status === "in_progress" && !allAnswered(open.session)) {
        const opened = await openWindow(store, parent, id, open.attempt, now);
        if (opened !== true) return opened;
      }
      return carryOn(store, id, open, now);
    }
    if (section !== "stage1" && !stage3Due(open.session)) return { ok: true, step: testStep(open.session) };
    const outcome = await (section === "stage1" ? lockFirstStage : lockSecondStage)(store, parent, id, open, now);
    if (outcome !== "changed") return outcome;
  }
  return { ok: false, error: "busy" };
}

function passed({ attempt, session }: ReadTest, section: CheckSection): boolean {
  if (attempt.status === "completed") return true;
  if (section === "stage2") return session.stage3Route != null;
  return section === "stage1" && session.route !== null;
}

async function openWindow(store: AttemptStore, parent: string, id: string, attempt: Attempt, now: number): Promise<true | Refusal> {
  let opened: boolean;
  try {
    opened = await store.openAnswerWindow(id, now, recordAnswer(attempt, now).resumeUntil);
  } catch (e) {
    console.error("[test]", messageOf(e));
    return { ok: false, error: "store_failed" };
  }
  if (!opened) return freshConflict(store, parent, id, now);
  await bestEffort("[test] answer time save failed", () => store.recordAnswerTime(id, now));
  return true;
}

async function lockFirstStage(store: AttemptStore, parent: string, id: string, open: ReadTest, now: number): Promise<StepOutcome | "changed"> {
  const { attempt, session } = open;
  const route = lockStage1(session).route!;
  const opened = await openWindow(store, parent, id, attempt, now);
  if (opened !== true) return opened;
  const answers = session.answers.slice(0, session.stage1.length).map(({ questionId, response }) => ({ questionId, response }));
  let stored: Route | "changed" | "closed";
  try {
    stored = await store.lockStage1(id, { route, answers });
  } catch (e) {
    logFailure("[test] route save failed", e);
    return { ok: false, error: "store_failed" };
  }
  if (stored === "changed") return "changed";
  if (stored === "closed") return freshConflict(store, parent, id, now);
  return carryOn(store, id, { ...open, session: { ...session, route: stored } }, now);
}

async function lockSecondStage(store: AttemptStore, parent: string, id: string, open: ReadTest, now: number): Promise<StepOutcome | "changed"> {
  const { attempt, session } = open;
  const stage3Route = lockStage2(session).stage3Route!;
  const answers = session.answers.map(({ questionId, response }) => ({ questionId, response }));
  let stored: Stage3Route | "changed" | "closed";
  try {
    stored = await store.lockStage2(id, { stage3Route, answers, resumeUntil: recordAnswer(attempt, now).resumeUntil });
  } catch (e) {
    logFailure("[test] stage 2 lock failed", e);
    return { ok: false, error: "store_failed" };
  }
  if (stored === "changed") return "changed";
  if (stored === "closed") return freshConflict(store, parent, id, now);
  if (stored !== "none") await bestEffort("[test] answer time save failed", () => store.recordAnswerTime(id, now));
  return carryOn(store, id, { ...open, session: { ...session, stage3Route: stored } }, now);
}

function logFailure(line: string, e: unknown): void {
  console.error(line, e instanceof StoreError ? e.detail : messageOf(e));
}

const removeDrawing = (store: AttemptStore, path: string | null) =>
  path ? bestEffort("[work] remove failed", () => store.removeDrawing(path)) : Promise.resolve();

async function storeStrokes(store: AttemptStore, parent: string, id: string, questionId: string, json: string | null | undefined): Promise<string | undefined> {
  if (!json) return undefined;
  try {
    return await store.storeStrokes(parent, id, questionId, json);
  } catch (e) {
    logFailure("[strokes] upload failed", e);
    return undefined;
  }
}

const removeStrokes = (store: AttemptStore, path: string | undefined) =>
  path ? bestEffort("[strokes] remove failed", () => store.removeStrokes(path)) : Promise.resolve();

async function bestEffort(line: string, write: () => Promise<void>): Promise<void> {
  try {
    await write();
  } catch (e) {
    logFailure(line, e);
  }
}

async function freshConflict(store: AttemptStore, parent: string, id: string, now: number): Promise<Refusal> {
  const fresh = await openTest(store, parent, id, now, store.load);
  if (!fresh.ok) return fresh;
  const step = await sendStep(store, id, fresh);
  if (takesAnswers(fresh)) await shown(store, id, fresh.session, step, now);
  return { ok: false, error: "conflict", step };
}

type QuestionRead = ReadTest<AssignedBlocks>;

interface ReadTest<A extends AssignedBlocks = AdaptiveTest> {
  ok: true;
  attempt: Attempt;
  session: Session<A>;
  break?: BreakResume;
  help: HelpAnswer | null;
}

async function openTest<A extends AssignedBlocks>(store: AttemptStore, parent: string, id: string, now: number, load: LoadAttempt<A>): Promise<ReadTest<A> | Refusal> {
  const read = await readTest(load, parent, id);
  if (!read.ok || attemptState(read.attempt, now) !== "expired") return read;
  if (nextStatus(ATTEMPT_MOVES, read.attempt.status, "expire")) {
    try {
      await store.expire(id, now);
    } catch (e) {
      console.error("[test]", messageOf(e));
    }
  }
  return { ok: false, error: "expired" };
}

async function readTest<A extends AssignedBlocks>(load: LoadAttempt<A>, parent: string, id: string): Promise<ReadTest<A> | Refusal> {
  let loaded: LoadedAttempt<A> | null;
  try {
    loaded = await load(parent, id);
  } catch (e) {
    return storeFailed(e);
  }
  if (!loaded) return { ok: false, error: "not_found" };
  let session: Session<A>;
  try {
    session = restoreSession(loaded.test, loaded.answers, loaded.route ?? null, loaded.stage3Route ?? null);
  } catch (e) {
    console.error("[test] restore failed", id, messageOf(e));
    return { ok: false, error: "store_failed", unreadable: true };
  }
  return {
    ok: true,
    attempt: { ...loaded.attempt, answeredAll: allAnswered(session),
      ...(session.adaptive?.complete === true && session.adaptive.sufficientEvidence === false ? { insufficientEvidence: true } : {}) },
    session,
    ...(loaded.break && { break: loaded.break }),
    help: loaded.help ?? null,
  };
}

export interface LoadedFacts {
  startedAt: number;
  test: FactsTest;
  answers: FactSubmission[];
}

export interface FactsOwner {
  attempt: Attempt;
  profile: ChildProfile;
  seed: number;
}

export interface FactsStore {
  factsOwner(parent: string, id: string): Promise<FactsOwner | null>;
  loadFacts(id: string): Promise<LoadedFacts | null>;
  insertFacts(id: string, section: { startedAt: number; test: FactsTest }): Promise<"stored" | "taken">;
  insertFactAnswer(id: string, answer: NewFactAnswer): Promise<"stored" | "taken">;
}

export type NewFactAnswer = FactAnswer & { position: number };

export type FactsRefusal =
  | { ok: false; error: "not_found" }
  | { ok: false; error: "conflict"; step?: FactsStep }
  | StoreFailed;

export type FactsOutcome = { ok: true; step: FactsStep } | FactsRefusal;

interface Section {
  startedAt: number;
  session: FactsSession;
}

function factsFailed(e: unknown): StoreFailed {
  if (e instanceof StoreError) console.error(`[facts] ${e.what}`, e.detail);
  else console.error("[facts]", messageOf(e));
  return { ok: false, error: "store_failed" };
}

async function parentTest(store: AttemptStore, parent: string, id: string): Promise<({ ok: true } & FactsOwner) | FactsRefusal> {
  let owner: FactsOwner | null;
  try {
    owner = await store.factsOwner(parent, id);
  } catch (e) {
    console.error("[facts] assessment load failed", e instanceof StoreError ? e.detail : messageOf(e));
    return { ok: false, error: "store_failed" };
  }
  return owner ? { ok: true, ...owner } : { ok: false, error: "not_found" };
}

async function readSection(store: AttemptStore, id: string): Promise<{ ok: true; section: Section | null } | StoreFailed> {
  let loaded: LoadedFacts | null;
  try {
    loaded = await store.loadFacts(id);
  } catch (e) {
    return factsFailed(e);
  }
  if (!loaded) return { ok: true, section: null };
  try {
    return { ok: true, section: { startedAt: loaded.startedAt, session: restoreFacts(loaded.test, loaded.answers) } };
  } catch (e) {
    console.error("[facts] restore failed", id, messageOf(e));
    return { ok: false, error: "store_failed", unreadable: true };
  }
}

const stepAt = ({ startedAt, session }: Section, now: number): FactsStep => factsStep(session, Math.max(0, now - startedAt));

export async function readFacts(store: AttemptStore, parent: string, id: string, now: number): Promise<FactsOutcome> {
  const owner = await parentTest(store, parent, id);
  if (!owner.ok) return owner;
  const read = await readSection(store, id);
  if (!read.ok) return read;
  return { ok: true, step: read.section ? stepAt(read.section, now) : { status: "ready", seconds: FACTS_SECONDS } };
}

export async function startFacts(store: AttemptStore, parent: string, id: string, now: number): Promise<FactsOutcome> {
  const owner = await parentTest(store, parent, id);
  if (!owner.ok) return owner;
  if (owner.attempt.status !== "in_progress") return { ok: false, error: "conflict" };
  const existing = await readSection(store, id);
  if (!existing.ok) return existing;
  if (existing.section) return { ok: true, step: stepAt(existing.section, now) };

  const session = createFacts(owner.profile, owner.seed);
  let inserted: "stored" | "taken";
  try {
    inserted = await store.insertFacts(id, { startedAt: now, test: storedFacts(session) });
  } catch (e) {
    return factsFailed(e);
  }
  if (inserted === "stored") return { ok: true, step: factsStep(session, 0) };
  const raced = await readSection(store, id);
  if (raced.ok && raced.section) return { ok: true, step: stepAt(raced.section, now) };
  console.error("[facts] start failed", "the section another request started cannot be read");
  return { ok: false, error: "store_failed" };
}

export async function answerFact(
  store: AttemptStore,
  parent: string,
  id: string,
  now: number,
  { factId, response, browserMs }: { factId: string; response: string; browserMs?: number | null },
): Promise<FactsOutcome> {
  const owner = await parentTest(store, parent, id);
  if (!owner.ok) return owner;
  if (owner.attempt.status !== "in_progress") return { ok: false, error: "conflict" };
  const read = await readSection(store, id);
  if (!read.ok) return read;
  if (!read.section) return { ok: false, error: "conflict" };
  const { session, startedAt } = read.section;
  const atMs = Math.max(now - startedAt, session.answers.at(-1)?.atMs ?? 0);
  let next: FactsSession;
  try {
    next = submitFact(session, { factId, response, atMs, browserMs });
  } catch {
    return { ok: false, error: "conflict", step: factsStep(session, atMs) };
  }
  const marked = next.answers.at(-1)!;
  let inserted: "stored" | "taken";
  try {
    inserted = await store.insertFactAnswer(id, { ...marked, position: session.answers.length });
  } catch (e) {
    return factsFailed(e);
  }
  if (inserted === "stored") return { ok: true, step: factsStep(next, atMs) };
  const fresh = await readSection(store, id);
  if (fresh.ok && fresh.section) return { ok: false, error: "conflict", step: stepAt(fresh.section, now) };
  console.error("[facts] answer save failed", "the answer another request stored cannot be read");
  return { ok: false, error: "store_failed" };
}

export type HelpInput = HelpAnswer | null | "invalid";

export type FinishOutcome = { ok: true; id: string; finished: "now" } | { ok: true; id: string; finished: "already"; completedAt: number | null } | Refusal;

export async function finishTest(store: AttemptStore, parent: string, id: string, help: HelpInput, now: number): Promise<FinishOutcome> {
  for (let round = 0; round < ROUNDS; round++) {
    const outcome = await finishOnce(store, parent, id, help, now);
    if (outcome !== "changed") return outcome;
  }
  return { ok: false, error: "busy" };
}

async function finishOnce(store: AttemptStore, parent: string, id: string, help: HelpInput, now: number): Promise<FinishOutcome | "changed"> {
  const open = await openTest(store, parent, id, now, store.load);
  if (!open.ok) return open;
  const { attempt, session } = open;
  if (attempt.status === "completed") return { ok: true, id: attempt.id, finished: "already", completedAt: attempt.completedAt };
  if (!nextStatus(ATTEMPT_MOVES, attempt.status, "finish") || testStep(session).status !== "complete" || (session.adaptive && !session.adaptive.sufficientEvidence)) return { ok: false, error: "incomplete" };
  if (help === "invalid") return { ok: false, error: "invalid" };
  const facts = await readSection(store, id);
  if (!facts.ok) return facts;
  const placement = finish(session, facts.section?.session ?? null, help);
  const answers = session.answers.map(({ questionId, response, timeMs }) => ({ questionId, response, timeMs }));
  let completed: "done" | "changed";
  try {
    completed = await store.complete(id, { at: now, placement, help, answers });
  } catch (e) {
    return storeFailed(e);
  }
  return completed === "changed" ? "changed" : { ok: true, id: attempt.id, finished: "now" };
}

export interface QuestionShown {
  position: number;
  questionId: string;
  at: number;
}

export interface ShownStore {
  recordShown(id: string, shown: QuestionShown): Promise<void>;
  shownAt(id: string, position: number): Promise<QuestionShown | null>;
}

async function served(store: AttemptStore, id: string, session: QuestionSession, now: number): Promise<void> {
  const step = testStep(session);
  if (step.status !== "question") return;
  if (breakDue(step)) {
    const facts = await readSection(store, id);
    if (!facts.ok || !facts.section || stepAt(facts.section, now).status !== "done") return;
  }
  await bestEffort("[test] shown time save failed", () => store.recordShown(id, { position: session.answers.length, questionId: step.question.id, at: now }));
}

async function shownOf(store: AttemptStore, id: string, position: number): Promise<QuestionShown | null> {
  try {
    return await store.shownAt(id, position);
  } catch (e) {
    logFailure("[test] shown time load failed", e);
    return null;
  }
}

export interface ContextStore {
  recordDevice(id: string, device: TestDevice): Promise<void>;
  startBreak(id: string, at: number): Promise<void>;
  endBreak(id: string, end: { at: number; skipped: boolean; lengthMs: number }): Promise<void>;
}

export type ContextRefusal =
  | { ok: false; error: "not_found" }
  | { ok: false; error: "conflict" }
  | StoreFailed;

export type ContextOutcome = { ok: true } | ContextRefusal;

const BREAK_MAX_MS = 24 * 60 * 60_000;

export async function recordBreak(store: AttemptStore, parent: string, id: string, record: BreakRecord, now: number): Promise<ContextOutcome> {
  const read = await readTest(store.load, parent, id);
  if (!read.ok) return contextRefusal(read);
  const step = testStep(read.session);
  const pastBreak = step.status === "complete" || (step.status === "check" && step.section !== "stage1") || (step.status === "question" && step.number > step.breakAfter);
  const { attempt } = read;
  const eligible = record.event === "shown"
    ? attempt.status === "in_progress" && breakDue(step)
    : pastBreak && (attempt.status === "in_progress" || (attempt.status === "completed" && step.status === "complete"));
  if (!eligible || now > attempt.resumeUntil) return { ok: false, error: "conflict" };
  if (record.event !== "shown" && (!Number.isFinite(record.lengthMs) || record.lengthMs < 0)) return { ok: false, error: "conflict" };
  try {
    if (record.event === "shown") await store.startBreak(id, now);
    else await store.endBreak(id, { at: now, skipped: record.event === "skipped", lengthMs: Math.min(Math.round(record.lengthMs), BREAK_MAX_MS) });
  } catch (e) {
    return storeFailed(e);
  }
  return { ok: true };
}

export async function recordDevice(store: AttemptStore, parent: string, id: string, device: TestDevice): Promise<ContextOutcome> {
  const read = await readTest(store.load, parent, id);
  if (!read.ok) return contextRefusal(read);
  if (read.attempt.status !== "in_progress") return { ok: false, error: "conflict" };
  try {
    await store.recordDevice(id, device);
  } catch (e) {
    return storeFailed(e);
  }
  return { ok: true };
}

function contextRefusal(refusal: Refusal): ContextRefusal {
  if (refusal.error === "not_found") return refusal;
  return refusal.error === "store_failed" ? refusal : { ok: false, error: "store_failed" };
}

const takesAnswers = ({ attempt }: QuestionRead): boolean => attempt.status === "in_progress";

function stepOf(read: QuestionRead): TestStep {
  const main = testStep(read.session);
  const section = changeable(read);
  const step: TestStep = main.status === "complete" && !read.session.adaptive && section && section.name !== "stage1"
    ? { status: "check", section: section.name, numbers: section.answered.map((a) => a.position + 1), total: main.total, breakAfter: read.session.stage1.length }
    : main;
  if (step.status === "complete") return step;
  const answered = section?.answered ?? [];
  if (!answered.length) return step;
  return { ...step, answered: answered.map((a) => ({ number: a.position + 1, question: toPublicQuestion(a.question), response: a.answer.response })) };
}

const sendStep = async (store: AttemptStore, id: string, read: QuestionRead): Promise<TestStep> => withWork(store, id, read, stepOf(read));

async function withWork(store: AttemptStore, id: string, read: QuestionRead, step: TestStep): Promise<TestStep> {
  if (step.status === "complete" || !step.answered?.length) return step;
  const places = new Map((changeable(read)?.answered ?? []).map((a) => [a.question.id, a.position]));
  let rows: AnswerWorkRow[];
  try {
    rows = await store.answerWork(id, [...places.values()]);
  } catch (e) {
    logFailure("[test] answer work load failed", e);
    return step;
  }
  const byPlace = new Map(rows.map((r) => [r.position, r]));
  return {
    ...step,
    answered: step.answered.map((a) => {
      const work = workOf(byPlace.get(places.get(a.question.id) ?? -1));
      return work ? { ...a, work } : a;
    }),
  };
}

function workOf(row: AnswerWorkRow | undefined): StoredWork | null {
  if (!row) return null;
  let strokes: StrokeRecording | null = null;
  try {
    strokes = row.strokes ? readStrokes(JSON.parse(row.strokes)) : null;
  } catch {
  }
  const text = row.workText ?? "";
  if (!strokes && !text) return null;
  return { ...(strokes && { strokes }), ...(text && { text }) };
}

async function carryOn(store: AttemptStore, id: string, read: ReadTest, now: number): Promise<StepOutcome> {
  const step = await sendStep(store, id, read);
  await shown(store, id, read.session, step, now);
  return { ok: true, step };
}

async function shown(store: AttemptStore, id: string, session: QuestionSession, step: TestStep, now: number): Promise<void> {
  if (step.status === "question") await served(store, id, session, now);
}
