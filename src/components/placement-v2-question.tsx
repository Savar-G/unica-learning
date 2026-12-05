"use client";

// One question of the v2 test (UNI-321, design UNI-320 "r4-final", Spotlight): the progress dots, the question, its answer
// boxes (one, a fraction's two, or a quotient and remainder), the answer pad and the keyboard. Keyed by question, so a
// new question starts with empty boxes. No whiteboard, audio, break, help question or review grid.
import { useCallback, useRef, useState, type ReactNode } from "react";
import type { AttemptV2View } from "@/lib/assessment-v2-attempt/types";
import {
  ARROW_STEP, BOX_NAMES, PAD_KEYS, PROGRESS_DOTS, allFilled, boxHintVisible, doneDots, emptyBoxes, focusBox, isTwoBox, moveFocus, pressBox, questionsLeftLabel,
  type PadKey,
} from "@/lib/assessment-v2-attempt/test-screen";
import { Wordmark } from "@/components/placement-v2-desk";

export type InProgressView = Extract<AttemptV2View, { status: "in_progress" }>;
/** The time on the question and the time away from the tab, for the team-only flags. */
export interface AnswerTiming { timeMs: number; awayCount: number; awayMs: number }

const KEY_LABEL: Partial<Record<PadKey, string>> = { "-": "−", del: "⌫" };
const KEY_ARIA: Partial<Record<PadKey, string>> = { ".": "Decimal point", "-": "Minus sign", del: "Delete" };
const KEY_AREA: Partial<Record<PadKey, string>> = { ".": "kdot", "-": "kneg", del: "kdel" };
const showValue = (value: string) => value.replace("-", "−");

/**
 * The physical keyboard while a question is on screen: digits, "." or ",", "-", Backspace and Enter; on a two-box question
 * every arrow key (and "/") switches boxes and never scrolls the page (D6). Keys typed into a text field (the finish-later
 * email) stay there. A ref callback owns the listener, so there is no effect.
 */
function useAnswerKeys(press: (key: PadKey) => void, submit: () => void, move: ((step: 1 | -1) => void) | null) {
  return useCallback(
    (node: HTMLElement | null) => {
      if (!node) return;
      const onKey = (e: KeyboardEvent) => {
        const target = e.target instanceof HTMLElement ? e.target : null;
        if (e.metaKey || e.ctrlKey || e.altKey || target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? "")) return;
        const step = ARROW_STEP[e.key] ?? (e.key === "/" ? 1 : undefined);
        if (/^[0-9]$/.test(e.key)) press(e.key as PadKey);
        else if (e.key === "." || e.key === ",") press(".");
        else if (e.key === "-") press("-");
        else if (e.key === "Backspace") press("del");
        else if (move && step) move(step);
        else if (e.key === "Enter" && !(target?.tagName === "BUTTON" && !("pv2Box" in target.dataset))) submit();
        else return;
        e.preventDefault();
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    },
    [press, submit, move],
  );
}

/** The time since the question showed, and how often and how long the tab was hidden meanwhile. A ref callback owns the listener. */
function useQuestionClock() {
  const clockRef = useRef({ shownAt: 0, awayCount: 0, awayMs: 0, hiddenAt: null as number | null });
  const ref = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const clock = clockRef.current;
    clock.shownAt = performance.now();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") clock.hiddenAt = performance.now();
      else if (clock.hiddenAt !== null) {
        clock.awayCount += 1;
        clock.awayMs += performance.now() - clock.hiddenAt;
        clock.hiddenAt = null;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);
  const read = useCallback((): AnswerTiming => {
    const clock = clockRef.current;
    const now = performance.now();
    const awayNow = clock.hiddenAt === null ? 0 : now - clock.hiddenAt;
    return { timeMs: Math.max(0, Math.round(now - clock.shownAt)), awayCount: clock.awayCount + (awayNow > 0 ? 1 : 0), awayMs: Math.round(clock.awayMs + awayNow) };
  }, []);
  return [ref, read] as const;
}

/** 12 dots and "N questions left", in one colour (D8). */
export function Progress({ answered, left }: { answered: number; left: number }) {
  const done = doneDots(answered, left);
  const label = questionsLeftLabel(left);
  return (
    <div className="pv2-progress" data-part="progress">
      <div className="pv2-dots" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={PROGRESS_DOTS} aria-valuenow={done}>
        {Array.from({ length: PROGRESS_DOTS }, (_, i) => <i key={i} className={i < done ? "is-done" : i === done ? "is-current" : ""} />)}
      </div>
      <span className="pv2-left">{label}</span>
    </div>
  );
}

