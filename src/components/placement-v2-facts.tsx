"use client";

import { useCallback, useRef, useState } from "react";
import type { FactsStepV2View, RunningFactsV2View } from "@/lib/assessment-v2-attempt/facts-step";
import { markFactsContinued } from "@/lib/assessment-v2-attempt/resume-client";
import {
  endFacts, readAttemptView, readFactsWithBackoff, startFacts, submitFact, type AttemptRef, type FactAnswerBody, type V2Reply,
} from "@/lib/assessment-v2-attempt/test-client";
import { applyPadKey, type PadKey } from "@/lib/assessment-v2-attempt/test-screen";
import type { AttemptV2View } from "@/lib/assessment-v2-attempt/types";
import { CheckDisc, focusOnShow, Wordmark } from "./placement-v2-desk";
import { AnswerPad, useAnswerKeys } from "./placement-v2-question";

export type ClosedStage = { name: "end" } | { name: "expired" } | { name: "missing" };
type PendingFact = { answer: FactAnswerBody; position: number };
type Retry = "start" | "read" | "continue" | { kind: "answer" | "recover"; pending: PendingFact };
type Action = Retry | "resume" | "end";
type Running = { view: RunningFactsV2View; shownAt: number; deadline: number; checkAt: number };
type Stopped = Extract<FactsStepV2View, { status: "ended" }>;

const PAD_FADE_MS = 180;
const WARMUP_ERROR = "Something went wrong opening the warm-up. Try again.";
const CONTINUE_ERROR = "Something went wrong opening the placement questions. Try again.";
const SAVE_ERROR = "We couldn't confirm your answer. Try again.";
const monotonicNow = () => performance.now();
const digits = { decimal: false, minus: false };

const closed = (failure: string): ClosedStage | null => {
  if (failure === "attempt_finished") return { name: "end" };
  if (failure === "attempt_expired" || failure === "expired") return { name: "expired" };
  if (failure === "not_found") return { name: "missing" };
  return null;
};

async function requestFacts(attempt: AttemptRef, action: "read" | "resume" | "start" | "end" | FactAnswerBody, now: () => number) {
  const sample = async (request: () => Promise<V2Reply<FactsStepV2View>>) => {
    const sentAt = now();
    return { sentAt, reply: await request() };
  };
  if (action === "read" || action === "resume") {
    const read = await sample(() => readFactsWithBackoff(attempt));
    if (action !== "resume" || !read.reply.ok || read.reply.body.status !== "not_started") return read;
  }
  return sample(() => typeof action === "object" ? submitFact(attempt, action) : action === "end" ? endFacts(attempt) : startFacts(attempt));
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
  const [answerNotice, setAnswerNotice] = useState<string | null>(null);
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
        markFactsContinued(attempt.attemptId);
        const reply = await readAttemptView(attempt);
        if (reply.ok) return onPlacement(reply.body);
        const terminal = closed(reply.error);
        if (terminal) return onClosed(terminal);
        return setRetry("continue");
      }

      const pending = typeof action === "object" ? action.pending : null;
      const request = typeof action === "object" ? (action.kind === "answer" ? action.pending.answer : "read") : action;
      let { reply, sentAt } = await requestFacts(attempt, request, now);
      // A failed write may have reached the server. Read before deciding whether the same answer needs a retry.
      if (!reply.ok && request !== "read" && request !== "resume" && !closed(reply.error) && reply.error !== "facts_damaged") {
        if (pending && (reply.error === "step_ended" || reply.error === "step_full")) {
          setAnswerNotice("Your last answer wasn't saved.");
        }
        ({ reply, sentAt } = await requestFacts(attempt, "read", now));
      }
      const retryRead: Retry = pending ? { kind: "recover", pending } : "read";
      if (!reply.ok) {
        const terminal = closed(reply.error);
        if (terminal) return onClosed(terminal);
        if (reply.error === "facts_damaged") {
          setRunning(null);
          return setStopped("damaged");
        }
        return setRetry(retryRead);
      }
      const view = reply.body;
      if (view.status === "not_started") return setRetry(pending ? retryRead : "start");
      if (view.status === "ended") {
        if (pending && view.answered <= pending.position) {
          setAnswerNotice((notice) => notice ?? "We couldn't confirm your last answer.");
        }
        setRunning(null);
        return setStopped(view);
      }
      if (pending && view.answered <= pending.position) setRetry({ kind: "answer", pending });
      const receivedAt = now();
      const deadline = Math.min(running?.deadline ?? Infinity, sentAt + view.remainingMs);
      setTime(receivedAt);
      setRunning({
        view,
        shownAt: running?.view.answered === view.answered ? running.shownAt : receivedAt,
        // The server sampled between send and receipt. Close the pad at the earliest deadline and check for the
        // stored stop at the latest, when the server's remaining time has elapsed even with a slow reply.
        deadline,
        checkAt: receivedAt + view.remainingMs,
      });
      if (receivedAt < deadline) setPadMounted(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [attempt, now, onClosed, onPlacement, running]);

  const open = useCallback((node: HTMLDivElement | null) => {
    if (!node || opened.current) return;
    opened.current = true;
    void run(mode);
  }, [mode, run]);

  const deadline = running?.deadline;
  const checkAt = running?.checkAt;
  const clockRef = useCallback((node: HTMLElement | null) => {
    if (!node || deadline === undefined || checkAt === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const remaining = deadline - now();
      timer = setTimeout(tick, remaining <= 0 ? 0 : remaining % 1000 || 1000);
    };
    const tick = () => {
      const at = now();
      setTime(at);
      if (at < deadline) schedule();
      else if (!busy && !retry) {
        if (at < checkAt) timer = setTimeout(tick, checkAt - at);
        else void run("read");
      }
    };
    schedule();
    return () => clearTimeout(timer);
  }, [busy, checkAt, deadline, now, retry, run]);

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
      kind: "answer",
      pending: {
        position: running.view.answered,
        answer: { factId: fact.id, response: value, answerToken: running.view.answerToken, browserMs: Math.round(now() - running.shownAt) },
      },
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
              {answerNotice && <p className="pv2-question-note" role="status">{answerNotice}</p>}
              <p className="pv2-question">Next come the placement questions. Take your time with each one.</p>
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
              <p className="pv2-error" role="alert">{retry === "continue" ? CONTINUE_ERROR : typeof retry === "object" ? SAVE_ERROR : WARMUP_ERROR}</p>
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
