"use client";

import { useCallback, useRef, useState } from "react";
import type { FactsStepV2View, RunningFactsV2View } from "@/lib/assessment-v2-attempt/facts-step";
import {
  endFacts, readAttemptView, readFactsWithBackoff, startFacts, submitFact, type AttemptRef, type FactAnswerBody, type V2Reply,
} from "@/lib/assessment-v2-attempt/test-client";
import { applyPadKey, type PadKey } from "@/lib/assessment-v2-attempt/test-screen";
import type { AttemptV2View } from "@/lib/assessment-v2-attempt/types";
import { CheckDisc, focusOnShow, Wordmark } from "./placement-v2-desk";
import { AnswerPad, useAnswerKeys } from "./placement-v2-question";

export type ClosedStage = { name: "end" } | { name: "expired" } | { name: "missing" };
type Action = "start" | "resume" | "read" | "end" | "continue" | { answer: FactAnswerBody; deadline: number };
type Retry = "start" | "read" | "continue";
type Running = { view: RunningFactsV2View; shownAt: number; deadline: number };
type Stopped = Extract<FactsStepV2View, { status: "ended" }>;

const PAD_FADE_MS = 180;
const WARMUP_ERROR = "Something went wrong opening the warm-up. Try again.";
const CONTINUE_ERROR = "Something went wrong opening the placement questions. Try again.";
const monotonicNow = () => performance.now();
const digits = { decimal: false, minus: false };

const closed = (failure: string): ClosedStage | null => {
  if (failure === "attempt_finished") return { name: "end" };
  if (failure === "attempt_expired" || failure === "expired") return { name: "expired" };
  if (failure === "not_found") return { name: "missing" };
  return null;
};