function Box({ name, value, active, onPick }: { name: string; value: string; active: boolean; onPick: () => void }) {
  return (
    <button type="button" data-pv2-box="" className={`pv2-box${active ? " is-on" : ""}`} aria-label={`${name}${value ? `: ${showValue(value)}` : ", empty"}`} aria-pressed={active} onClick={onPick} onFocus={onPick}>
      {showValue(value)}
      {active && <i className="pv2-caret" aria-hidden="true" />}
    </button>
  );
}

function AnswerBoxes({ form, values, focus, onPick }: { form: InProgressView["question"]["form"]; values: string[]; focus: number; onPick: (i: number) => void }) {
  const names = BOX_NAMES[form];
  const box = (i: number) => <Box key={i} name={names[i]} value={values[i] ?? ""} active={focus === i} onPick={() => onPick(i)} />;
  if (form === "fraction") {
    return <span className="pv2-frac" role="group" aria-label="Fraction answer">{box(0)}<i className="pv2-bar" aria-hidden="true" />{box(1)}</span>;
  }
  if (form === "quotient_remainder") {
    return <span className="pv2-rem" role="group" aria-label="Quotient and remainder">{box(0)}<span className="pv2-rem-r" aria-hidden="true">R</span>{box(1)}</span>;
  }
  return <span className="pv2-one">{box(0)}</span>;
}

/** Which box takes the keys. Visible on the first BOX_HINT_QUESTIONS two-box questions; screen readers always hear it (D7). */
export function BoxHint({ name, visible, phone }: { name: string; visible: boolean; phone: boolean }) {
  return (
    <p className={visible ? "pv2-hint" : "pv2-sr"} aria-live="polite" data-part="box-hint">
      <i aria-hidden="true" />
      <span>
        Now typing the <b>{name}</b>.
        {!phone && <span className="pv2-desk-only"> Press any arrow key to switch boxes.</span>}
      </span>
    </p>
  );
}

function Pad({ press, submit, canSubmit }: { press: (key: PadKey) => void; submit: () => void; canSubmit: boolean }) {
  return (
    <div className="pv2-pad" role="group" aria-label="Answer pad" data-part="answer-pad">
      {PAD_KEYS.map((k) => (
        <button key={k} type="button" className={`pv2-key pv2-${KEY_AREA[k] ?? `k${k}`}`} aria-label={KEY_ARIA[k]} onClick={() => press(k)}>
          {KEY_LABEL[k] ?? k}
        </button>
      ))}
      <button type="button" className="pv2-submit" disabled={!canSubmit} onClick={submit}>
        Submit <span aria-hidden="true">→</span>
      </button>
    </div>
  );
}

export interface QuestionScreenProps {
  view: InProgressView;
  /** How many two-box questions this test showed before this one. */
  twoBoxBefore: number;
  phone: boolean;
  saving: boolean;
  error: string | null;
  onSubmit: (values: string[], timing: AnswerTiming) => void;
  /** "Email me a link to finish later", under the pad. */
  under?: ReactNode;
}

export function QuestionScreen({ view, twoBoxBefore, phone, saving, error, onSubmit, under }: QuestionScreenProps) {
  const { form, lowestTerms, question } = view.question;
  const twoBox = isTwoBox(form);
  const [boxes, setBoxes] = useState(() => emptyBoxes(form));
  const [clockRef, readClock] = useQuestionClock();
  const press = useCallback((key: PadKey) => setBoxes((b) => pressBox(b, key)), []);
  const move = useCallback((step: 1 | -1) => setBoxes((b) => moveFocus(b, step)), []);
  const canSubmit = allFilled(boxes) && !saving;
  const submit = useCallback(() => {
    if (canSubmit) onSubmit(boxes.values, readClock());
  }, [canSubmit, boxes.values, onSubmit, readClock]);
  const keysRef = useAnswerKeys(press, submit, twoBox ? move : null);
  return (
    <div className="pv2-spot" ref={clockRef}>
      <div className="pv2-keys" ref={keysRef}>
        <header className="pv2-spot-top">
          <Wordmark />
          <div className="pv2-spot-center"><Progress answered={view.answeredCount} left={view.questionsLeft} /></div>
          <span aria-hidden="true" />
        </header>
        <main className="pv2-stage pv2-q-in">
          <p className="pv2-question">{question.prompt}</p>
          {lowestTerms && <p className="pv2-question-note">Write the fraction in lowest terms.</p>}
          <div className="pv2-answer">
            <AnswerBoxes form={form} values={boxes.values} focus={boxes.focus} onPick={(i) => setBoxes((b) => focusBox(b, i))} />
          </div>
          {twoBox && <BoxHint name={BOX_NAMES[form][boxes.focus]} visible={boxHintVisible(twoBoxBefore)} phone={phone} />}
          {error && <p className="pv2-error" role="alert">{error}</p>}
        </main>
        <Pad press={press} submit={submit} canSubmit={canSubmit} />
        <div className="pv2-under">{under}</div>
      </div>
    </div>
  );
}
