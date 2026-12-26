"use client";

import "./test-base.css";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/ds";
import type { AnsweredQuestion, HelpAnswer, PublicQuestion, TestStep } from "@/lib/assessment";
import { breakDue } from "@/lib/assessment/break-due";
import { UNKNOWN_RESPONSE, UNKNOWN_WAIT_MS } from "@/lib/assessment/constants";
import { LEGACY_TOP_LEVEL } from "@/lib/assessment/grades";
import { spokenChoices } from "@/lib/assessment/read-aloud";
import { ANSWER_MAX, type FinishResult, type StartResult, type StepResult, type TestError, type WorkPayload } from "@/lib/test-api";
import { answerRecorder, mergeEvents, type AnswerEvents } from "@/lib/answer-events";
import { deviceOf, type BreakEvent, type BreakResume, type ContextResult, type TestDevice } from "@/lib/test-context";
import { track } from "@/lib/track";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { createQuestionDraftEncoder, draftKey, draftPrefix, emptyBoard, hasDrawing, openMode, type BoardState } from "@/lib/whiteboard";
import { fitStrokes, recordStrokes, storedBoard, type StoredWork } from "@/lib/strokes";
import { boardStartsOpen, readBoardHidden, writeBoardHidden } from "@/lib/board-hidden";
import { leaveDestination, questionButtons, type LeaveAction, type QuestionButtons } from "@/lib/test-review";
import { FactsSection } from "./facts";
import { breakSeen, loadBreak, markBreakSeen, saveBreak, TestBreak } from "./test-break";
import { Choices } from "./test-choices";
import { BarGraph, ChoiceFace, PromptText } from "./test-figures";
import { NumberPad } from "./test-number-pad";
import { TestHelp } from "./test-help";
import { AdaptiveBreakProgress, TestProgress } from "./test-progress";
import { BackLabel, NextLabel, TestCheck, TestSteps } from "./test-steps";
import { Whiteboard, boardImage, clearDrafts, loadDraft, saveDraft, type BoardSize } from "./whiteboard";
import "./test.css";

const partOf = (section: "stage1" | "stage2" | "stage3" | `block-${number}`): number => section.startsWith("block-") ? Number(section.slice(6)) : ({ stage1: 1, stage2: 2, stage3: 3 } as const)[section as "stage1" | "stage2" | "stage3"];

type Screen =
  | { name: "intro" }
  | { name: "question"; question: PublicQuestion; number: number; total: number; breakAfter: number; stage3After?: number; block?: { number: number; first: number; end: number }; testId: string; takeYourTime: boolean }
  | { name: "more"; next: Extract<TestStep, { status: "question" }> }
  | { name: "check"; section: "stage1" | "stage2" | "stage3" | `block-${number}`; numbers: number[]; total: number; breakAfter: number; testId: string }
  | { name: "break"; next: Extract<TestStep, { status: "question" }>; after: number }
  | { name: "facts"; testId: string; next: Extract<TestStep, { status: "question" }> }
  | { name: "insufficient" }
  | { name: "help" }
  | { name: "done"; testId?: string };

const REQUEST_LIMIT_MS = 45_000;

async function call<T>(url: string, init?: RequestInit): Promise<T | { ok: false; error: TestError }> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), REQUEST_LIMIT_MS);
  try {
    const res = await fetch(url, { ...init, signal: limit.signal, headers: { "Content-Type": "application/json" }, cache: "no-store" });
    return (await res.json()) as T;
  } catch {
    return { ok: false, error: "store_failed" };
  } finally {
    clearTimeout(timer);
  }
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

interface Visit {
  questionId: string;
  response: string;
  timeMs: number;
  events: AnswerEvents;
  work?: WorkPayload;
  workChanged: boolean;
  board?: BoardState;
}

type Target = LeaveAction;

const reopening = (to: Target): to is { reopen: number } => typeof to === "object" && "reopen" in to;

type Left = "saved" | "kept" | false;

type Carry = { ms: number; events: AnswerEvents };

const sendContext = (testId: string, body: { device: TestDevice } | { break: "shown" } | { break: Exclude<BreakEvent, "shown">; lengthMs: number }) =>
  call<ContextResult>(`/api/account/assessments/${testId}/context`, post(body));

function browserDevice(pointers: readonly string[]): TestDevice {
  const media = (q: string) => typeof window.matchMedia === "function" && window.matchMedia(q).matches;
  return deviceOf({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    screenWidth: window.screen?.width ?? 0,
    screenHeight: window.screen?.height ?? 0,
    pointers,
    mainPointer: media("(pointer: coarse)") ? "coarse" : media("(pointer: fine)") ? "fine" : null,
  });
}

export type StartMode = "new" | "resume" | "finish" | "restart";

