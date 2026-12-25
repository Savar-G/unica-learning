"use client";

import { useCallback, useRef, useState } from "react";
import type { FactsStepV2View } from "@/lib/assessment-v2-attempt/facts-step";
import { markFactsContinued } from "@/lib/assessment-v2-attempt/resume-client";
import {
  endFacts, readAttemptView, readFacts, startFacts, submitFact, type AttemptRef, type V2Reply,
} from "@/lib/assessment-v2-attempt/test-client";
import { applyPadKey, type PadKey } from "@/lib/assessment-v2-attempt/test-screen";
import type { AttemptV2View } from "@/lib/assessment-v2-attempt/types";
import { CheckDisc, focusOnShow, Wordmark } from "./placement-v2-desk";
import {
  END_UNCHECKED, failureLine, nextToSend, OPENING_QUESTION, recoverFacts, shownFact, STILL_SAVING, stoppedLine, unsavedAnswers, WAIT_FOR_SAVING,
  type FactsAhead, type FactsBusy, type FactsClock, type FactsRecovery, type PendingFacts,
} from "./placement-v2-facts-recovery";
import { AnswerPad, useAnswerKeys } from "./placement-v2-question";

export type ClosedStage = { name: "end" } | { name: "expired" } | { name: "missing" };
type ReadFacts = { kind: "read"; pending: PendingFacts | null };
type FactsAction = "start" | "resume" | PendingFacts | ReadFacts;
type Damaged = { kind: "damaged"; frozen: { seconds: number; remainingMs: number } | null };
type Screen = FactsRecovery | { kind: "opening" } | Damaged;
type Timing = { position: number; seconds: number; deadline: number; checkAt: number };
type Budget = { controller: AbortController; expiresAt: number; timer: ReturnType<typeof setTimeout>; carry: boolean };

export const FACTS_READ_BACKOFF_MS = 250;
export const FACTS_RECOVERY_LIMIT_MS = 20_000;
export const FACTS_RETRY_STEP_MS = 1000;
const FACTS_READ_LIMIT = 2;
const PAD_FADE_MS = 180;
const monotonicNow = () => performance.now();
const digits = { decimal: false, minus: false };

const reportedDeadline = (sentAt: number, view: FactsStepV2View | null) => view?.status === "running" ? sentAt + view.remainingMs : Infinity;
const factKeyOf = ({ fact, position }: Pick<ReturnType<typeof shownFact>, "fact" | "position">) => `${position}:${fact?.id}`;
const waitFrom = (queue: FactsAhead["queue"], waitingSince: number) => queue.map((answer) => ({ ...answer, waitingSince }));
const timedKinds = new Set<Screen["kind"]>(["current", "retry-answer", "retry-read"]);

const closed = (failure: string): ClosedStage | null => {
  if (failure === "attempt_finished") return { name: "end" };
  if (failure === "attempt_expired" || failure === "expired") return { name: "expired" };
  if (failure === "not_found") return { name: "missing" };
  return null;
};

function openBudget(now: () => number, expiresAt: number): Budget {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(0, expiresAt - now()));
  return { controller, expiresAt, timer, carry: false };
}

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  if (ms <= 0 || signal.aborted) return resolve();
  const done = () => {
    clearTimeout(timer);
    signal.removeEventListener("abort", done);
    resolve();
  };
  const timer = setTimeout(done, ms);
  signal.addEventListener("abort", done);
});

interface FactsRequest { now: () => number; budget: Budget; clock: (sentAt: number, view: FactsStepV2View | null) => FactsClock; live: () => boolean }

