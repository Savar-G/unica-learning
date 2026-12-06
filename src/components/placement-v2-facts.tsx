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
import { recoverFacts, type FactsRecovery, type PendingFacts } from "./placement-v2-facts-recovery";
import { AnswerPad, useAnswerKeys } from "./placement-v2-question";

export type ClosedStage = { name: "end" } | { name: "expired" } | { name: "missing" };
type ReadFacts = { kind: "read"; pending: PendingFacts | null; stopFrom: number | null };
type FactsAction = "start" | "resume" | PendingFacts | ReadFacts;
type Screen = FactsRecovery | { kind: "opening" } | { kind: "damaged" };
type Timing = { factKey: string; position: number; shownAt: number; deadline: number; checkAt: number };

export const FACTS_READ_BACKOFF_MS = 250;
const FACTS_READ_LIMIT = 2;
const FACTS_RECOVERY_LIMIT_MS = 20_000;
const PAD_FADE_MS = 180;
const WARMUP_ERROR = "Something went wrong opening the warm-up. Try again.";
const CONTINUE_ERROR = "Something went wrong opening the placement questions. Try again.";
const SAVE_ERROR = "We couldn't confirm your answer. Try again.";
const STOP_ERROR = "We couldn't check if the warm-up ended. Try again.";
const answerNotices = {
  "answer-not-saved": "Your last answer wasn't saved.",
  "answer-unconfirmed": "We couldn't confirm your last answer.",
};
const monotonicNow = () => performance.now();
const digits = { decimal: false, minus: false };

const factKeyOf = ({ view, fact }: Extract<FactsRecovery, { kind: "current" | "retry-answer" }>) => `${view.position}:${view.answerToken}:${fact.id}`;

function recoveryError(screen: Screen, checkingStop: boolean): string | null {
  if (screen.kind === "retry-start") return WARMUP_ERROR;
  if (screen.kind === "retry-answer") return SAVE_ERROR;
  if (screen.kind !== "retry-read") return null;
  if (screen.pending?.kind === "answer") return SAVE_ERROR;
  return screen.pending?.kind === "end" || checkingStop ? STOP_ERROR : WARMUP_ERROR;
}

const closed = (failure: string): ClosedStage | null => {
  if (failure === "attempt_finished") return { name: "end" };
  if (failure === "attempt_expired" || failure === "expired") return { name: "expired" };
  if (failure === "not_found") return { name: "missing" };
  return null;
};