export function TakeTest({ childId, name, breakAfter, ready, done, mode: firstMode = "new", typing = true, afterBreak = false, checkGrid = false }: { childId: string; name: string; breakAfter: number; ready: boolean; done: boolean; mode?: StartMode; typing?: boolean; afterBreak?: boolean; checkGrid?: boolean }) {
  const [screen, setScreen] = useState<Screen>(done ? { name: "done" } : { name: "intro" });
  const [progress, setProgress] = useState<{ total: number; breakAfter: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<TestError | null>(null);
  const [mode, setMode] = useState<StartMode>(firstMode);
  const router = useRouter();
  const testId = useRef<string | null>(null);
  const factsDone = useRef(false);
  const pointers = useRef<string[]>([]);
  const breakShownAt = useRef<number | null>(null);
  const [answered, setAnswered] = useState<AnsweredQuestion[]>([]);
  const answeredRef = useRef<AnsweredQuestion[]>([]);
  const [viewing, setViewing] = useState<number | null>(null);
  const [marks, setMarks] = useState<ReadonlySet<number>>(() => new Set());
  const toggleMark = (n: number) => {
    const id = testId.current;
    setMarks((prev) => {
      const next = new Set(prev);
      if (!next.delete(n)) next.add(n);
      if (id) saveMarks(id, next);
      return next;
    });
  };
  const viewingRef = useRef<number | null>(null);
  const [visit, setVisit] = useState(0);
  const carry = useRef(new Map<string, Carry>());
  const [held, setHeld] = useState<Readonly<Record<string, string>>>({});
  const [unsaved, setUnsaved] = useState<Readonly<Record<string, BoardState>>>({});
  const [boardHidden, setBoardHidden] = useBoardHidden();
  const setUnsavedWork = (questionId: string, board: BoardState | null) =>
    setUnsaved((all) => {
      const rest = Object.fromEntries(Object.entries(all).filter(([id]) => id !== questionId));
      return board ? { ...rest, [questionId]: board } : rest;
    });
  const saves = useRef<Promise<void>>(Promise.resolve());
  const reopen = useRef<number | null>(null);
  const failedSaves = useRef(new Set<number>());
  const leaveScreen = useRef<((to: Target) => Promise<unknown>) | null>(null);
  const onShown = useCallback((leave: ((to: Target) => Promise<unknown>) | null) => {
    leaveScreen.current = leave;
    if (leave && reopen.current !== null) void leave({ reopen: reopen.current });
  }, []);

  const setList = (list: AnsweredQuestion[]) => {
    answeredRef.current = list;
    setAnswered(list);
  };
  const open = (number: number | null) => {
    const shown = number !== null && answeredRef.current.some((a) => a.number === number) ? number : null;
    viewingRef.current = shown;
    setViewing(shown);
    setVisit((v) => v + 1);
  };
  const keep = (v: Visit, value?: string) => {
    const before = carry.current.get(v.questionId);
    carry.current.set(v.questionId, before ? { ms: before.ms + v.timeMs, events: mergeEvents(before.events, before.ms, v.events)! } : { ms: v.timeMs, events: v.events });
    if (value !== undefined) setHeld((h) => ({ ...h, [v.questionId]: value }));
  };
  const withCarry = (v: Visit) => {
    const before = carry.current.get(v.questionId);
    carry.current.delete(v.questionId);
    return before ? { ...v, timeMs: before.ms + v.timeMs, events: mergeEvents(before.events, before.ms, v.events)! } : v;
  };

  useEffect(() => {
    const seen = (e: PointerEvent) => {
      if (e.pointerType) pointers.current = [...pointers.current.filter((p) => p !== e.pointerType), e.pointerType];
    };
    window.addEventListener("pointerdown", seen, { capture: true, passive: true });
    return () => window.removeEventListener("pointerdown", seen, { capture: true });
  }, []);

  const expire = useCallback(() => {
    setMode("restart");
    setFailure("expired");
    setScreen({ name: "intro" });
    return false;
  }, []);

  const asking = screen.name === "question" || screen.name === "check" || screen.name === "more" || screen.name === "break" || screen.name === "facts" || screen.name === "help";
  useEffect(() => {
    if (!asking) return;
    // External (Browsers / PostHog): sendBeacon survives page unload while PostHog queues offline events until connectivity returns.
    const closed = () => track("test_stop", { status: "closed" }, { beacon: true });
    const offline = () => track("test_stop", { status: "offline" });
    window.addEventListener("pagehide", closed, { once: true });
    window.addEventListener("offline", offline, { once: true });
    return () => {
      window.removeEventListener("pagehide", closed);
      window.removeEventListener("offline", offline);
    };
  }, [asking]);

  const finish = useCallback(async (help: HelpAnswer) => {
    setFailure(null);
    const res = await call<FinishResult>(`/api/account/assessments/${testId.current}/finish`, post({ help }));
    if (!res.ok) {
      track("test_error", { code: res.error, status: "finish" });
      if (res.error === "expired") return expire();
      setFailure(res.error);
      return false;
    }
    track("test_finish");
    const finished = testId.current;
    if (finished) clearDrafts((key) => key.startsWith(draftPrefix(finished)));
    setScreen({ name: "done", ...(finished && { testId: finished }) });
    return true;
  }, [expire]);

  const show = useCallback(async (step: TestStep, resume?: BreakResume) => {
    setProgress((previous) => ({
      total: step.total,
      breakAfter: step.status === "complete" ? previous?.breakAfter ?? breakAfter : step.breakAfter,
    }));
    if (step.status === "complete") {
      setScreen(step.sufficientEvidence === false ? { name: "insufficient" } : { name: "help" });
      return true;
    }
    const id = testId.current ?? "";
    failedSaves.current.clear();
    answeredRef.current = step.answered ?? [];
    setAnswered(answeredRef.current);
    viewingRef.current = null;
    setViewing(null);
    if (step.status === "check") {
      setScreen({ name: "check", section: step.section, numbers: step.numbers, total: step.total, breakAfter: step.breakAfter, testId: id });
      return true;
    }
    const saved = loadBreak(id);
    if (resume?.ended || saved?.end) {
      markBreakSeen(id);
    }
    const unfinished = resume && !resume.ended && !saved?.end;
    if ((unfinished && step.number > step.breakAfter) || (breakDue(step) && !breakSeen(id))) {
      track("test_break", { status: "shown" });
      // External (Browsers): use monotonic performance.now() within a page load to avoid wall-clock jumps.
      const startedAt = saved?.startedAt ?? resume?.startedAt ?? Date.now();
      saveBreak(id, { startedAt, end: null });
      breakShownAt.current = performance.now() - Math.max(0, Date.now() - startedAt);
      void sendContext(id, { break: "shown" });
      setScreen({ name: "break", next: step, after: step.breakAfter });
      return true;
    }
    if (!factsDone.current && id && step.number > step.breakAfter) {
      setScreen({ name: "facts", testId: id, next: step });
      return true;
    }
    if (step.secondBreakAfter !== undefined && step.number === step.secondBreakAfter + 1 && !breakSeen(`${id}-second`)) {
      track("test_break", { status: "shown" });
      setScreen({ name: "break", next: step, after: step.secondBreakAfter });
      return true;
    }
    setScreen({ name: "question", question: step.question, number: step.number, total: step.total, breakAfter: step.breakAfter, ...(step.block && { block: step.block }), ...(step.stage3After !== undefined && { stage3After: step.stage3After }), testId: id, takeYourTime: step.takeYourTime === true });
    return true;
  }, [breakAfter]);

  const afterFacts = useCallback(async (held: Extract<TestStep, { status: "question" }>) => {
    const res = await call<StepResult>(`/api/account/assessments/${testId.current}`);
    if (res.ok) return show(res.step);
    if (res.error === "expired") return expire();
    return show(held);
  }, [show, expire]);

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const started = await call<StartResult>("/api/account/assessments", post({ childId, restart: mode === "restart" }));
    if (!started.ok) {
      track("test_error", { code: started.error, status: "start" });
      if (started.error === "use_v2") return router.refresh();
      if (started.error === "expired") setMode("restart");
      setFailure(started.error);
      setBusy(false);
      return;
    }
    testId.current = started.id;
    setMarks(loadMarks(started.id));
    void sendContext(started.id, { device: browserDevice(pointers.current) });
    clearDrafts((key) => !key.startsWith(draftPrefix(started.id)));
    if (started.resumed) track("test_resume");
    else track("test_start", { status: mode === "restart" ? "restart" : "new" });
    const res = await call<StepResult>(`/api/account/assessments/${started.id}`);
    if (res.ok) {
      const saved = loadBreak(started.id);
      if (!res.break?.ended && saved?.end) void sendContext(started.id, { break: saved.end.event, lengthMs: saved.end.lengthMs });
      await show(res.step, res.break);
    }
    else if (res.error === "expired") expire();
    else setFailure(res.error);
    setBusy(false);
  };

  const answer = async (questionId: string, response: string, timeMs: number, work?: WorkPayload, events?: AnswerEvents) => {
    setFailure(null);
    const res = await call<StepResult>(`/api/account/assessments/${testId.current}/answers`, post({ questionId, response, timeMs, work, events }));
    if (res.ok) return show(res.step);
    if (res.error === "conflict" && "step" in res && res.step) return show(res.step);
    track("test_error", { code: res.error, status: "answer" });
    if (res.error === "expired") return expire();
    setFailure(res.error);
    return false;
  };

  const saveChange = (number: number, v: Visit) => {
    failedSaves.current.delete(number);
    const reopenFailed = async (failed: number, error: TestError) => {
      reopen.current = failed;
      if (leaveScreen.current) await leaveScreen.current({ reopen: failed });
      else {
        reopen.current = null;
        open(failed);
      }
      setFailure(error);
    };
    saves.current = saves.current.then(async () => {
      const res = await call<StepResult>(`/api/account/assessments/${testId.current}/answers`, {
        method: "PUT",
        body: JSON.stringify({ questionId: v.questionId, response: v.response, timeMs: v.timeMs, work: v.work, events: v.events, workChanged: v.workChanged }),
      });
      if (res.ok) {
        failedSaves.current.delete(number);
        const [waiting] = failedSaves.current;
        if (waiting !== undefined) await reopenFailed(waiting, "store_failed");
        return;
      }
      track("test_error", { code: res.error, status: "change" });
      if (res.error === "expired") return void expire();
      if (res.error === "conflict" && "step" in res && res.step) return void show(res.step);
      const before = carry.current.get(v.questionId);
      carry.current.set(v.questionId, before ? { ms: v.timeMs + before.ms, events: mergeEvents(v.events, v.timeMs, before.events)! } : { ms: v.timeMs, events: v.events });
      if (v.workChanged && v.board) setUnsavedWork(v.questionId, v.board);
      failedSaves.current.add(number);
      await reopenFailed(number, res.error);
    });
  };

  const leave = async (v: Visit, to: Target): Promise<Left> => {
    if (screen.name !== "question" && screen.name !== "check") return false;
    if (reopen.current !== null) to = { reopen: reopen.current };
    if (!reopening(to)) setFailure(null);
    const from = viewingRef.current;
    const destination = leaveDestination({
      reviewing: screen.name === "check",
      answered: answeredRef.current.map((a) => a.number),
      viewing: from,
      newest: screen.name === "question" ? screen.number : 0,
      failed: reopening(to) ? to.reopen : null,
    }, to);
    if (destination.to === "stay") return false;
    const target = destination.to === "question" ? destination.number : null;

    if (from === null) {
      if (to !== "next" && !reopening(to) && v.response) {
        if (!(await sendAnswer(v))) return false;
        if (reopen.current === null && answeredRef.current.some((a) => a.number === target)) open(target);
        return "saved";
      }
      if (to === "next") return (await sendAnswer(v)) ? "saved" : false;
      keep(v, v.response);
      if (reopening(to)) reopen.current = null;
      open(target);
      return "kept";
    }

    const staying = reopening(to) && from !== null && failedSaves.current.has(from);
    if (!v.response) {
      if (!reopening(to)) return false;
      keep(v);
    } else if (staying) {
      setList(answeredRef.current.map((a) => (a.number === from ? { ...a, response: v.response } : a)));
      if (v.workChanged && v.board) setUnsavedWork(v.questionId, v.board);
      keep(v);
    } else {
      const work = (a: AnsweredQuestion): StoredWork | undefined => (v.workChanged
        ? { ...(v.work?.image && v.work.strokes && { strokes: v.work.strokes }), ...(v.work?.text && { text: v.work.text }) }
        : a.work);
      setList(answeredRef.current.map((a) => (a.number === from ? { ...a, response: v.response, work: work(a) } : a)));
      setUnsavedWork(v.questionId, null);
      saveChange(from, withCarry(v));
    }
    if (reopening(to)) reopen.current = null;
    open(target);
    return v.response && !staying ? "saved" : "kept";
  };

  const doneChecking = async (section: "stage1" | "stage2" | "stage3" | `block-${number}`): Promise<boolean> => {
    setFailure(null);
    await saves.current;
    if (viewingRef.current !== null) return false;
    const res = await call<StepResult>(`/api/account/assessments/${testId.current}/check`, post({ section }));
    if (res.ok) {
      track("test_check", { status: section });
      if (section === "stage2" && res.step.status === "question") {
        setProgress({ total: res.step.total, breakAfter: res.step.breakAfter });
        setScreen({ name: "more", next: res.step });
        return true;
      }
      return show(res.step);
    }
    if (res.error === "conflict" && "step" in res && res.step) return show(res.step);
    track("test_error", { code: res.error, status: "check" });
    if (res.error === "expired") return expire();
    setFailure(res.error);
    return false;
  };

  const sendAnswer = async (v: Visit): Promise<boolean> => {
    await saves.current;
    const failed = reopen.current;
    if (failed !== null) {
      keep(v, v.response);
      reopen.current = null;
      open(failed);
      return false;
    }
    const before = carry.current.get(v.questionId);
    const sent = withCarry(v);
    const ok = await answer(sent.questionId, sent.response, sent.timeMs, sent.work, sent.events);
    if (ok) setHeld((h) => Object.fromEntries(Object.entries(h).filter(([id]) => id !== v.questionId)));
    else if (before) carry.current.set(v.questionId, before);
    return ok;
  };

  const viewed = (screen.name === "question" || screen.name === "check") && viewing !== null ? answered.find((a) => a.number === viewing) ?? null : null;
  const steps = screen.name === "question"
    ? { ...(screen.block ? { part: screen.block.number, first: screen.block.first, last: screen.block.end } : screen.number <= screen.breakAfter
        ? { part: 1 as const, first: 1, last: screen.breakAfter }
        : screen.stage3After !== undefined
          ? { part: 3 as const, first: screen.stage3After + 1, last: screen.total }
          : { part: 2 as const, first: screen.breakAfter + 1, last: screen.total }), current: viewed?.number ?? screen.number, newest: screen.number }
    : screen.name === "check" && viewed
      ? { part: partOf(screen.section), first: screen.numbers[0], last: screen.numbers.at(-1)!, current: viewed.number, newest: null }
      : null;

  const buttons = questionButtons({ reviewing: screen.name === "check" });

  return (
    <div className="look-root test-root" data-look="warm">
      <header className="test-top">
        <span className="logo">Unica Learning<b /></span>
        {screen.name === "question" && <TestProgress block={screen.block} answered={screen.number - 1} total={screen.total} breakAfter={screen.breakAfter} at="question" current={(viewed?.number ?? screen.number) - 1} />}
        {screen.name === "check" && <TestProgress block={screen.section.startsWith("block-") ? { first: screen.numbers[0], end: screen.numbers.at(-1)! } : undefined} answered={screen.numbers.at(-1)!} total={screen.total} breakAfter={screen.breakAfter} at="check" current={viewed ? viewed.number - 1 : undefined} />}
        {screen.name === "break" && (screen.after === screen.next.secondBreakAfter
          ? <AdaptiveBreakProgress answered={screen.after} />
          : <TestProgress block={screen.next.block} answered={screen.after} total={screen.next.total} breakAfter={screen.next.breakAfter} at="halfway" />)}
        {screen.name === "facts" && <TestProgress block={screen.next.block} answered={screen.next.number - 1} total={screen.next.total} breakAfter={screen.next.breakAfter} at="facts" />}
        {screen.name === "more" && <TestProgress block={screen.next.block} answered={screen.next.number - 1} total={screen.next.total} breakAfter={screen.next.breakAfter} at="help" />}
        {(screen.name === "help" || screen.name === "done") && progress && <TestProgress answered={progress.total} total={progress.total} breakAfter={progress.breakAfter} at={screen.name === "help" ? "help" : "end"} />}
      </header>
      {steps && (
        <TestSteps part={steps.part} numbers={Array.from({ length: steps.last - steps.first + 1 }, (_, i) => steps.first + i)}
          answered={new Set(answered.map((a) => a.number))} marked={marks} current={steps.current} newest={steps.newest}
          onGo={(n) => void leaveScreen.current?.({ go: n })} />
      )}
      <main id="main" className="test-main">
        {screen.name === "insufficient" && <MessageScreen><h1 className="test-title">Please ask your grown-up to start a new test.</h1><p className="test-lead">Your answers are saved, but there was not enough information to choose a starting level. You can try again from your account.</p><a href={SUPPORT_HREF}>Contact us</a><Link href="/account">Back to your account</Link></MessageScreen>}
        {screen.name === "intro" && <Intro name={name} ready={ready} busy={busy} onStart={() => start()} failure={failure} mode={mode} afterBreak={afterBreak} checkGrid={checkGrid} />}
        {screen.name === "question" && (
          <Question key={`${(viewed?.question ?? screen.question).id}:${visit}`} testId={screen.testId} typing={typing}
            question={viewed?.question ?? screen.question} initial={viewed ? viewed.response : held[screen.question.id] ?? ""} revisit={viewed !== null}
            initialBoard={viewed ? unsaved[viewed.question.id] : undefined} storedWork={viewed?.work}
            canBack={answered.some((a) => a.number < (viewed?.number ?? screen.number))}
            marked={marks.has(viewed?.number ?? screen.number)} onMark={() => toggleMark(viewed?.number ?? screen.number)}
            main={buttons.main} takeYourTime={!viewed && screen.takeYourTime} onLeave={leave} onShown={onShown} failure={failure} boardHidden={boardHidden} onBoardHidden={setBoardHidden} />
        )}
        {screen.name === "check" && (viewed
          ? <Question key={`${viewed.question.id}:${visit}`} testId={screen.testId} typing={typing}
              question={viewed.question} initial={viewed.response} revisit initialBoard={unsaved[viewed.question.id]} storedWork={viewed.work}
              canBack={answered.some((a) => a.number < viewed.number)} marked={marks.has(viewed.number)} onMark={() => toggleMark(viewed.number)} main={buttons.main} takeYourTime={false} onLeave={leave} onShown={onShown} failure={failure} boardHidden={boardHidden} onBoardHidden={setBoardHidden} />
          : <TestCheck name={name} part={partOf(screen.section)} numbers={screen.numbers} marked={marks} problem={<Problem error={failure} />}
              onOpen={(n) => {
                setFailure(null);
                open(n);
              }}
              onDone={() => doneChecking(screen.section)} />)}
        {screen.name === "more" && (
          <MessageScreen>
            <p className="test-kicker">Almost done</p>
            <h1 className="test-title">Just {screen.next.total - screen.next.number + 1} more, {name}.</h1>
            <p className="test-lead">Part 2 is finished. Here is one more short part.</p>
            <Button onClick={() => void show(screen.next)}>Keep going</Button>
          </MessageScreen>
        )}
        {screen.name === "break" && (
          <TestBreak adaptive={!!screen.next.block} name={name} answered={screen.after} total={screen.next.total} onDone={(how) => {
            track("test_break", { status: how });
            const id = testId.current;
            const shownAt = breakShownAt.current;
            if (id && screen.after !== screen.next.breakAfter) {
              markBreakSeen(`${id}-second`);
            } else if (id && shownAt !== null) {
              const lengthMs = Math.round(performance.now() - shownAt);
              saveBreak(id, { startedAt: loadBreak(id)?.startedAt ?? Date.now() - lengthMs, end: { event: how, lengthMs } });
              markBreakSeen(id);
              void sendContext(id, { break: how, lengthMs });
            }
            void show(screen.next);
          }} />
        )}
        {screen.name === "facts" && (
          <FactsSection testId={screen.testId} problem={<Problem error={failure} />} onError={setFailure} onDone={() => { factsDone.current = true; void afterFacts(screen.next); }} />
        )}
        {screen.name === "help" && (
          <TestHelp problem={<Problem error={failure} />} onAnswer={async (help) => {
            const sent = await finish(help);
            if (sent) track("test_help", { status: help });
            return sent;
          }} />
        )}
        {screen.name === "done" && <End name={name} total={progress?.total} testId={screen.testId ?? null} />}
      </main>
    </div>
  );
}

