"use client";

// When the attempt can still be opened, blocked sessionStorage means a reload before the first placement answer asks for Continue again.
// With storage fully blocked on an anonymous attempt, a reload shows "This link does not open a test."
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
  END_UNCHECKED, failureLine, OPENING_QUESTION, recoverFacts, type FactsBusy, type FactsClock, type FactsRecovery, type PendingFacts,
} from "./placement-v2-facts-recovery";
import { AnswerPad, useAnswerKeys } from "./placement-v2-question";

export type ClosedStage = { name: "end" } | { name: "expired" } | { name: "missing" };
type ReadFacts = { kind: "read"; pending: PendingFacts | null };
type FactsAction = "start" | "resume" | PendingFacts | ReadFacts;
/** `frozen`: the warm-up had run, so its pill stays where the step could no longer be read. */
type Damaged = { kind: "damaged"; frozen: { seconds: number; remainingMs: number } | null };
type Screen = FactsRecovery | { kind: "opening" } | Damaged;
type Timing = { factKey: string; position: number; seconds: number; shownAt: number; deadline: number; checkAt: number };
/**
 * One 20-second budget: a press starts it, and the stop check that follows with no button in between spends the rest.
 * Crossing cutoff with no budget carried starts one for the stop check. The check never waits past its budget.
 */
type Budget = { controller: AbortController; expiresAt: number; timer: ReturnType<typeof setTimeout>; carry: boolean };

export const FACTS_READ_BACKOFF_MS = 250;
export const FACTS_RECOVERY_LIMIT_MS = 20_000;
const FACTS_READ_LIMIT = 2;
const PAD_FADE_MS = 180;
const answerNotices = {
  "answer-not-saved": "Your last answer wasn't saved.",
  "answer-unconfirmed": "We couldn't check if your last answer was saved.",
};
const monotonicNow = () => performance.now();
const digits = { decimal: false, minus: false };

/** The deadline a reply sent at `sentAt` reports: a running view's time left from when it was asked for. */
const reportedDeadline = (sentAt: number, view: FactsStepV2View | null) => view?.status === "running" ? sentAt + view.remainingMs : Infinity;
const factKeyOf = ({ view, fact }: Extract<FactsRecovery, { kind: "current" | "retry-answer" }>) => `${view.position}:${view.answerToken}:${fact.id}`;
/** Screens that keep the warm-up's clock: its fact, or a failure to read it. The stop check runs from any of them. */
const timedKinds = new Set<Screen["kind"]>(["current", "retry-answer", "retry-read"]);

const closed = (failure: string): ClosedStage | null => {
  if (failure === "attempt_finished") return { name: "end" };
  if (failure === "attempt_expired" || failure === "expired") return { name: "expired" };
  if (failure === "not_found") return { name: "missing" };
  return null;
};

function openBudget(now: () => number): Budget {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FACTS_RECOVERY_LIMIT_MS);
  return { controller, expiresAt: now() + FACTS_RECOVERY_LIMIT_MS, timer, carry: false };
}

/** Waits between reads; an abort (the budget ran out, or the screen closed) ends the wait at once. */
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

/** `clock`: the screen's clock as a reply sent at `sentAt` leaves it, so the reply is classified against the deadline it brings. */
interface FactsRequest { now: () => number; budget: Budget; clock: (sentAt: number, view: FactsStepV2View | null) => FactsClock; live: () => boolean }

