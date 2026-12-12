"use client";

// The child's v2 placement test: Start, Rules, warm-up, one question per screen, then the End screen. It talks to the
// attempt routes (src/lib/assessment-v2-attempt/test-client.ts). The first name stays in this browser (D-348): the start
// sends the grade only. The address shows /start/resume?attempt=<id> while the test runs, never the token: the token
// stays in this tab's sessionStorage (S2), so a reload opens the attempt again. A signed-in parent's own attempt needs
// no token (D11). Every request has a time limit, and a failed answer is never sent again automatically.
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { hasContinuedFacts, readLocalReportChild, readTabToken, resolveResumeState, saveLocalChildName, saveLocalReportChild, saveTabToken, type NameStorage } from "@/lib/assessment-v2-attempt/resume-client";
import { serverBoxes } from "@/lib/assessment-v2-attempt/test-screen";
import { gradeIsLive } from "@/lib/assessment-v2-attempt/live-levels";
import type { PlacementLevelRange } from "@/lib/assessment-v2";
import {
  attemptPath, finishedTestOf, readAttemptView, reportChildSelection, startAttempt, submitAnswer, type AttemptRef, type FinishedTest, type InProgressView, type ReportAccount,
  type ResumeOpening, type V2Reply,
} from "@/lib/assessment-v2-attempt/test-client";
import type { AttemptV2View, ClaimChildChoice } from "@/lib/assessment-v2-attempt/types";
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

/**
 * Where the test is. The timed facts warm-up (UNI-322) goes between "rules" and the first "question". After "end" the
 * parent finishes on the same device (placement-v2-parent.tsx, UNI-345). "opening": the attempt is read with the token
 * this tab keeps.
 */
type Stage =
  | { name: "start" }
  | { name: "waitlist"; grade: number }
  | { name: "rules" }
  | { name: "opening" }
  | { name: "facts"; mode: "start" | "resume" }
  | { name: "question"; view: InProgressView }
  | ClosedStage;

/** An answer sent for a question, kept until the server has it: a retry sends the same boxes and the first-submit time (S1). */
interface Pending { questionId: string; values: string[]; timing: AnswerTiming }

/** `account`: a signed-in parent with a confirmed address, where the report goes (UNI-345); null or absent asks for one. */
export type PlacementTestProps = { phone: boolean; account?: ReportAccount | null } & (
  { mode: "new"; childChoices?: ClaimChildChoice[]; liveLevels?: PlacementLevelRange | null; waitlistGrade?: number } | { mode: "resume"; opening: ResumeOpening }
);

function browserStorage(kind: "localStorage" | "sessionStorage"): NameStorage | null {
  try {
    return window[kind];
  } catch {
    return null;
  }
}

const noSubscribe = () => () => {};

/** The first name this browser keeps for the attempt: undefined while the server renders, null when there is none. */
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
  // Attempts already answering placement questions can resume without a facts record.
  return view.status === "in_progress" && view.answeredCount === 0 && !hasContinuedFacts(view.attemptId)
    ? { name: "facts", mode: "resume" }
    : stageOf(view);
}

/** The answer has a definite outcome: stored (ok), refused as written (bad_request), or the test expired. Anything else is uncertain. */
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
  const [selected, setSelected] = useState("");
  const children = props.mode === "new" ? props.childChoices : undefined;
  const parentId = props.account?.parentId;
  const selectedName = children?.find((child) => child.id === selected)?.firstName;
  const enteredName = selectedName?.trim() ?? typedName.trim();
  const storedSelection = useSyncExternalStore(
    noSubscribe,
    () => opening && parentId ? readLocalReportChild(opening.attemptId, parentId, browserStorage("localStorage")) : null,
    () => null,
  );
  const reportChild = opening ? storedSelection : selected;
  const [nameDone, setNameDone] = useState(false);
  const storedName = useStoredName(opening?.attemptId ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [tabKept, setTabKept] = useState(true);
  const name = nameDone || !opening ? enteredName : storedName;
  const waitlistGrade = props.mode === "new" && grade !== null && props.liveLevels && !gradeIsLive(grade, props.liveLevels) ? grade : null;

  /**
   * The test is finished (UNI-332): its last answer's reply, a read that settled a lost reply, or a reload that opens the
   * End screen (the tab's read, or the server's End opening) all send the funnel's finished events through this one
   * handler, once per test in this tab, so a reload after the server stored the last answer still counts the test.
   */
  const phone = props.phone;
  const finishedHere = useCallback((attemptId: string, done: FinishedTest) => placementFunnel.finished(attemptId, channelOf(phone), done), [phone]);

  const show = useCallback((view: AttemptV2View) => {
    if (view.status === "completed") finishedHere(view.attemptId, finishedTestOf(view));
    setStage(stageOf(view));
  }, [finishedHere]);

  /** Opens a reloaded attempt with the token this tab keeps; with none, the link opens no test. One read, no retry by itself. */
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

  // On arrival from a resume link the token moves out of the address into this tab (S2). A ref callback, so no effect;
  // the guard keeps it to one run per page, however often React attaches the frame again.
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

  /** Rules said "I understand": the attempt starts with the grade only, then the warm-up begins. */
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
    const storage = browserStorage("localStorage");
    saveLocalChildName(ref.attemptId, enteredName, storage);
    if (parentId && selected) saveLocalReportChild(ref.attemptId, parentId, selected, storage);
    setTabKept(saveTabToken(ref.attemptId, token, browserStorage("sessionStorage")));
    window.history.replaceState(window.history.state, "", attemptPath(ref.attemptId));
    setAttempt(ref);
    placementFunnel.started(ref.attemptId, channelOf(props.phone));
    setStage({ name: "facts", mode: "start" });
  };

  /**
   * Sends an answer. The first press fixes the boxes and the time; until the server has them they stay fixed and a retry
   * sends the same (S1). An uncertain outcome (no reply in time, a lost reply, a duplicate, another question, a finished
   * test) is settled with one read, which shows the next question or the End screen. Nothing is sent again by itself.
   */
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
    if (opening && !nameDone && stage.name !== "end") {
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
    if (stage.name === "start") return <StartScreen name={selectedName ?? typedName} onName={setTypedName} grade={grade} onGrade={setGrade}
      childChoice={children?.length ? { choices: children, selected, onSelect: setSelected } : undefined}
      waitlist={waitlistGrade !== null}
      onContinue={() => setStage(waitlistGrade === null ? { name: "rules" } : { name: "waitlist", grade: waitlistGrade })} />;
    if (stage.name === "rules") {
      return <RulesScreen name={enteredName} grade={grade ?? 0} phone={props.phone} busy={busy} error={error} onBack={() => { setError(null); setStage({ name: "start" }); }} onStart={() => void begin()} />;
    }
    if (stage.name === "end") return <ParentFinish attempt={attempt} name={name} account={props.account ?? null}
      selectedChild={reportChild ? reportChildSelection(reportChild) : undefined} phone={props.phone} />;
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
