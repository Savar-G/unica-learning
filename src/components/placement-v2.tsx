"use client";

import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { hasContinuedFacts, readTabToken, resolveResumeState, saveLocalChildName, saveTabToken, type NameStorage } from "@/lib/assessment-v2-attempt/resume-client";
import { serverBoxes } from "@/lib/assessment-v2-attempt/test-screen";
import { gradeIsLive } from "@/lib/assessment-v2-attempt/live-levels";
import type { PlacementLevelRange } from "@/lib/assessment-v2";
import {
  attemptPath, finishedTestOf, readAttemptView, startAttempt, submitAnswer, type AttemptRef, type FinishedTest, type InProgressView, type ReportAccount,
  type ResumeOpening, type V2Reply,
} from "@/lib/assessment-v2-attempt/test-client";
import type { AttemptV2View } from "@/lib/assessment-v2-attempt/types";
import { channelOf, placementFunnel } from "@/lib/assessment-v2-attempt/funnel";
import { NameScreen, NoticeScreen, OpenFailedScreen, PlacementFrame, RulesScreen, StartScreen } from "@/components/placement-v2-desk";
import { PlacementFacts, type ClosedStage } from "@/components/placement-v2-facts";
import { FINISH_LATER, FinishLater } from "@/components/placement-v2-later";
import { QuestionScreen, type AnswerTiming } from "@/components/placement-v2-question";
import { AssessmentWaitlist } from "@/components/assessment-waitlist";

const ParentFinish = dynamic(() => import("@/components/placement-v2-parent").then((m) => m.ParentFinish));

export const SAVE_FAILED = "Something went wrong, and your answer is not saved yet. Press Submit to try again.";
export const START_FAILED = "Something went wrong, and the test did not start. Press the button to try again.";
export const OPEN_FAILED = "Something went wrong, and the test did not open. Press the button to try again.";
export const TAB_NOT_KEPT = `This browser cannot keep the test open after a reload. To stop for now, use "${FINISH_LATER}".`;

type Stage =
  | { name: "start" }
  | { name: "waitlist"; grade: number }
  | { name: "rules" }
  | { name: "opening" }
  | { name: "facts"; mode: "start" | "resume" }
  | { name: "question"; view: InProgressView }
  | ClosedStage;

interface Pending { questionId: string; values: string[]; timing: AnswerTiming }

export type PlacementTestProps = { phone: boolean; account?: ReportAccount | null } & (
  { mode: "new"; liveGrades?: PlacementLevelRange | null; waitlistGrade?: number } | { mode: "resume"; opening: ResumeOpening }
);

function browserStorage(kind: "localStorage" | "sessionStorage"): NameStorage | null {
  try {
    return window[kind];
  } catch {
    return null;
  }
}

const noSubscribe = () => () => {};

function useStoredName(attemptId: string | null): string | null | undefined {
  return useSyncExternalStore(
    noSubscribe,
    () => (attemptId ? resolveResumeState(attemptId, browserStorage("localStorage")).childFirstName : null),
    () => undefined,
  );
}

function stageOf(view: AttemptV2View): Stage {
  if (view.status === "completed") return { name: "end" };
  if (view.status === "expired") return { name: "expired" };
  return { name: "question", view };
}

function firstStage(opening: ResumeOpening): Stage {
  if (opening.kind === "test" && opening.view.answeredCount > 0) return stageOf(opening.view);
  if (opening.kind === "end") return { name: "end" };
  return { name: "opening" };
}

function resumedStage(view: AttemptV2View): Stage {
  return view.status === "in_progress" && view.answeredCount === 0 && !hasContinuedFacts(view.attemptId)
    ? { name: "facts", mode: "resume" }
    : stageOf(view);
}

const settled = (reply: V2Reply<AttemptV2View>) => reply.ok || reply.error === "bad_request" || reply.error === "expired";