function Problem({ error }: { error: TestError | null }) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    line.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);
  if (!error) return null;
  const text =
    error === "signed_out" ? <>The sign-in ended. Ask your grown-up to <Link href="/sign-in">sign in</Link> again. Your earlier answers are saved.</>
    : error === "signup_paused" ? "New math tests are paused for now."
    : error === "not_ready" ? "The test for this grade is not ready yet."
    : error === "expired" ? "This test has closed. You can start again from your account."
    : error === "retake_closed" ? <>A new test opens 30 days after the last one. <Link href="/account">Your account</Link> shows the date.</>
    : error === "work_too_big" ? "Your work is too big to save. Clear some of it, then press Next again."
    : <>Something went wrong. Check the internet connection and try again. If this keeps happening, email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</>;
  return <p ref={line} role="alert" className="test-alert">{text}</p>;
}

function Intro({ name, ready, busy, onStart, failure, mode, afterBreak, checkGrid }: { name: string; ready: boolean; busy: boolean; onStart: () => void; failure: TestError | null; mode: StartMode; afterBreak: boolean; checkGrid: boolean }) {
  if (!ready) {
    return (
      <MessageScreen>
        <p className="test-kicker">Math test</p>
        <h1 className="test-title">The test for {name}&apos;s grade is not ready yet.</h1>
        <p className="test-lead">Please try again later.</p>
        <Link className="btn ghost" href="/account">Back to your account</Link>
      </MessageScreen>
    );
  }
  if (mode === "finish") {
    return (
      <MessageScreen>
        <p className="test-kicker">Math test</p>
        <h1 className="test-title">{checkGrid ? `Welcome back, ${name}!` : `All your answers are in, ${name}!`}</h1>
        <p className="test-lead">{checkGrid ? "Check your answers, then press Done checking." : "The test was not sent yet. Press Continue to finish it."}</p>
        <Problem error={failure} />
        <Button onClick={onStart} disabled={busy} aria-busy={busy}>{busy ? "Opening…" : "Continue"}</Button>
      </MessageScreen>
    );
  }
  return (
    <MessageScreen className="test-intro">
      <p className="test-kicker">Math test</p>
      <h1 className="test-title">{mode === "resume" ? `Welcome back, ${name}! Before you go on:` : `Hi ${name}! Before you start:`}</h1>
      <ul className="test-rules">
        <li><b>No calculator.</b> Work the answers out yourself.</li>
        <li><b>No help from a parent.</b> Do the test on your own. Grown-ups, please let your child work alone.</li>
        <li><b>Scrap paper is fine.</b> Work things out on paper or on the whiteboard, if it helps. We only need your answers.</li>
        <li><b>You can go back.</b> Press Back, or tap a number at the top, to change an answer. {mode === "resume" && afterBreak ? "You can do this until you press Done checking for that part." : "You can do this until you press Done checking for that part."}</li>
      </ul>
      {mode === "resume"
        ? <p className="test-intro-note">Your answers are saved. You go on from the question where you stopped.</p>
        : <p className="test-intro-note">Try each question. If you are stuck, wait for “I don’t know yet”. You can use it to continue. You can pause after any part. Your saved answers stay for 24 hours.</p>}
      <Problem error={failure} />
      {mode === "restart" && <p className="test-intro-note">This is a new test, with new questions.</p>}
      <Button onClick={onStart} disabled={busy} aria-busy={busy}>{busy ? "Starting…" : mode === "resume" ? "Continue the test" : "Start the test"}</Button>
    </MessageScreen>
  );
}