/** Sends one action and reads until recoverFacts decides. Null once the screen has closed: nothing follows then. */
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
    // Not started, with nothing pending and the clock open: start it now, on a resume or a Try again alike.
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
  const inFlight = useRef(false);
  const opened = useRef(false);
  const alive = useRef(false);
  const budget = useRef<Budget | null>(null);
  /** Aborted once the screen has gone: Continue and Go to Question 1 read the placement view under it. */
  const gone = useRef<AbortController | null>(null);
  const timingRef = useRef<Timing | null>(null);

  /** Where the screen's clock stands at `at`, from the timing of the fact it last showed and any deadline a reply brings closer. */
  const clockAt = useCallback((at: number, reported = Infinity): FactsClock => {
    const shown = timingRef.current;
    const deadline = Math.min(shown?.deadline ?? Infinity, reported);
    return { closed: at >= deadline, stopFrom: shown && at >= shown.checkAt ? shown.position : null };
  }, []);

  /** A press starts a new budget. The automatic stop check spends what is left of one that ended with no button shown. */
  const spendBudget = useCallback((auto: boolean) => {
    const carried = budget.current;
    if (auto && carried?.carry) {
      carried.carry = false;
      return carried;
    }
    if (carried) clearTimeout(carried.timer);
    budget.current = openBudget(now);
    return budget.current;
  }, [now]);

  /** The stop check's budget: the one carried on, or a new one when cutoff is crossed with buttons still shown. */
  const stopBudget = useCallback((crossing: boolean) => {
    if (budget.current?.carry) return budget.current;
    if (!crossing) return null;
    const opened = spendBudget(false);
    opened.carry = true;
    return opened;
  }, [spendBudget]);

  /** The stop check cannot finish inside its budget: show Try again and Go to Question 1 now instead of waiting. */
  const giveUp = useCallback((pending: PendingFacts | null) => {
    const spent = budget.current;
    if (spent) {
      clearTimeout(spent.timer);
      spent.carry = false;
    }
    setScreen({ kind: "retry-read", pending, closed: true });
  }, []);

  /** "leave": Question 1 while the warm-up's clock still runs, so the warm-up is ended first. */
  const run = useCallback(async (action: FactsAction | "continue" | "leave", auto = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    const opensQuestion = action === "continue" || action === "leave";
    setBusy(opensQuestion ? "continue" : "check");
    try {
      if (opensQuestion) {
        markFactsContinued(attempt.attemptId);
        // The child chose Question 1: no stop check follows from here.
        if (budget.current) budget.current.carry = false;
        gone.current ??= new AbortController();
        if (action === "leave") {
          // The End keeps the warm-up's result where the child left it. Whatever it gives, within its budget, Question 1 opens next.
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

      const spent = spendBudget(auto);
      const clock = (sentAt: number, view: FactsStepV2View | null) => clockAt(now(), reportedDeadline(sentAt, view));
      const result = await requestFacts(attempt, action, { now, budget: spent, clock, live: () => alive.current });
      if (!result) return;
      const { reply, next, sentAt } = result;
      const receivedAt = now();
      const shown = timingRef.current;
      const deadline = next.kind === "current" || next.kind === "retry-answer" ? Math.min(shown?.deadline ?? Infinity, reportedDeadline(sentAt, next.view)) : null;
      // Only a closed pad waiting for the stop check carries the budget on; any button ends it.
      spent.carry = next.kind === "current" && deadline !== null && receivedAt >= deadline;
      if (!spent.carry) clearTimeout(spent.timer);
      setTime(receivedAt);
      if (!reply.ok) {
        const terminal = closed(reply.error);
        if (terminal) return onClosed(terminal);
        if (reply.error === "facts_damaged") {
          const frozen = shown && { seconds: shown.seconds, remainingMs: Math.max(0, shown.deadline - receivedAt) };
          return setScreen({ kind: "damaged", frozen });
        }
      }
      setScreen(next);
      if (deadline === null || (next.kind !== "current" && next.kind !== "retry-answer")) return;

      const factKey = factKeyOf(next);
      // The server sampled between send and receipt. Close the pad at the earliest deadline and check at the latest.
      const nextTiming = {
        factKey,
        position: next.view.position,
        seconds: next.view.seconds,
        shownAt: shown?.factKey === factKey ? shown.shownAt : receivedAt,
        deadline,
        checkAt: Math.min(shown?.checkAt ?? Infinity, receivedAt + next.view.remainingMs),
      };
      timingRef.current = nextTiming;
      setTiming(nextTiming);
      if (receivedAt < deadline) setPadMounted(true);
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(null);
    }
  }, [attempt, clockAt, now, onClosed, onPlacement, spendBudget]);

  // StrictMode detaches and attaches refs again in one commit, so a request is aborted only if the screen stays gone.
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
  const pendingAnswer = running?.pending ?? null;
  const timed = timedKinds.has(screen.kind) ? timing : null;
  const deadline = timed?.deadline;
  const checkAt = timed?.checkAt;
  const stopPending = screen.kind === "retry-read" ? screen.pending : pendingAnswer;
  const onFact = screen.kind === "current";
  const clockRef = useCallback((node: HTMLElement | null) => {
    if (!node || deadline === undefined || checkAt === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    // A failure screen checks for the stop only when it sees cutoff come; one shown after cutoff waits for the child.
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
  const leaving = !running || remaining === 0;
  const padRef = useCallback((node: HTMLDivElement | null) => {
    if (!node || !leaving) return;
    const timer = setTimeout(() => setPadMounted(false), PAD_FADE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  const fact = running?.fact;
  const factKey = running ? factKeyOf(running) : "";
  const value = pendingAnswer?.answer.response ?? (factKey === draft.factKey ? draft.value : "");
  const editable = screen.kind === "current" && !pendingAnswer && !leaving && !busy;
  const press = useCallback((key: PadKey) => {
    if (!editable || deadline === undefined || inFlight.current || now() >= deadline) return;
    setDraft((draft) => {
      const value = draft.factKey === factKey ? draft.value : "";
      return { factKey, value: value.length < 3 || key === "del" ? applyPadKey(value, key, digits) : value };
    });
  }, [deadline, editable, factKey, now]);
  const submit = useCallback(() => {
    if (!editable || !value || !running || !timing || now() >= timing.deadline) return;
    void run({
      kind: "answer",
      position: running.view.position,
      answer: { factId: running.fact.id, response: value, answerToken: running.view.answerToken, browserMs: Math.round(now() - timing.shownAt) },
    });
  }, [editable, now, run, running, timing, value]);
  const keysRef = useAnswerKeys(press, submit, null);
  const seconds = stopped?.seconds ?? frozen?.seconds ?? timed?.seconds ?? null;

  /** Question 1 from any screen: a warm-up whose clock still runs is ended on the way. */
  const toQuestion = () => run(timed && now() < timed.deadline ? "leave" : "continue");
  const tryAgain = () => {
    if (continueFailed) return toQuestion();
    if (screen.kind === "retry-start") return run("start");
    if (screen.kind === "retry-answer") {
      // The same snapshot at the clock's time now: once the pad has closed, the answer is checked, never sent again.
      const still = recoverFacts(screen.view, screen.pending, clockAt(now()));
      return run(still.kind === "retry-answer" ? screen.pending : { kind: "read", pending: screen.pending });
    }
    if (screen.kind === "retry-read") return run({ kind: "read", pending: screen.pending });
  };
  const failure = continueFailed ? "continue" : screen.kind === "opening" || screen.kind === "damaged" ? null : screen;
  const line = failureLine(failure, busy);
  const answerNotice = screen.kind === "stopped" && screen.notice ? answerNotices[screen.notice] : null;
  const endUnchecked = screen.kind === "current" && screen.notice === "end-unchecked" && !leaving && !continueFailed;
  // Every failure offers Question 1, an End whose reply was lost included.
  const toPlacement = (!!line && !continueFailed) || endUnchecked;
  const canEnd = screen.kind === "current" && !leaving;
  // Continue and Go to Question 1 say what is happening while they wait, as Try again does.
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
            {canEnd && <button type="button" className="pv2-quiet" disabled={!!busy} onClick={() => void run({ kind: "end" })}>End warm-up</button>}
            {toPlacement && <button type="button" className="pv2-quiet" disabled={!!busy} onClick={() => void toQuestion()}>Go to Question 1 →</button>}
          </div>
        )}
      </div>
    </div>
  );
}