async function requestFacts(attempt: AttemptRef, action: FactsAction, { now, budget, clock, live }: FactsRequest) {
  const { signal } = budget.controller;
  const sample = async (request: () => Promise<V2Reply<FactsStepV2View>>) => {
    const sentAt = now();
    const reply = await request();
    return live() ? { sentAt, reply } : null;
  };
  const read = async (pending: PendingFacts | null) => {
    for (let count = 1; ; count++) {
      const result = await sample(() => readFacts(attempt, signal));
      if (!result) return null;
      const { reply, sentAt } = result;
      const view = reply.ok ? reply.body : null;
      const next = recoverFacts(view, pending, clock(sentAt, view), {
        count, limit: FACTS_READ_LIMIT, busy: !reply.ok && reply.error === "busy",
      });
      if (next.kind !== "poll") return { ...result, next };
      await pause(Math.min(FACTS_READ_BACKOFF_MS, budget.expiresAt - now()), signal);
      if (!live()) return null;
    }
  };
  const reading = action === "resume" ? { pending: null } : typeof action === "object" && action.kind === "read" ? action : null;
  if (reading) {
    const found = await read(reading.pending);
    if (found?.next.kind !== "retry-start") return found;
  }
  const opening = typeof action === "string" || action.kind === "read";

  const write = await sample(() => {
    if (opening) return startFacts(attempt, signal);
    return action.kind === "answer" ? submitFact(attempt, action.answer, signal) : endFacts(attempt, signal);
  });
  if (!write) return null;
  const { reply, sentAt } = write;
  if (reply.ok || closed(reply.error) || reply.error === "facts_damaged") {
    const view = reply.ok ? reply.body : null;
    return { ...write, next: recoverFacts(view, null, clock(sentAt, view)) };
  }
  return read(opening ? null : action);
}

function WarmupTimer({ milliseconds, total }: { milliseconds: number; total: number }) {
  const seconds = Math.ceil(milliseconds / 1000);
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <span className="pv2-warmup-pill" role="timer" aria-live="off" data-part="timer">
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <circle cx="9" cy="9" r="7" stroke="var(--line)" strokeWidth="2" />
        <circle cx="9" cy="9" r="7" stroke="currentColor" strokeWidth="2" pathLength="1"
          strokeDasharray={`${milliseconds / total} 1`} transform="rotate(-90 9 9)" />
      </svg>
      Warm-up · {clock}
    </span>
  );
}

interface Props {
  attempt: AttemptRef;
  mode: "start" | "resume";
  onPlacement: (view: AttemptV2View) => void;
  onClosed: (stage: ClosedStage) => void;
  now?: () => number;
}