export function PlacementTestV2(props: PlacementTestProps) {
  const opening = props.mode === "resume" ? props.opening : null;
  const [attempt, setAttempt] = useState<AttemptRef | null>(() => {
    if (opening?.kind === "test") return { attemptId: opening.attemptId, token: opening.token };
    if (opening?.kind === "end") return { attemptId: opening.attemptId, token: opening.token };
    return null;
  });
  const [stage, setStage] = useState<Stage>(() => {
    if (opening) return firstStage(opening);
    return props.mode === "new" && props.waitlistGrade !== undefined
      ? { name: "waitlist", grade: props.waitlistGrade }
      : { name: "start" };
  });
  const [grade, setGrade] = useState<number | null>(opening?.kind === "test" ? opening.view.grade : null);
  const [typedName, setTypedName] = useState("");
  const [nameDone, setNameDone] = useState(false);
  const storedName = useStoredName(opening?.attemptId ?? null);
  const savedName = opening && opening.kind !== "tab" ? opening.childName?.trim() || null : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [tabKept, setTabKept] = useState(true);
  const name = nameDone || !opening ? typedName.trim() : savedName ?? storedName;
  const waitlistGrade = props.mode === "new" && grade !== null && props.liveGrades && !gradeIsLive(grade, props.liveGrades) ? grade : null;

  const phone = props.phone;
  const finishedHere = useCallback((attemptId: string, done: FinishedTest) => placementFunnel.finished(attemptId, channelOf(phone), done), [phone]);

  const show = useCallback((view: AttemptV2View) => {
    if (view.status === "completed") finishedHere(view.attemptId, finishedTestOf(view));
    setStage(stageOf(view));
  }, [finishedHere]);

  const openFromTab = async (attemptId: string) => {
    const token = readTabToken(attemptId, browserStorage("sessionStorage"));
    if (!token) return setStage({ name: "missing" });
    const ref = { attemptId, token };
    setBusy(true);
    setError(null);
    const read = await readAttemptView(ref);
    setBusy(false);
    if (read.ok) {
      setAttempt(ref);
      setGrade(read.body.grade);
      if (read.body.status === "completed") finishedHere(ref.attemptId, finishedTestOf(read.body));
      return setStage(resumedStage(read.body));
    }
    if (read.error === "expired") return setStage({ name: "expired" });
    if (read.error === "not_found") return setStage({ name: "missing" });
    setError(OPEN_FAILED);
  };

  const arrived = useRef(false);
  const onFrame = (node: HTMLDivElement | null) => {
    if (!node || !opening || arrived.current) return;
    arrived.current = true;
    if (opening.kind !== "tab" && opening.token && !saveTabToken(opening.attemptId, opening.token, browserStorage("sessionStorage"))) setTabKept(false);
    if (new URLSearchParams(window.location.search).has("token")) window.history.replaceState(window.history.state, "", attemptPath(opening.attemptId));
    if (opening.kind === "tab") void openFromTab(opening.attemptId);
    else if (opening.kind === "end") finishedHere(opening.attemptId, opening.finished);
    else if (opening.kind === "test" && opening.view.answeredCount === 0) setStage(resumedStage(opening.view));
  };

  const begin = async () => {
    if (grade === null || busy) return;
    setBusy(true);
    setError(null);
    const started = await startAttempt(grade);
    setBusy(false);
    if (!started.ok) {
      if (started.error === "grade_not_open") return setStage({ name: "waitlist", grade });
      if (started.status === 409 && started.error === "signup_paused") return setError("New math tests are paused for now.");
      return setError(START_FAILED);
    }
    const { token, ...view } = started.body;
    const ref = { attemptId: view.attemptId, token };
    saveLocalChildName(ref.attemptId, typedName, browserStorage("localStorage"));
    setTabKept(saveTabToken(ref.attemptId, token, browserStorage("sessionStorage")));
    window.history.replaceState(window.history.state, "", attemptPath(ref.attemptId));
    setAttempt(ref);
    placementFunnel.started(ref.attemptId, channelOf(props.phone));
    setStage({ name: "facts", mode: "start" });
  };

  const answer = async (values: string[], timing: AnswerTiming) => {
    if (!attempt || stage.name !== "question" || busy) return;
    const questionId = stage.view.question.question.id;
    const sent = pending?.questionId === questionId ? pending : { questionId, values, timing };
    setPending(sent);
    setBusy(true);
    setError(null);
    const saved = await submitAnswer(attempt, { questionId, boxes: serverBoxes(sent.values, stage.view.question.form), ...sent.timing });
    const reply = settled(saved) ? saved : await readAttemptView(attempt);
    setBusy(false);
    if (reply.ok) {
      const stillHere = reply.body.status === "in_progress" && reply.body.question.question.id === questionId;
      if (stillHere) setError(SAVE_FAILED);
      else setPending(null);
      return show(reply.body);
    }
    if (reply.error === "expired") return setStage({ name: "expired" });
    if (reply.error === "bad_request") {
      setPending(null);
      return setError(reply.message ?? SAVE_FAILED);
    }
    setError(SAVE_FAILED);
  };

  const content = (() => {
    if (stage.name === "expired") return <NoticeScreen kind="expired" />;
    if (stage.name === "missing") return <NoticeScreen kind="missing" />;
    if (stage.name === "opening") {
      return error && opening ? <OpenFailedScreen message={error} busy={busy} onRetry={() => void openFromTab(opening.attemptId)} /> : null;
    }
    if (opening && !savedName && !nameDone && stage.name !== "end") {
      if (storedName === undefined) return null;
      if (storedName === null) {
        const done = () => {
          saveLocalChildName(opening.attemptId, typedName, browserStorage("localStorage"));
          setNameDone(true);
        };
        return <NameScreen name={typedName} onName={setTypedName} onContinue={done} />;
      }
    }
    if (stage.name === "waitlist") return <AssessmentWaitlist grade={stage.grade} onBack={() => setStage({ name: "start" })} />;
    if (stage.name === "start") return <StartScreen name={typedName} onName={setTypedName} grade={grade} onGrade={setGrade}
      waitlist={waitlistGrade !== null}
      onContinue={() => setStage(waitlistGrade === null ? { name: "rules" } : { name: "waitlist", grade: waitlistGrade })} />;
    if (stage.name === "rules") {
      return <RulesScreen name={typedName.trim()} grade={grade ?? 0} phone={props.phone} busy={busy} error={error} onBack={() => { setError(null); setStage({ name: "start" }); }} onStart={() => void begin()} />;
    }
    if (stage.name === "end") return <ParentFinish attempt={attempt} name={name} account={props.account ?? null} phone={props.phone} />;
    if (stage.name === "facts") {
      return attempt && <PlacementFacts attempt={attempt} mode={stage.mode} onPlacement={show} onClosed={setStage} />;
    }
    const questionId = stage.view.question.question.id;
    return (
      <QuestionScreen
        key={questionId}
        view={stage.view}
        phone={props.phone}
        saving={busy}
        frozen={pending?.questionId === questionId ? pending.values : null}
        error={error}
        onSubmit={(values, timing) => void answer(values, timing)}
        under={attempt?.token ? (
          <>
            {!tabKept && <p className="pv2-under-note" role="status">{TAB_NOT_KEPT}</p>}
            <FinishLater attempt={attempt} />
          </>
        ) : null}
      />
    );
  })();

  return <PlacementFrame ref={onFrame}>{content}</PlacementFrame>;
}
