import { RESUME_HOURS, type Attempt, type HelpAnswer, type Placement, type Route, type Stage3Route, type StoredTest, type Submission } from "@/lib/assessment";
import type { FactsTest } from "@/lib/assessment";
import { StoreError, type AttemptChild, type AttemptStore, type NewAnswer } from "@/lib/test-attempt";
import type { FactsStore, NewFactAnswer } from "@/lib/test-attempt";
import type { QuestionShown, ShownStore } from "@/lib/test-attempt";
import type { ContextStore } from "@/lib/test-attempt";
import type { TestDevice } from "@/lib/test-context";
import { strokesPath, workPath } from "@/lib/work-payload";

export type MemoryAnswer = Submission & Partial<NewAnswer>;
export type MemoryTest = Attempt & {
  parentId: string;
  childId: string;
  seed: number;
  test: StoredTest;
  answers: MemoryAnswer[];
  route?: Route | null;
  stage3Route?: Stage3Route | null;
  placement?: Placement | null;
  help?: HelpAnswer | null;
} & MemoryContext;
export interface MemoryContext {
  device?: TestDevice | null;
  breakStartedAt?: number | null;
  breakEndedAt?: number | null;
  breakSkipped?: boolean | null;
  breakMs?: number | null;
}
export type MemoryChild = AttemptChild & { parentId: string };
export interface MemoryFacts {
  assessmentId: string;
  startedAt: number;
  test: FactsTest;
  answers: NewFactAnswer[];
}

export type MemoryShown = QuestionShown & { assessmentId: string };

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const sameAnswers = (stored: readonly Submission[], answers: readonly Submission[]) =>
  stored.length === answers.length && stored.every((a, i) => a.questionId === answers[i].questionId && a.response === answers[i].response && a.timeMs === answers[i].timeMs);

const attemptOf = ({ id, status, startedAt, lastAnswerAt, resumeUntil, completedAt }: MemoryTest): Attempt =>
  ({ id, status, startedAt, lastAnswerAt, resumeUntil, completedAt });