export function PlacementFacts({ attempt, mode, onPlacement, onClosed, now = monotonicNow }: Props) {
  const [screen, setScreen] = useState<Screen>({ kind: "opening" });
  const [timing, setTiming] = useState<Timing | null>(null);
  const [time, setTime] = useState(0);
  const [draft, setDraft] = useState({ factKey: "", value: "" });
  const [padMounted, setPadMounted] = useState(false);
  const [busy, setBusy] = useState<FactsBusy>(null);
  const [continueFailed, setContinueFailed] = useState(false);
  const [ahead, setAhead] = useState<FactsAhead | null>(null);
  const [stalled, setStalled] = useState(false);
  const inFlight = useRef<FactsBusy>(null);
  const aheadRef = useRef<FactsAhead | null>(null);
  const shownRef = useRef({ factKey: "", at: 0 });
  const retry = useRef({ tries: 0, at: 0 });
  const ending = useRef(false);
  const opened = useRef(false);
  const alive = useRef(false);
  const budget = useRef<Budget | null>(null);
  const gone = useRef<AbortController | null>(null);
  const timingRef = useRef<Timing | null>(null);

  const clockAt = useCallback((at: number, reported = Infinity): FactsClock => {
    const shown = timingRef.current;
    const deadline = Math.min(shown?.deadline ?? Infinity, reported);
    return { closed: at >= deadline, stopFrom: shown && at >= shown.checkAt ? shown.position : null };
  }, []);

  const showBusy = useCallback((next: FactsBusy) => {
    inFlight.current = next;
    setBusy(next);
  }, []);

  const keepAhead = useCallback((next: FactsAhead, at: number) => {
    const factKey = factKeyOf(shownFact(next));
    if (shownRef.current.factKey !== factKey) shownRef.current = { factKey, at };
    aheadRef.current = next;
    setAhead(next);
  }, []);

  const spendBudget = useCallback((auto: boolean, expiresAt = now() + FACTS_RECOVERY_LIMIT_MS) => {
    const carried = budget.current;
    if (auto && carried?.carry) {
      carried.carry = false;
      return carried;
    }
    if (carried) clearTimeout(carried.timer);
    budget.current = openBudget(now, expiresAt);
    return budget.current;
  }, [now]);

  const stopBudget = useCallback((crossing: boolean) => {
    if (budget.current?.carry) return budget.current;
    if (!crossing) return null;
    const opened = spendBudget(false);
    opened.carry = true;
    return opened;
  }, [spendBudget]);

  const giveUp = useCallback((pending: PendingFacts | null) => {
    const spent = budget.current;
    if (spent) {
      clearTimeout(spent.timer);
      spent.carry = false;
    }
    setScreen({ kind: "retry-read", pending, closed: true });
  }, []);

  const step = useCallback(async (action: FactsAction, auto: boolean): Promise<FactsAction | null> => {
    const first = aheadRef.current?.queue[0];
    const giveUpAt = first && first.waitingSince + FACTS_RECOVERY_LIMIT_MS;
    const spent = spendBudget(auto, giveUpAt);
    const clock = (sentAt: number, view: FactsStepV2View | null) => clockAt(now(), reportedDeadline(sentAt, view));
    const result = await requestFacts(attempt, action, { now, budget: spent, clock, live: () => alive.current });
    if (!result) return null;
    const { reply, next, sentAt } = result;
    const receivedAt = now();
    const shown = timingRef.current;
    const deadline = next.kind === "current" || next.kind === "retry-answer" ? Math.min(shown?.deadline ?? Infinity, reportedDeadline(sentAt, next.view)) : null;
    spent.carry = next.kind === "current" && deadline !== null && receivedAt >= deadline;
    if (!spent.carry) clearTimeout(spent.timer);
    setTime(receivedAt);
    if (!reply.ok) {
      const terminal = closed(reply.error);
      if (terminal) {
        onClosed(terminal);
        return null;
      }
      if (reply.error === "facts_damaged") {
        const frozen = shown && { seconds: shown.seconds, remainingMs: Math.max(0, shown.deadline - receivedAt) };
        setScreen({ kind: "damaged", frozen });
        return null;
      }
    }
    const { queue = [], view = null } = aheadRef.current ?? {};
    if (next.kind === "stopped") {
      const left = unsavedAnswers(next.view, queue);
      if (view) keepAhead({ view, queue: left }, receivedAt);
      setScreen({ ...next, notice: next.notice ?? (left.length > 0 ? "answer-not-saved" : null) });
      return null;
    }
    setScreen(next);
    const reread = typeof action === "object" && action.kind === "read";
    if (next.kind === "retry-read" || (next.kind === "retry-answer" && !reread)) {
      ending.current = false;
      const tries = retry.current.tries + 1;
      retry.current = { tries, at: receivedAt + tries * FACTS_RETRY_STEP_MS };
      if (inFlight.current === "check" || giveUpAt === undefined || receivedAt >= giveUpAt) setStalled(true);
    }
    if (deadline === null || (next.kind !== "current" && next.kind !== "retry-answer")) return null;

    const settled = next.kind === "current" && !next.pending;
    const taken = settled && typeof action === "object" && action.kind === "answer" ? action.position : -1;
    const left = unsavedAnswers(next.view, queue.filter(({ position }) => position > taken));
    const kept = { view: next.view, queue: settled ? waitFrom(left, receivedAt) : left };
    keepAhead(kept, receivedAt);
    const nextTiming = {
      position: next.view.position,
      seconds: next.view.seconds,
      deadline,
      checkAt: Math.min(shown?.checkAt ?? Infinity, receivedAt + next.view.remainingMs),
    };
    timingRef.current = nextTiming;
    setTiming(nextTiming);
    if (receivedAt < deadline) setPadMounted(true);
    if (next.kind === "retry-answer") return reread ? nextToSend(kept) : null;

    retry.current.tries = 0;
    setStalled(false);
    if (next.pending) return null;
    const send = nextToSend(kept);
    if (send) {
      if (!ending.current) showBusy("save");
      return send;
    }
    if (!ending.current) return null;
    ending.current = false;
    return { kind: "end" };
  }, [attempt, clockAt, keepAhead, now, onClosed, showBusy, spendBudget]);

  const run = useCallback(async (action: FactsAction | "continue" | "leave", auto = false, wait: "save" | "check" = "check") => {
    if (inFlight.current) return;
    const opensQuestion = action === "continue" || action === "leave";
    showBusy(opensQuestion ? "continue" : wait);
    try {
      if (opensQuestion) {
        markFactsContinued(attempt.attemptId);
        if (budget.current) budget.current.carry = false;
        gone.current ??= new AbortController();
        if (action === "leave") {
          const spent = spendBudget(false);
          await endFacts(attempt, spent.controller.signal);
          clearTimeout(spent.timer);
          if (!alive.current) return;
        }
        const reply = await readAttemptView(attempt, gone.current.signal);
        if (!alive.current) return;
        if (reply.ok) return onPlacement(reply.body);
        const terminal = closed(reply.error);
        if (terminal) return onClosed(terminal);
        return setContinueFailed(true);
      }
      let next = await step(action, auto);
      while (next) next = await step(next, true);
    } finally {
      inFlight.current = null;
      if (alive.current) setBusy(null);
    }
  }, [attempt, onClosed, onPlacement, showBusy, spendBudget, step]);

  // External (React StrictMode): detaches and re-attaches ref callbacks in one commit, so abort in-flight requests only on true unmount.
  const life = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    alive.current = true;
    return () => {
      alive.current = false;
      queueMicrotask(() => {
        if (alive.current) return;
        gone.current?.abort();
        if (!budget.current) return;
        clearTimeout(budget.current.timer);
        budget.current.controller.abort();
      });
    };
  }, []);

  const open = useCallback((node: HTMLElement | null) => {
    if (!node || opened.current) return;
    opened.current = true;
    void run(mode);
  }, [mode, run]);

  const running = screen.kind === "current" || screen.kind === "retry-answer" ? screen : null;
  const locked = busy === "check" || busy === "continue";
  const pendingAnswer = running?.pending ?? null;
  const timed = timedKinds.has(screen.kind) ? timing : null;
  const deadline = timed?.deadline;
  const checkAt = timed?.checkAt;
  const stopPending = screen.kind === "retry-read" ? screen.pending : pendingAnswer;
  const onFact = screen.kind === "current";
  const clockRef = useCallback((node: HTMLElement | null) => {
    if (!node || deadline === undefined || checkAt === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const crossing = onFact || now() < deadline;
    const schedule = () => {
      const remaining = deadline - now();
      timer = setTimeout(tick, remaining <= 0 ? 0 : remaining % 1000 || 1000);
    };
    const tick = () => {
      const at = now();
      setTime(at);
      if (at < deadline) return schedule();
      if (busy) return;
      const stop = stopBudget(crossing);
      if (!stop) return;
      if (checkAt >= stop.expiresAt) giveUp(stopPending);
      else if (at < checkAt) timer = setTimeout(tick, checkAt - at);
      else void run({ kind: "read", pending: stopPending }, true);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [busy, checkAt, deadline, giveUp, now, onFact, run, stopBudget, stopPending]);

  const stopped = screen.kind === "stopped" ? screen.view : null;
  const frozen = screen.kind === "damaged" ? screen.frozen : null;
  const remaining = deadline !== undefined ? Math.max(0, deadline - time) : stopped ? stopped.seconds * 1000 - stopped.elapsedMs : frozen?.remainingMs ?? 0;
  const saving = !stalled && remaining > 0 && (screen.kind === "retry-answer" || screen.kind === "retry-read") && screen.pending?.kind === "answer";
  const shown = ahead && (saving || screen.kind === "current") ? shownFact(ahead)
    : running && { fact: running.fact, position: running.view.position, waiting: pendingAnswer?.answer.response ?? null };
  const leaving = !shown?.fact || remaining === 0;
  const padRef = useCallback((node: HTMLDivElement | null) => {
    if (!node || !leaving) return;
    const timer = setTimeout(() => setPadMounted(false), PAD_FADE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  const fact = shown?.fact;
  const factKey = shown ? factKeyOf(shown) : "";
  const value = shown?.waiting ?? (factKey === draft.factKey ? draft.value : "");
  const editable = !!shown && shown.waiting === null && !leaving && !locked;
  const answerable = useCallback(() => {
    const save = inFlight.current;
    return editable && deadline !== undefined && now() < deadline && (!save || save === "save");
  }, [deadline, editable, now]);
  const press = useCallback((key: PadKey) => {
    if (!answerable()) return;
    setDraft((draft) => {
      const value = draft.factKey === factKey ? draft.value : "";
      return { factKey, value: value.length < 3 || key === "del" ? applyPadKey(value, key, digits) : value };
    });
  }, [answerable, factKey]);
  const position = shown?.position;
  const submit = useCallback(() => {
    const front = aheadRef.current;
    if (!answerable() || !value || !fact || !front || position !== front.view.position + front.queue.length) return;
    const at = now();
    const answer = { factId: fact.id, response: value, browserMs: Math.round(at - shownRef.current.at) };
    const next = { ...front, queue: [...front.queue, { position, answer, waitingSince: at }] };
    keepAhead(next, at);
    const send = nextToSend(next);
    if (onFact && send) void run(send, false, "save");
  }, [answerable, fact, keepAhead, now, onFact, position, run, value]);
  const keysRef = useAnswerKeys(press, submit, null);
  const seconds = stopped?.seconds ?? frozen?.seconds ?? timed?.seconds ?? null;

  const toQuestion = () => run(timed && now() < timed.deadline ? "leave" : "continue");
  const end = () => {
    const send = ahead && nextToSend(ahead);
    if (send) ending.current = true;
    if (inFlight.current === "save") return showBusy("check");
    return run(send ?? { kind: "end" });
  };
  const checkAgain = useCallback((auto: boolean, wait?: "save") => {
    if (screen.kind === "retry-answer") {
      const still = recoverFacts(screen.view, screen.pending, clockAt(now()));
      return run(still.kind === "retry-answer" ? screen.pending : { kind: "read", pending: screen.pending }, auto, wait);
    }
    if (screen.kind === "retry-read") return run({ kind: "read", pending: screen.pending }, auto, wait);
  }, [clockAt, now, run, screen]);
  const tryAgain = () => {
    if (continueFailed) return toQuestion();
    if (screen.kind === "retry-start") return run("start");
    if (ahead) keepAhead({ ...ahead, queue: waitFrom(ahead.queue, now()) }, now());
    return checkAgain(false);
  };
  const waitingSince = ahead?.queue[0]?.waitingSince;
  const savingRef = useCallback((node: HTMLElement | null) => {
    if (!node || busy || waitingSince === undefined) return;
    const giveUpAt = waitingSince + FACTS_RECOVERY_LIMIT_MS;
    const timer = setTimeout(() => {
      if (now() >= giveUpAt) setStalled(true);
      else void checkAgain(true, "save");
    }, Math.max(0, Math.min(retry.current.at, giveUpAt) - now()));
    return () => clearTimeout(timer);
  }, [busy, checkAgain, now, waitingSince]);
  const failure = continueFailed ? "continue" : screen.kind === "opening" || screen.kind === "damaged" ? null : screen;
  const unsaved = ahead?.queue.length ?? 0;
  const line = saving ? null : failureLine(failure, busy, unsaved);
  const answerNotice = screen.kind === "stopped" && screen.notice ? stoppedLine(screen.notice, unsaved) : null;
  const endUnchecked = screen.kind === "current" && screen.notice === "end-unchecked" && !leaving && !continueFailed;
  const toPlacement = (!!line && !continueFailed) || endUnchecked;
  const canEnd = (screen.kind === "current" || saving) && !leaving;
  const openingQuestion = busy === "continue" && !line;

  return (
    <div className="pv2-spot" ref={life}>
      <div className="pv2-keys" ref={editable ? keysRef : undefined}>
        <header className="pv2-spot-top" ref={clockRef}>
          <Wordmark />
          {seconds !== null && <div className="pv2-spot-center"><WarmupTimer milliseconds={remaining} total={seconds * 1000} /></div>}
          <span aria-hidden="true" />
        </header>
        <main className="pv2-stage" ref={open}>
          {stopped || screen.kind === "damaged" ? (
            <>
              <CheckDisc />
              <h1 className="pv2-question" tabIndex={-1} ref={focusOnShow}>Warm-up done.</h1>
              {screen.kind === "damaged" && <p className="pv2-question-note">{frozen ? "We couldn't check your warm-up answers." : "We couldn't open the warm-up."}</p>}
              {answerNotice && <p className="pv2-question-note" role="status">{answerNotice}</p>}
              <p className="pv2-question">Next come the placement questions. Take your time with each one.</p>
              {!continueFailed && <button type="button" className="pv2-btn pv2-facts-continue" disabled={!!busy} onClick={() => void run("continue")}>Continue →</button>}
            </>
          ) : fact && !leaving ? (
            <>
              <span className="pv2-eyebrow">Quick facts</span>
              <p className="pv2-facts-prompt">Answer as many as you can. Steady is better than fast.</p>
              <div className="pv2-answer pv2-fact" key={factKey} data-part="fact-prompt" tabIndex={-1} ref={focusOnShow}>
                <span>{fact.a} {fact.op === "-" ? "−" : fact.op} {fact.b} =</span>
                <span className="pv2-box pv2-fact-box is-on" role="status" aria-label="Your answer">{value}</span>
              </div>
            </>
          ) : !line && <p className="pv2-facts-prompt" role="status">{running ? "Finishing the warm-up…" : "Opening the warm-up…"}</p>}
          {saving && <p className="pv2-error" role="alert" ref={savingRef}>{shown?.waiting ? WAIT_FOR_SAVING : STILL_SAVING}</p>}
          {endUnchecked && !openingQuestion && <p className="pv2-error" role="alert">{END_UNCHECKED}</p>}
          {openingQuestion && <p className="pv2-facts-prompt" role="status">{OPENING_QUESTION}</p>}
          {line && (
            <>
              {line.alert ? <p className="pv2-error" role="alert">{line.text}</p> : <p className="pv2-facts-prompt" role="status">{line.text}</p>}
              <button type="button" className="pv2-btn" disabled={!!busy} onClick={() => void tryAgain()}>Try again →</button>
            </>
          )}
        </main>
        {padMounted && <AnswerPad ref={padRef} digitsOnly leaving={leaving} frozen={!editable} press={press} submit={submit} canSubmit={editable && !!value} allowed={() => editable} />}
        {(canEnd || toPlacement) && (
          <div className="pv2-under">
            {canEnd && <button type="button" className="pv2-quiet" disabled={locked} onClick={() => void end()}>End warm-up</button>}
            {toPlacement && <button type="button" className="pv2-quiet" disabled={!!busy} onClick={() => void toQuestion()}>Go to Question 1 →</button>}
          </div>
        )}
      </div>
    </div>
  );
}