function MessageScreen({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`test-split ${className}`.trim()}>
      <div className="test-pane test-pane-l is-msg">{children}</div>
      <div className="test-pane test-pane-r test-field" aria-hidden />
    </section>
  );
}

const PENCIL = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
);
const FLAG = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 22V4" /><path d="M4 4h13l-2 4 2 4H4" /></svg>
);

const marksKey = (testId: string) => `unica.marks.${testId}`;

function loadMarks(testId: string): Set<number> {
  try {
    const raw = JSON.parse(sessionStorage.getItem(marksKey(testId)) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((n): n is number => Number.isInteger(n)) : []);
  } catch {
    return new Set();
  }
}

function saveMarks(testId: string, marks: ReadonlySet<number>) {
  try {
    sessionStorage.setItem(marksKey(testId), JSON.stringify([...marks]));
  } catch {
  }
}

interface QuestionProps {
  testId: string;
  typing: boolean;
  question: PublicQuestion;
  initial: string;
  initialBoard?: BoardState;
  storedWork?: StoredWork;
  revisit: boolean;
  canBack: boolean;
  marked: boolean;
  onMark: () => void;
  main: QuestionButtons["main"];
  takeYourTime: boolean;
  onLeave: (visit: Visit, to: Target) => Promise<Left>;
  onShown: (leave: ((to: Target) => Promise<unknown>) | null) => void;
  failure: TestError | null;
  boardHidden: boolean;
  onBoardHidden: (hidden: boolean) => void;
}

