"use client";

// The child's v2 placement test (UNI-321): Start, Rules, one question per screen, then the End screen. It talks to the
// attempt routes (src/lib/assessment-v2-attempt/test-client.ts). The first name stays in this browser (D-348): the start
// sends the grade only. A reload or a resume link opens /start/resume, which reads the attempt on the server.
// Every request has a time limit, and a failed save waits for the child's next press: nothing is retried by itself.
import { useState, useSyncExternalStore } from "react";
import { resolveResumeState, saveLocalChildName, type NameStorage } from "@/lib/assessment-v2-attempt/resume-client";
import { isTwoBox, serverBoxes } from "@/lib/assessment-v2-attempt/test-screen";
import { readAttemptView, resumePath, startAttempt, submitAnswer, type AttemptRef, type V2Reply } from "@/lib/assessment-v2-attempt/test-client";
import type { AttemptV2View } from "@/lib/assessment-v2-attempt/types";
import { EndScreen, NameScreen, NoticeScreen, PlacementFrame, RulesScreen, StartScreen } from "@/components/placement-v2-desk";
import { FinishLater } from "@/components/placement-v2-later";
import { QuestionScreen, type AnswerTiming, type InProgressView } from "@/components/placement-v2-question";

export const SAVE_FAILED = "Something went wrong, and your answer is not saved yet. Press Submit to try again.";
export const START_FAILED = "Something went wrong, and the test did not start. Press the button to try again.";

/**
 * Where the test is. The timed facts step (UNI-322) goes between "rules" and the first "question": `begin` is the seam.
 * The parent's card after "end" comes with UNI-343.
 */
type Stage =
  | { name: "start" }
  | { name: "rules" }
  | { name: "question"; view: InProgressView; twoBoxBefore: number }
  | { name: "end" }
  | { name: "expired" };

export type PlacementTestProps = { phone: boolean } & ({ mode: "new" } | { mode: "resume"; attemptId: string; token: string; initial: AttemptV2View });

function browserStorage(): NameStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const noSubscribe = () => () => {};

/** The first name this browser keeps for the attempt: undefined while the server renders, null when there is none. */
function useStoredName(attemptId: string | null): string | null | undefined {
  return useSyncExternalStore(
    noSubscribe,
    () => (attemptId ? resolveResumeState(attemptId, browserStorage()).childFirstName : null),
    () => undefined,
  );
}

function stageOf(view: AttemptV2View, before: Stage): Stage {
  if (view.status === "completed") return { name: "end" };
  if (view.status === "expired") return { name: "expired" };
  if (before.name !== "question") return { name: "question", view, twoBoxBefore: 0 };
  if (before.view.question.question.id === view.question.question.id) return { ...before, view };
  return { name: "question", view, twoBoxBefore: before.twoBoxBefore + (isTwoBox(before.view.question.form) ? 1 : 0) };
}

export function PlacementTestV2(props: PlacementTestProps) {
  const resume = props.mode === "resume" ? props : null;
  const [attempt, setAttempt] = useState<AttemptRef | null>(resume && { attemptId: resume.attemptId, token: resume.token });
  const [stage, setStage] = useState<Stage>(() => (resume ? stageOf(resume.initial, { name: "start" }) : { name: "start" }));
  const [grade, setGrade] = useState<number | null>(resume?.initial.grade ?? null);
  const [typedName, setTypedName] = useState("");
  const [nameDone, setNameDone] = useState(false);
  const storedName = useStoredName(resume?.attemptId ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = nameDone || !resume ? typedName.trim() : storedName;

  const show = (view: AttemptV2View) => setStage((before) => stageOf(view, before));

  /** Rules said "I understand": the attempt starts with the grade only, then its first question shows. */
  const begin = async () => {
    if (grade === null || busy) return;
    setBusy(true);
    setError(null);
    const started = await startAttempt(grade);
    setBusy(false);
    if (!started.ok) return setError(START_FAILED);
    const { token, ...view } = started.body;
    const ref = { attemptId: view.attemptId, token };
    saveLocalChildName(ref.attemptId, typedName, browserStorage());
    window.history.replaceState(null, "", resumePath(ref));
    setAttempt(ref);
    show(view);
  };

  const answer = async (values: string[], timing: AnswerTiming) => {
    if (!attempt || stage.name !== "question" || busy) return;
    setBusy(true);
    setError(null);
    const sent = await submitAnswer(attempt, { questionId: stage.view.question.question.id, boxes: serverBoxes(values), ...timing });
    // Already stored (a lost reply, or another tab): one read, then carry on from where the server is.
    const reply: V2Reply<AttemptV2View> = !sent.ok && (sent.error === "already_answered" || sent.error === "wrong_question") ? await readAttemptView(attempt) : sent;
    setBusy(false);
    if (reply.ok) return show(reply.body);
    if (reply.error === "expired") return setStage({ name: "expired" });
    setError(reply.status === 400 && reply.message ? reply.message : SAVE_FAILED);
  };

  const content = (() => {
    if (stage.name === "expired") return <NoticeScreen kind="expired" />;
    if (resume && !nameDone && stage.name !== "end") {
      if (storedName === undefined) return null;
      if (storedName === null) {
        const done = () => {
          saveLocalChildName(resume.attemptId, typedName, browserStorage());
          setNameDone(true);
        };
        return <NameScreen name={typedName} onName={setTypedName} onContinue={done} />;
      }
    }
    if (stage.name === "start") return <StartScreen name={typedName} onName={setTypedName} grade={grade} onGrade={setGrade} onContinue={() => setStage({ name: "rules" })} />;
    if (stage.name === "rules") {
      return <RulesScreen name={typedName.trim()} grade={grade ?? 0} phone={props.phone} busy={busy} error={error} onBack={() => { setError(null); setStage({ name: "start" }); }} onStart={() => void begin()} />;
    }
    if (stage.name === "end") return <EndScreen name={name ?? null} />;
    return (
      <QuestionScreen
        key={stage.view.question.question.id}
        view={stage.view}
        twoBoxBefore={stage.twoBoxBefore}
        phone={props.phone}
        saving={busy}
        error={error}
        onSubmit={(values, timing) => void answer(values, timing)}
        under={attempt?.token ? <FinishLater attempt={attempt} /> : null}
      />
    );
  })();

  return <PlacementFrame>{content}</PlacementFrame>;
}