async function requestFacts(attempt: AttemptRef, action: FactsAction, now: () => number) {
  const budget = new AbortController();
  const expiresAt = now() + FACTS_RECOVERY_LIMIT_MS;
  const timer = setTimeout(() => budget.abort(), FACTS_RECOVERY_LIMIT_MS);
  const { signal } = budget;
  const sample = async (request: () => Promise<V2Reply<FactsStepV2View>>) => {
    const sentAt = now();
    return { sentAt, reply: await request() };
  };
  const read = async (pending: PendingFacts | null, stopFrom: number | null = null) => {
    for (let count = 1; ; count++) {
      const result = await sample(() => readFacts(attempt, signal));
      const { reply } = result;
      const next = recoverFacts(reply.ok ? reply.body : null, pending, {
        stopFrom, count, limit: FACTS_READ_LIMIT, busy: !reply.ok && reply.error === "busy",
      });
      if (next.kind !== "poll") return { ...result, next };
      const delay = Math.min(FACTS_READ_BACKOFF_MS, expiresAt - now());
      if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
  };
  try {
    if (typeof action === "object" && action.kind === "read") return await read(action.pending, action.stopFrom);
    if (action === "resume") {
      const initial = await read(null);
      if (initial.next.kind !== "retry-start") return initial;
    }

    const write = await sample(() => {
      if (typeof action === "string") return startFacts(attempt, signal);
      return action.kind === "answer" ? submitFact(attempt, action.answer, signal) : endFacts(attempt, signal);
    });
    const { reply } = write;
    if (reply.ok || closed(reply.error) || reply.error === "facts_damaged") {
      return { ...write, next: recoverFacts(reply.ok ? reply.body : null, null) };
    }
    return await read(typeof action === "object" ? action : null);
  } finally {
    clearTimeout(timer);
  }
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
  const [busy, setBusy] = useState(false);
  const [continueFailed, setContinueFailed] = useState(false);
  const inFlight = useRef(false);
  const opened = useRef(false);

  const run = useCallback(async (action: FactsAction | "continue") => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      if (action === "continue") {
        markFactsContinued(attempt.attemptId);
        const reply = await readAttemptView(attempt);
        if (reply.ok) return onPlacement(reply.body);
        const terminal = closed(reply.error);
        if (terminal) return onClosed(terminal);
        return setContinueFailed(true);
      }

      const { reply, next, sentAt } = await requestFacts(attempt, action, now);
      if (!reply.ok) {
        const terminal = closed(reply.error);
        if (terminal) return onClosed(terminal);
        if (reply.error === "facts_damaged") return setScreen({ kind: "damaged" });
      }
      setScreen(next);
      if (next.kind !== "current" && next.kind !== "retry-answer") return;

      const receivedAt = now();
      const factKey = factKeyOf(next);
      const deadline = Math.min(timing?.deadline ?? Infinity, sentAt + next.view.remainingMs);
      setTime(receivedAt);
      // The server sampled between send and receipt. Close the pad at the earliest deadline and check at the latest.
      setTiming({
        factKey,
        position: next.view.position,
        shownAt: timing?.factKey === factKey ? timing.shownAt : receivedAt,
        deadline,
        checkAt: Math.min(timing?.checkAt ?? Infinity, receivedAt + next.view.remainingMs),
      });
      if (receivedAt < deadline) setPadMounted(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [attempt, now, onClosed, onPlacement, timing]);

  const open = useCallback((node: HTMLDivElement | null) => {
    if (!node || opened.current) return;
    opened.current = true;
    void run(mode);
  }, [mode, run]);

  const running = screen.kind === "current" || screen.kind === "retry-answer" ? screen : null;
  const pendingAnswer = screen.kind === "retry-answer" ? screen.pending : null;
  const runningPosition = running?.view.position;
  const deadline = running ? timing?.deadline : undefined;
  const checkAt = running ? timing?.checkAt : undefined;
  const clockRef = useCallback((node: HTMLElement | null) => {
    if (!node || runningPosition === undefined || deadline === undefined || checkAt === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const remaining = deadline - now();
      timer = setTimeout(tick, remaining <= 0 ? 0 : remaining % 1000 || 1000);
    };
    const tick = () => {
      const at = now();
      setTime(at);
      if (at < deadline) schedule();
      else if (!busy) {
        if (at < checkAt) timer = setTimeout(tick, checkAt - at);
        else void run({ kind: "read", pending: pendingAnswer, stopFrom: runningPosition });
      }
    };
    schedule();
    return () => clearTimeout(timer);
  }, [busy, checkAt, deadline, now, pendingAnswer, run, runningPosition]);

  const stopped = screen.kind === "stopped" ? screen.view : null;
  const remaining = deadline !== undefined ? Math.max(0, deadline - time) : stopped ? stopped.seconds * 1000 - stopped.elapsedMs : 0;
  const leaving = !running || remaining === 0;
  const padRef = useCallback((node: HTMLDivElement | null) => {
    if (!node || !leaving) return;
    const timer = setTimeout(() => setPadMounted(false), PAD_FADE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  const fact = running?.fact;
  const factKey = running ? factKeyOf(running) : "";
  const value = pendingAnswer?.answer.response ?? (factKey === draft.factKey ? draft.value : "");
  const editable = screen.kind === "current" && !leaving && !busy;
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
  const seconds = running?.view.seconds ?? stopped?.seconds ?? null;

  const tryAgain = () => {
    if (continueFailed) return run("continue");
    if (screen.kind === "retry-start") return run("start");
    if (screen.kind === "retry-answer" && timing && now() < timing.deadline) return run(screen.pending);
    if (screen.kind === "retry-read" || screen.kind === "retry-answer") {
      return run({ kind: "read", pending: screen.pending, stopFrom: timing && now() >= timing.checkAt ? timing.position : null });
    }
  };
  const retryMessage = continueFailed ? CONTINUE_ERROR : recoveryError(screen, timing !== null && time >= timing.deadline);
  const answerNotice = screen.kind === "stopped" && screen.notice ? answerNotices[screen.notice] : null;
  const endNotApplied = screen.kind === "current" && screen.notice === "end-not-applied";

  return (
    <div className="pv2-spot" ref={open}>
      <div className="pv2-keys" ref={editable ? keysRef : undefined}>
        <header className="pv2-spot-top" ref={clockRef}>
          <Wordmark />
          {seconds !== null && <div className="pv2-spot-center"><WarmupTimer milliseconds={remaining} total={seconds * 1000} /></div>}
          <span aria-hidden="true" />
        </header>
        <main className="pv2-stage">
          {stopped || screen.kind === "damaged" ? (
            <>
              <CheckDisc />
              <h1 className="pv2-question" tabIndex={-1} ref={focusOnShow}>Warm-up done.</h1>
              {screen.kind === "damaged" && <p className="pv2-question-note">We couldn&apos;t open the warm-up.</p>}
              {answerNotice && <p className="pv2-question-note" role="status">{answerNotice}</p>}
              <p className="pv2-question">Next come the placement questions. Take your time with each one.</p>
              {!continueFailed && <button type="button" className="pv2-btn pv2-facts-continue" disabled={busy} onClick={() => void run("continue")}>Continue →</button>}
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
          ) : !retryMessage && !endNotApplied && <p className="pv2-facts-prompt" role="status">{running ? "Finishing the warm-up…" : "Opening the warm-up…"}</p>}
          {endNotApplied && <p className="pv2-error" role="alert">The warm-up didn&apos;t end. Press End warm-up to try again.</p>}
          {retryMessage && (
            <>
              <p className="pv2-error" role="alert">{retryMessage}</p>
              <button type="button" className="pv2-btn" disabled={busy} onClick={() => void tryAgain()}>Try again →</button>
            </>
          )}
        </main>
        {padMounted && <AnswerPad ref={padRef} digitsOnly leaving={leaving} frozen={!editable} press={press} submit={submit} canSubmit={editable && !!value} allowed={() => editable} />}
        {screen.kind === "current" && (!leaving || endNotApplied) && <div className="pv2-under"><button type="button" className="pv2-quiet" disabled={busy} onClick={() => void run({ kind: "end" })}>End warm-up</button></div>}
      </div>
    </div>
  );
}