function useBoardHidden(): [boolean, (hidden: boolean) => void] {
  const [hidden, setHidden] = useState(() => readBoardHidden(() => window.sessionStorage));
  const set = useCallback((next: boolean) => {
    setHidden(next);
    writeBoardHidden(() => window.sessionStorage, next);
  }, []);
  return [hidden, set];
}

function Question({ testId, typing, question, initial, initialBoard, storedWork, revisit, canBack, marked, onMark, main, takeYourTime, onLeave, onShown, failure, boardHidden, onBoardHidden }: QuestionProps) {
  const [value, setValue] = useState(initial);
  const [unknownReady, setUnknownReady] = useState(initial === UNKNOWN_RESPONSE);
  useEffect(() => {
    const timer = setTimeout(() => setUnknownReady(true), UNKNOWN_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const [sending, setSending] = useState(false);
  const shownAt = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    shownAt.current = performance.now();
    heading.current?.focus();
  }, []);

  const [recorder] = useState(() => answerRecorder(initial));
  useEffect(() => {
    recorder.change(value, performance.now() - shownAt.current);
  }, [value, recorder]);
  useEffect(() => {
    const at = () => performance.now() - shownAt.current;
    const onVisibility = () => (document.hidden ? recorder.hidden(at()) : recorder.visible(at()));
    if (document.hidden) recorder.hidden(at());
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [recorder]);

  const draft = draftKey(testId, question.id);
  const drafts = !!testId && !revisit;
  const [encodeWork] = useState(createQuestionDraftEncoder);
  const [board, setBoard] = useState<BoardState>(() => {
    const restored = (drafts ? loadDraft(draft) : null) ?? initialBoard ?? (storedWork ? storedBoard(storedWork, performance.now()) : emptyBoard());
    return { ...restored, shownAt: restored.shownAt ?? performance.now() };
  });
  const [startMode] = useState(() => (revisit ? openMode(board, typing) : "draw"));
  const [boardOpen, setBoardOpenNow] = useState(() => boardStartsOpen(hasDrawing(board.strokes) || (typing && board.text.trim() !== ""), boardHidden));
  const moveFocus = useRef(false);
  const setBoardOpen = (open: boolean) => {
    moveFocus.current = true;
    setBoardOpenNow(open);
    onBoardHidden(!open);
  };
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    document.querySelector<HTMLElement>(boardOpen ? ".wb-hide" : ".test-board-tab")?.focus();
  }, [boardOpen]);
  const stored = useRef(false);
  const edited = useRef(false);
  const busy = useRef(false);
  const changeBoard = (next: BoardState) => {
    edited.current = true;
    if (drafts && !stored.current) saveDraft(draft, next, encodeWork);
    setBoard(next);
  };
  const boardSize = useRef<BoardSize>({ width: 0, height: 0 });
  const onBoardSize = useCallback((size: BoardSize) => {
    boardSize.current = size;
  }, []);
  const [erased, setErased] = useState<BoardState["strokes"] | null>(null);
  const drawn = hasDrawing(board.strokes) && erased !== board.strokes;
  const text = typing ? board.text : "";

  const signed = question.level > LEGACY_TOP_LEVEL;
  const hasAnswer = !!value && value !== "-";
  const press = useCallback((key: string) => {
    setValue((previous) => {
      const v = previous === UNKNOWN_RESPONSE ? "" : previous;
      if (key === "back") return v.slice(0, -1);
      if (key === "-" && v) return v;
      if (v.length >= ANSWER_MAX || (key === "." && v.includes("."))) return v;
      return v === "0" && key !== "." ? key : v + key;
    });
  }, []);

  const leave = async (to: Target): Promise<Left> => {
    if (busy.current) return false;
    if (!reopening(to) && !hasAnswer && (to === "next" || revisit)) return false;
    busy.current = true;
    setSending(true);
    const timeMs = performance.now() - shownAt.current;
    let image: string | null = null;
    let blank = false;
    try {
      image = await boardImage(board.strokes, boardSize.current);
      blank = drawn && image === null;
    } catch {
    }
    const typed = text.trim();
    if (blank) setErased(board.strokes);
    const recorded = recordStrokes(board.log, board.shownAt ?? shownAt.current, boardSize.current);
    const strokes = recorded && fitStrokes(recorded);
    const work: WorkPayload | undefined = image || typed || strokes
      ? { ...(image ? { image } : {}), ...(typed ? { text: typed } : {}), ...(strokes ? { strokes } : {}) }
      : undefined;
    const workChanged = !revisit || edited.current || initialBoard !== undefined;
    const left = await onLeave({ questionId: question.id, response: hasAnswer ? value : "", timeMs, events: recorder.events(timeMs), work, workChanged, ...(revisit && { board }) }, to);
    if (!left) {
      busy.current = false;
      setSending(false);
      return false;
    }
    if (left === "saved" && !revisit) {
      stored.current = true;
      saveDraft(draft, emptyBoard());
    }
    if (left === "saved" && (image || typed)) track("test_work", { status: question.showWork ? "required" : "optional", channel: image && typed ? "both" : image ? "draw" : "type" });
    return left;
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    await leave("next");
  };

  const leaveRef = useRef(leave);
  useEffect(() => {
    leaveRef.current = leave;
  });
  useEffect(() => {
    onShown((to) => leaveRef.current(to));
    return () => onShown(null);
  }, [onShown]);

  const submitRef = useRef(submit);
  useEffect(() => {
    submitRef.current = submit;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest("textarea, input, [contenteditable]")) return;
      const onOtherButton = !!target?.closest("button, a") && !target?.closest(".test-pad");
      if (e.key === "Enter" && !onOtherButton) submitRef.current();
      else if (question.format !== "number") return;
      else if (/^[0-9.]$/.test(e.key) || (signed && e.key === "-")) press(e.key);
      else if (e.key === "Backspace") press("back");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [question.format, press, signed]);

  const shown = question.format === "choice" ? question.choices ?? [] : [];
  const names = spokenChoices(question, shown);

  return (
    <form className={`test-split test-desk${boardOpen ? "" : " is-board-closed"}`} onSubmit={submit}>
      <div className="test-pane test-pane-l">
        {takeYourTime && <TakeYourTime />}
        <div className="test-qrow">
          <h1 id="test-q-title" ref={heading} tabIndex={-1} className="test-prompt"><PromptText text={question.prompt} /></h1>
        </div>
        {question.figure?.kind === "bars" && <BarGraph figure={question.figure} />}
        <div className="test-response">
          {question.format === "choice" ? (
            <Choices options={shown.map((c, i) => ({ value: c, label: <ChoiceFace text={c} />, name: names[i] }))} value={value || null} onChange={setValue} labelledBy="test-q-title" />
          ) : (
            <NumberPad value={value} signed={signed} onPress={press} />
          )}
          <div className="test-question-actions">
            <button type="button" className="test-mark" aria-pressed={marked} onClick={onMark}>
              {FLAG}<span>{marked ? "Marked to check again" : "Mark to check again"}</span>
            </button>
            {unknownReady && <button type="button" className="test-mark" aria-pressed={value === UNKNOWN_RESPONSE} onClick={() => setValue(UNKNOWN_RESPONSE)} disabled={sending}>I don&apos;t know yet</button>}
          </div>
          <Problem error={failure} />
          <div className="test-next">
            {canBack && <Button variant="ghost" className="test-back" onClick={() => void leave("back")} disabled={sending || (revisit && !hasAnswer)}><BackLabel /></Button>}
            <Button type="submit" className="test-go" arrow={false} disabled={!hasAnswer || sending} aria-busy={sending}>{main === "Next" ? <NextLabel /> : <span>{main}</span>}</Button>
          </div>
        </div>
      </div>
      {boardOpen ? (
        <div className="test-pane test-pane-r" id="test-board">
          <Whiteboard board={board} onChange={changeBoard} typing={typing} onSize={onBoardSize} startMode={startMode} onHide={() => setBoardOpen(false)} />
        </div>
      ) : (
        <div className="test-pane test-pane-r test-board-rail">
          <button type="button" className="test-board-tab" aria-expanded="false" aria-controls="test-board" onClick={() => setBoardOpen(true)}>
            {PENCIL}<span>Work it out here</span>
          </button>
        </div>
      )}
    </form>
  );
}