async function requestFacts(attempt: AttemptRef, action: Exclude<Action, "continue">): Promise<V2Reply<FactsStepV2View>> {
  if (action === "read" || action === "resume") {
    const read = await readFactsWithBackoff(attempt);
    if (action !== "resume" || !read.ok || read.body.status !== "not_started") return read;
    return startFacts(attempt);
  }
  if (typeof action === "object") return submitFact(attempt, action.answer);
  return action === "end" ? endFacts(attempt) : startFacts(attempt);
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
  const [running, setRunning] = useState<Running | null>(null);
  const [stopped, setStopped] = useState<Stopped | "damaged" | null>(null);
  const [time, setTime] = useState(0);
  const [draft, setDraft] = useState({ factId: "", value: "" });
  const [padMounted, setPadMounted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<Retry | null>(null);
  const inFlight = useRef(false);
  const opened = useRef(false);

  const run = useCallback(async (action: Action) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setRetry(null);
    try {
      if (action === "continue") {
        const reply = await readAttemptView(attempt);
        if (reply.ok) return onPlacement(reply.body);
        const terminal = closed(reply.error);
        if (terminal) return onClosed(terminal);
        return setRetry("continue");
      }

      let reply = await requestFacts(attempt, action);
      let sampledAt = now();
      let oldDeadline = typeof action === "object" ? action.deadline : Infinity;
      const uncertainWrite = !reply.ok && action !== "read" && action !== "resume" && !closed(reply.error) && reply.error !== "facts_damaged";
      const staleClock = reply.ok && reply.body.status === "running" && sampledAt >= oldDeadline;
      // A write may have succeeded despite a failed response. A slow response may also report a clock from before
      // the countdown reached zero. In either case, read the server once before opening the pad again.
      if (uncertainWrite || staleClock) {
        reply = await readFactsWithBackoff(attempt);
        sampledAt = now();
        oldDeadline = Infinity;
      }
      if (!reply.ok) {
        const terminal = closed(reply.error);
        if (terminal) return onClosed(terminal);
        if (reply.error === "facts_damaged") {
          setRunning(null);
          return setStopped("damaged");
        }
        return setRetry("read");
      }
      const view = reply.body;
      if (view.status === "not_started") return setRetry("start");
      if (view.status === "ended") {
        setRunning(null);
        return setStopped(view);
      }
      setTime(sampledAt);
      setRunning({ view, shownAt: sampledAt, deadline: Math.min(oldDeadline, sampledAt + view.remainingMs) });
      setPadMounted(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [attempt, now, onClosed, onPlacement]);

  const open = useCallback((node: HTMLDivElement | null) => {
    if (!node || opened.current) return;
    opened.current = true;
    void run(mode);
  }, [mode, run]);

  const deadline = running?.deadline;
  const clockRef = useCallback((node: HTMLElement | null) => {
    if (!node || deadline === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const remaining = deadline - now();
      // Wake at the next visible second boundary, or immediately when the tab wakes up past the deadline.
      timer = setTimeout(tick, remaining <= 0 ? 0 : remaining % 1000 || 1000);
    };
    const tick = () => {
      const at = now();
      setTime(at);
      if (at < deadline) schedule();
      else if (!retry) void run("read");
    };
    schedule();
    return () => clearTimeout(timer);
  }, [deadline, now, retry, run]);

  const remaining = running ? Math.max(0, running.deadline - time) : stopped && stopped !== "damaged" ? stopped.seconds * 1000 - stopped.elapsedMs : 0;
  const leaving = !running || remaining === 0;
  const padRef = useCallback((node: HTMLDivElement | null) => {
    if (!node || !leaving) return;
    const timer = setTimeout(() => setPadMounted(false), PAD_FADE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  const fact = running?.view.facts[0];
  const value = fact?.id === draft.factId ? draft.value : "";
  const editable = !!fact && !leaving && !busy && !retry;
  const press = useCallback((key: PadKey) => {
    if (!editable || !fact || deadline === undefined || inFlight.current || now() >= deadline) return;
    setDraft((draft) => {
      const value = draft.factId === fact.id ? draft.value : "";
      return { factId: fact.id, value: value.length < 3 || key === "del" ? applyPadKey(value, key, digits) : value };
    });
  }, [deadline, editable, fact, now]);
  const submit = useCallback(() => {
    if (!editable || !value || !running || !fact || now() >= running.deadline) return;
    void run({
      deadline: running.deadline,
      answer: { factId: fact.id, response: value, answerToken: running.view.answerToken, browserMs: Math.round(now() - running.shownAt) },
    });
  }, [editable, fact, now, run, running, value]);
  const keysRef = useAnswerKeys(press, submit, null);
  const seconds = running?.view.seconds ?? (stopped && stopped !== "damaged" ? stopped.seconds : null);

  return (
    <div className="pv2-spot" ref={open}>
      <div className="pv2-keys" ref={editable ? keysRef : undefined}>
        <header className="pv2-spot-top" ref={clockRef}>
          <Wordmark />
          {seconds !== null && <div className="pv2-spot-center"><WarmupTimer milliseconds={remaining} total={seconds * 1000} /></div>}
          <span aria-hidden="true" />
        </header>
        <main className="pv2-stage">
          {stopped ? (
            <>
              <CheckDisc />
              <h1 className="pv2-question" tabIndex={-1} ref={focusOnShow}>Warm-up done.</h1>
              {stopped === "damaged" && <p className="pv2-question-note">We couldn&apos;t open the warm-up.</p>}
              <p className="pv2-facts-prompt">Next come the placement questions. Take your time with each one.</p>
              {!retry && <button type="button" className="pv2-btn pv2-facts-continue" disabled={busy} onClick={() => void run("continue")}>Continue →</button>}
            </>
          ) : fact && !leaving ? (
            <>
              <span className="pv2-eyebrow">Quick facts</span>
              <p className="pv2-facts-prompt">Answer as many as you can. Steady is better than fast.</p>
              <div className="pv2-answer pv2-fact" key={fact.id} data-part="fact-prompt" tabIndex={-1} ref={focusOnShow}>
                <span>{fact.a} {fact.op === "-" ? "−" : fact.op} {fact.b} =</span>
                <span className="pv2-box pv2-fact-box is-on" role="status" aria-label="Your answer">{value}</span>
              </div>
            </>
          ) : !retry && <p className="pv2-facts-prompt" role="status">{running ? "Finishing the warm-up…" : "Opening the warm-up…"}</p>}
          {retry && (
            <>
              <p className="pv2-error" role="alert">{retry === "continue" ? CONTINUE_ERROR : WARMUP_ERROR}</p>
              <button type="button" className="pv2-btn" onClick={() => void run(retry)}>Try again →</button>
            </>
          )}
        </main>
        {padMounted && <AnswerPad ref={padRef} digitsOnly leaving={leaving} frozen={!editable} press={press} submit={submit} canSubmit={editable && !!value} allowed={() => editable} />}
        {!leaving && !retry && <div className="pv2-under"><button type="button" className="pv2-quiet" disabled={busy} onClick={() => void run("end")}>End warm-up</button></div>}
      </div>
    </div>
  );
}