export function memoryAttemptStore({ children: kids = [], tests: initial = [] }: { children?: MemoryChild[]; tests?: MemoryTest[] } = {}) {
  const children = kids.map((c) => ({ ...c }));
  const tests = initial.map((t) => ({ ...t, answers: [...t.answers] }));
  let next = tests.length;
  const drawings = new Map<string, Uint8Array>();
  let drawn = 0;
  const strokes = new Map<string, string>();
  const fail: Partial<Record<keyof AttemptStore, Error>> = {};
  const begin = async (operation: keyof AttemptStore) => {
    await tick();
    if (fail[operation]) throw fail[operation];
  };

  const facts: MemoryFacts[] = [];
  const factsOps: FactsStore = {
    async factsOwner(parent, id) {
      await begin("factsOwner");
      const row = tests.find((t) => t.id === id && t.parentId === parent);
      return row ? { attempt: attemptOf(row), profile: structuredClone(row.test.profile), seed: row.test.seed } : null;
    },
    async loadFacts(id) {
      await begin("loadFacts");
      const row = facts.find((f) => f.assessmentId === id);
      if (!row) return null;
      const answers = [...row.answers].sort((x, y) => x.position - y.position).map(({ factId, response, atMs, browserMs }) => ({ factId, response, atMs, browserMs }));
      return { startedAt: row.startedAt, test: row.test, answers };
    },
    async insertFacts(id, { startedAt, test }) {
      await begin("insertFacts");
      if (!tests.some((t) => t.id === id)) throw new Error("assessment_facts: no such test");
      if (facts.some((f) => f.assessmentId === id)) return "taken";
      facts.push({ assessmentId: id, startedAt, test, answers: [] });
      return "stored";
    },
    async insertFactAnswer(id, answer) {
      await begin("insertFactAnswer");
      const row = facts.find((f) => f.assessmentId === id);
      if (!row) throw new Error("fact_answers: the test has no facts section");
      if (row.answers.some((a) => a.position === answer.position)) return "taken";
      row.answers.push({ ...answer });
      return "stored";
    },
  };

  const shows: MemoryShown[] = [];
  const showsOps: ShownStore = {
    async recordShown(id, shown) {
      await begin("recordShown");
      if (!tests.some((t) => t.id === id)) throw new Error("question_shows: no such test");
      if (shows.some((s) => s.assessmentId === id && s.position === shown.position)) return;
      shows.push({ assessmentId: id, ...shown });
    },
    async shownAt(id, position) {
      await begin("shownAt");
      const row = shows.find((s) => s.assessmentId === id && s.position === position);
      return row ? { position: row.position, questionId: row.questionId, at: row.at } : null;
    },
  };

  const openTest = (id: string) => tests.find((t) => t.id === id && t.status === "in_progress");
  const contextOps: ContextStore = {
    async recordDevice(id, device) {
      await begin("recordDevice");
      const row = openTest(id);
      if (row && !row.device) row.device = { ...device };
    },
    async startBreak(id, at) {
      await begin("startBreak");
      const row = openTest(id);
      if (row && row.resumeUntil >= at && row.breakStartedAt == null) row.breakStartedAt = at;
    },
    async endBreak(id, { at, skipped, lengthMs }) {
      await begin("endBreak");
      const row = tests.find((t) => t.id === id && (t.status === "in_progress" || t.status === "completed") && t.resumeUntil >= at);
      if (!row || row.breakEndedAt != null) return;
      Object.assign(row, { breakStartedAt: row.breakStartedAt ?? at - lengthMs, breakEndedAt: at, breakSkipped: skipped, breakMs: lengthMs });
    },
  };

  const store: AttemptStore = {
    ...factsOps,
    ...showsOps,
    ...contextOps,
    async child(parent, childId) {
      await begin("child");
      const row = children.find((c) => c.id === childId && c.parentId === parent);
      return row ? { id: row.id, grade: row.grade, province: row.province } : null;
    },
    async attempts(parent, childId) {
      await begin("attempts");
      return tests
        .filter((t) => t.parentId === parent && (childId === undefined || t.childId === childId))
        .map((t) => ({ ...attemptOf(t), childId: t.childId, seed: t.seed, ...(t.status === "completed" && t.placement?.pace?.unreliable ? { unreliable: true } : {}) }));
    },
    loadQuestions: (parent, id) => store.load(parent, id),
    async load(parent, id) {
      await begin("load");
      const row = tests.find((t) => t.id === id && t.parentId === parent);
      if (!row) return null;
      const answers = row.answers.map(({ questionId, response, timeMs }) => ({ questionId, response, timeMs }));
      return {
        attempt: attemptOf(row),
        test: structuredClone(row.test),
        answers,
        ...(row.breakStartedAt != null && { break: { startedAt: row.breakStartedAt, ended: row.breakEndedAt != null } }),
        help: row.help ?? null,
        route: row.route ?? null,
        stage3Route: row.stage3Route ?? null,
      };
    },
    async expire(id, now) {
      await begin("expire");
      const row = tests.find((t) => t.id === id && t.status === "in_progress"
        && (t.resumeUntil < now || t.test.adaptive?.complete === true && t.test.adaptive.sufficientEvidence === false));
      if (row) row.status = "expired";
    },
    async openAnswerWindow(id, now, until) {
      await begin("openAnswerWindow");
      const row = tests.find((t) => t.id === id && t.status === "in_progress" && t.resumeUntil >= now);
      if (row) row.resumeUntil = until;
      return row !== undefined;
    },
    async recordAnswerTime(id, at) {
      await begin("recordAnswerTime");
      const row = tests.find((t) => t.id === id && (t.lastAnswerAt === null || t.lastAnswerAt < at));
      if (row) row.lastAnswerAt = at;
    },
    async undoAnswerWindow(id, until, previous) {
      await begin("undoAnswerWindow");
      const row = tests.find((t) => t.id === id && t.resumeUntil === until);
      if (row) row.resumeUntil = previous;
    },
    async storeDrawing(parent, id, questionId, png) {
      await begin("storeDrawing");
      const path = workPath(parent, id, questionId, String(++drawn));
      drawings.set(path, png);
      return path;
    },
    async removeDrawing(path) {
      await begin("removeDrawing");
      drawings.delete(path);
    },
    async storeStrokes(parent, id, questionId, json) {
      await begin("storeStrokes");
      const path = strokesPath(parent, id, questionId, String(++drawn));
      strokes.set(path, json);
      return path;
    },
    async removeStrokes(path) {
      await begin("removeStrokes");
      strokes.delete(path);
    },
    async insertAnswer(id, answer) {
      await begin("insertAnswer");
      const row = tests.find((t) => t.id === id);
      if (!row) throw new StoreError("answer save failed", "no such test");
      if (answer.position < row.answers.length) return "taken";
      row.answers.push({ ...answer });
      return "stored";
    },
    async answerEvents(id, position) {
      await begin("answerEvents");
      return structuredClone(tests.find((t) => t.id === id)?.answers[position]?.timeline?.events ?? null);
    },
    async answerWork(id, positions) {
      await begin("answerWork");
      const answers = tests.find((t) => t.id === id)?.answers ?? [];
      return positions.filter((p) => answers[p]).map((position) => {
        const { workPath = null, workText = null, strokesPath = null } = answers[position];
        return { position, workPath, workText, strokesPath, strokes: (strokesPath && strokes.get(strokesPath)) ?? null };
      });
    },
    async changeAnswer(id, { position, answeredAt, events, work, ...marked }, unansweredFrom) {
      await begin("changeAnswer");
      const row = tests.find((t) => t.id === id);
      if (!row || row.status !== "in_progress") return "closed";
      if (row.test.adaptive) {
        const locked = row.test.adaptive.blocks.slice(0, row.test.adaptive.locked).reduce((n,b) => n + b.questions.length, 0);
        if (position < locked) return "closed";
      }
      if (position < row.test.stage1.length && row.route != null) return "closed";
      if (row.stage3Route != null && position < row.test.stage1.length + row.test.stage2[row.route!].length) return "closed";
      const old = row.answers[position];
      if (row.answers.length > unansweredFrom || !old || old.questionId !== marked.questionId) return "closed";
      const timeline = { shownAt: old.timeline?.shownAt ?? null, answeredAt, events: structuredClone(events) };
      const { strokesPath: oldStrokes, ...kept } = old;
      const drawing = work && !work.keepDrawing;
      row.answers[position] = {
        ...(drawing ? kept : old),
        ...marked,
        timeline,
        ...(work && { workText: work.workText }),
        ...(drawing && { workPath: work.workPath, ...(work.strokesPath ? { strokesPath: work.strokesPath } : {}) }),
      };
      return { workPath: old.workPath ?? null, strokesPath: oldStrokes ?? null };
    },
    async lockStage1(id, { route, answers }) {
      await begin("lockStage1");
      const row = tests.find((t) => t.id === id && t.status === "in_progress");
      if (!row) return "closed";
      if (row.route != null) return row.route;
      const stored = row.answers.slice(0, row.test.stage1.length);
      const same = stored.length === answers.length && stored.every((a, i) => a.questionId === answers[i].questionId && a.response === answers[i].response);
      if (!same) return "changed";
      row.route = route;
      return route;
    },
    async lockStage2(id, { stage3Route, answers, resumeUntil }) {
      await begin("lockStage2");
      const row = tests.find((t) => t.id === id && t.status === "in_progress");
      if (!row) return "closed";
      if (row.stage3Route != null) return row.stage3Route;
      const same = row.answers.length === answers.length && row.answers.every((a, i) => a.questionId === answers[i].questionId && a.response === answers[i].response);
      if (!same) return "changed";
      row.stage3Route = stage3Route;
      if (stage3Route !== "none") row.resumeUntil = resumeUntil;
      return stage3Route;
    },
    async lockBlock(id, { expected, adaptive, answers, resumeUntil }) {
      await begin("lockBlock");
      const row = tests.find(t => t.id === id && t.status === "in_progress");
      if (!row?.test.adaptive) return "closed";
      if (row.test.adaptive.locked !== expected) return "changed";
      if (row.test.adaptive.complete) return "closed";
      if (!sameAnswers(row.answers, answers)) return "changed";
      if (adaptive.version !== row.test.adaptive.version || adaptive.locked !== expected + 1 || JSON.stringify(adaptive.pool) !== JSON.stringify(row.test.adaptive.pool)) {
        throw new Error("Invalid assessment block transition");
      }
      row.test.adaptive = structuredClone(adaptive);
      row.lastAnswerAt = Math.max(row.lastAnswerAt ?? -Infinity, resumeUntil - RESUME_HOURS * 60 * 60_000);
      row.resumeUntil = Math.max(row.resumeUntil, resumeUntil);
      return "stored";
    },
    async complete(id, { at, placement, help, answers }) {
      await begin("complete");
      const row = tests.find((t) => t.id === id && t.status === "in_progress");
      if (!row) return "changed";
      if (!sameAnswers(row.answers, answers)) return "changed";
      Object.assign(row, { status: "completed", completedAt: at, route: placement.route, placement, help });
      return "done";
    },
    async create(parent, child, { attempt, seed, test }) {
      await begin("create");
      if (tests.some((t) => t.childId === child.id && t.status === "in_progress")) return "taken";
      const id = `a${++next}`;
      tests.push({ ...attempt, id, parentId: parent, childId: child.id, seed, test, answers: [] });
      return { id };
    },
  };
  return { store, children, tests, drawings, strokes, facts, shows, fail };
}