function TakeYourTime() {
  useEffect(() => track("test_pace", { status: "shown" }), []);
  return (
    <p className="test-pace" role="status">
      <b>Take your time.</b> Read each question and work it out before you press Next.
    </p>
  );
}

function End({ name, total, testId }: { name: string; total?: number; testId: string | null }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [who, setWho] = useState<"child" | "parent">("child");
  useEffect(() => heading.current?.focus(), [who]);
  return (
    <section className="test-end test-field" aria-labelledby="test-end-title">
      <div>
        {who === "child" ? (
          <>
            <p className="test-kicker">{total === undefined ? "All done" : `All ${total} done`}</p>
            <h1 id="test-end-title" ref={heading} tabIndex={-1} className="test-title">You did it, {name}!</h1>
            <p className="test-lead">Thank you for working so hard. Please pass the device back to your grown-up.</p>
            <Button onClick={() => setWho("parent")}>I&apos;m the grown-up</Button>
          </>
        ) : (
          <ReportWait name={name} testId={testId} heading={heading} />
        )}
      </div>
    </section>
  );
}

const REPORT_POLL_MS = 4_000;
const REPORT_ASK_MS = 15_000;
const REPORT_MIN_WAIT_MS = 2_500;
const REPORT_GIVE_UP_MS = 3 * 60_000;

function ReportWait({ name, testId, heading }: { name: string; testId: string | null; heading: RefObject<HTMLHeadingElement | null> }) {
  const router = useRouter();
  const [slow, setSlow] = useState(!testId);
  useEffect(() => {
    if (!testId) return;
    const startedAt = Date.now();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let asking: AbortController | undefined;
    const giveUp = setTimeout(() => {
      stopped = true;
      clearTimeout(timer);
      asking?.abort();
      track("test_report_wait", { status: "slow" });
      setSlow(true);
    }, REPORT_GIVE_UP_MS);
    const ask = async () => {
      const controller = new AbortController();
      asking = controller;
      const cut = setTimeout(() => controller.abort(), REPORT_ASK_MS);
      const res = await call<{ ok: true; href: string | null }>(`/api/account/assessments/${testId}/report`, { signal: controller.signal });
      clearTimeout(cut);
      if (stopped) return;
      if (res.ok && res.href) {
        const href = res.href;
        clearTimeout(giveUp);
        track("test_report_wait", { status: "opened" });
        timer = setTimeout(() => router.push(href), Math.max(0, REPORT_MIN_WAIT_MS - (Date.now() - startedAt)));
        return;
      }
      timer = setTimeout(ask, REPORT_POLL_MS);
    };
    void ask();
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(giveUp);
      asking?.abort();
    };
  }, [testId, router]);
  if (slow) {
    return (
      <>
        <p className="test-kicker">Report</p>
        <h1 id="test-end-title" ref={heading} tabIndex={-1} className="test-title">{name}&apos;s report is on its way.</h1>
        <p className="test-lead">{testId ? "It is taking a little longer than usual. " : ""}We will email it to you, and it will be in your account.</p>
        <p className="test-end-link"><Link href="/account">Go to your account</Link></p>
      </>
    );
  }
  return (
    <>
      <p className="test-kicker">Report</p>
      <h1 id="test-end-title" ref={heading} tabIndex={-1} className="test-title">Building {name}&apos;s report…</h1>
      <p className="test-lead" role="status">This usually takes about a minute. It opens here when it is ready, and we email you a copy.</p>
      <span className="test-wait" aria-hidden><i /><i /><i /></span>
    </>
  );
}
