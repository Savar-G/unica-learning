"use client";

// One question of the v2 test (UNI-321, design UNI-320 "r4-final", Spotlight): the progress dots, the question, its answer
// boxes, the answer pad and the keyboard. Keyed by question, so a
// new question starts with empty boxes. No whiteboard, audio, break, help question or review grid.
import { Fragment, useCallback, useId, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import type { InProgressView } from "@/lib/assessment-v2-attempt/test-client";
import { boxesProblem } from "@/lib/assessment-v2-attempt/marking";
import { MAX_POLYNOMIAL_ANSWER_CHARS } from "@/lib/workbook-v2/placement-polynomial";
import {
  ARROW_STEP, BOX_NAMES, PAD_KEYS, PROGRESS_DOTS, answerProblem, answerReady, arithmeticPrompt, boxHintVisible, doneDots, emptyBoxes, focusBox, focusRule,
  isQuotientOnlyDivision, keyAllowed, moveFocus, pressBox, progressLabel, questionPrompt, standaloneMath, type ArithmeticPrompt, type NumericAnswerForm, type PadKey, type StandaloneMath,
} from "@/lib/assessment-v2-attempt/test-screen";
import { focusOnShow, Wordmark } from "@/components/placement-v2-desk";
import { PlacementGraph } from "@/components/placement-graph";
import { graphPrompt } from "@/lib/workbook-v2/graph-spec";
import { hasPlacementMath, PlacementMath } from "@/components/placement-math";

export type { InProgressView };
/** The time on the question and the time away from the tab, for the team-only flags. */
export interface AnswerTiming { timeMs: number; awayCount: number; awayMs: number }

const KEY_LABEL: Partial<Record<PadKey, string>> = { "-": "−", del: "⌫" };
const KEY_ARIA: Partial<Record<PadKey, string>> = { ".": "Decimal point", "-": "Minus sign", del: "Delete" };
const KEY_AREA: Partial<Record<PadKey, string>> = { ".": "kdot", "-": "kneg", del: "kdel" };
const showValue = (value: string) => value.replace("-", "−");

/** Whether a key event comes from a text field (the finish-later email): its keys, arrows included, stay there (D6). */
export function inTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
}

/**
 * The physical keyboard while a question is on screen: digits, "." or ",", "-", Backspace and Enter; on a two-box question
 * every arrow key (and "/") switches boxes and never scrolls the page, except while focus is in a text field, where every
 * key keeps its own behaviour (D6). A ref callback owns the listener, so there is no effect.
 */
export function useAnswerKeys(press: (key: PadKey) => void, submit: () => void, move: ((step: 1 | -1) => void) | null) {
  return useCallback(
    (node: HTMLElement | null) => {
      if (!node) return;
      const onKey = (e: KeyboardEvent) => {
        const target = e.target instanceof HTMLElement ? e.target : null;
        if (e.metaKey || e.ctrlKey || e.altKey || inTextField(target)) return;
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
    clock.hiddenAt = document.visibilityState === "hidden" ? clock.shownAt : null;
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

/** 12 dots and "Question N", in one colour (D8). The dots are decoration; the words are the progress. */
export function Progress({ answered, labelId }: { answered: number; labelId?: string }) {
  const done = doneDots(answered);
  return (
    <div className="pv2-progress" data-part="progress">
      <div className="pv2-dots" aria-hidden="true">
        {Array.from({ length: PROGRESS_DOTS }, (_, i) => <i key={i} className={i < done ? "is-done" : i === done ? "is-current" : ""} />)}
      </div>
      <span className="pv2-count" id={labelId} aria-live="polite">{progressLabel(answered)}</span>
    </div>
  );
}

function Box({ name, value, active, onPick }: { name: string; value: string; active: boolean; onPick: () => void }) {
  // The box's font shrinks with its length, so nine digits fit at any width (D14, placement-v2.css).
  const style = { "--pv2-chars": Math.max(1, value.length) } as CSSProperties;
  return (
    <button type="button" data-pv2-box="" className={`pv2-box${active ? " is-on" : ""}`} style={style} aria-label={`${name}${value ? `: ${showValue(value)}` : ", empty"}`} aria-pressed={active} onClick={onPick} onFocus={onPick}>
      {showValue(value)}
      {active && <i className="pv2-caret" aria-hidden="true" />}
    </button>
  );
}

function AnswerBoxes({ form, box }: { form: NumericAnswerForm; box: (i: number) => ReactNode }) {
  const fraction = (top: number, bottom: number) => (
    <span className="pv2-frac" role="group" aria-label="Fraction answer">
      {box(top)}<i className="pv2-bar" aria-hidden="true" />{box(bottom)}
    </span>
  );
  if (form === "fraction") return fraction(0, 1);
  if (form === "mixed_number") {
    return <span className="pv2-mixed" role="group" aria-label="Mixed number answer">{box(0)}{fraction(1, 2)}</span>;
  }
  if (form === "quotient_remainder") {
    return <span className="pv2-rem" role="group" aria-label="Quotient and remainder">{box(0)}<span className="pv2-rem-r" aria-hidden="true">R</span>{box(1)}</span>;
  }
  return <span className="pv2-one">{box(0)}</span>;
}

// Use the length to budget for the expression after reserving the live answer's width.
const inlinePromptStyle = (length: number): CSSProperties => ({
  "--pv2-prompt-length": Math.max(1, length),
} as CSSProperties);

/** The maths as the largest thing on the screen and its instruction in small words, in the prompt's own order. One text, read as one. */
function StandaloneMathPrompt({ parts, describedBy }: { parts: StandaloneMath; describedBy: string }) {
  const instruction = <span className="pv2-instruction">{parts.instruction}</span>;
  const maths = <span className="pv2-maths" style={{ "--pv2-maths-length": parts.length, "--pv2-maths-rows": parts.rows } as CSSProperties}><PlacementMath text={parts.maths} /></span>;
  const between = <span className="pv2-sr">{parts.between}</span>;
  return (
    <p className="pv2-question pv2-split" tabIndex={-1} ref={focusOnShow} aria-describedby={describedBy}>
      {parts.mathsFirst ? <>{maths}{between}{instruction}</> : <>{instruction}{between}{maths}</>}
    </p>
  );
}

function ArithmeticNotation({ math, describedBy }: { math: ArithmeticPrompt; describedBy: string }) {
  const focus = { role: "math", tabIndex: -1, ref: focusOnShow, "aria-describedby": describedBy } as const;
  if (math.kind === "multiplication-column") {
    return <p {...focus} className="pv2-question pv2-column" aria-label={`${math.top} times ${math.bottom}`}>
      <span className="pv2-column-top" aria-hidden="true">{math.top}</span>
      <span className="pv2-column-sign" aria-hidden="true">×</span>
      <span className="pv2-column-bottom" aria-hidden="true">{math.bottom}</span>
    </p>;
  }
  if (math.kind === "multiplication-line") {
    return <p {...focus} className="pv2-question" aria-label={`${math.top} times ${math.bottom}`}>
      <span aria-hidden="true">{math.top} × {math.bottom} =</span>
    </p>;
  }
  if (math.kind === "division-bracket") {
    return <p {...focus} className="pv2-question pv2-bracket-notation" aria-label={`${math.dividend} divided by ${math.divisor}`}>
      <span className="pv2-divisor" aria-hidden="true">{math.divisor}</span>
      <span className="pv2-dividend" aria-hidden="true">{math.dividend}</span>
    </p>;
  }
  return <p {...focus} className="pv2-question" aria-label={`${math.dividend} divided by ${math.divisor}`}>
    <span aria-hidden="true">{math.dividend} ÷ {math.divisor} =</span>
  </p>;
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

interface AnswerPadProps {
  press: (key: PadKey) => void;
  submit: () => void;
  canSubmit: boolean;
  allowed: (key: PadKey) => boolean;
  frozen: boolean;
  digitsOnly?: boolean;
  leaving?: boolean;
  ref?: Ref<HTMLDivElement>;
}

export function AnswerPad({ press, submit, canSubmit, allowed, frozen, digitsOnly = false, leaving = false, ref }: AnswerPadProps) {
  const keys = digitsOnly ? PAD_KEYS.filter((key) => key !== "." && key !== "-") : PAD_KEYS;
  return (
    <div className={`pv2-pad${digitsOnly ? " pv2-facts-pad" : ""}${frozen ? " is-frozen" : ""}${leaving ? " is-leaving" : ""}`}
      role="group" aria-label="Answer pad" aria-hidden={leaving || undefined} data-part="answer-pad" ref={ref}>
      {keys.map((k) => (
        <button key={k} type="button" className={`pv2-key pv2-${KEY_AREA[k] ?? `k${k}`}`} aria-label={KEY_ARIA[k]} disabled={!allowed(k)} onClick={() => press(k)}>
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
  phone: boolean;
  saving: boolean;
  /**
   * The answer already sent for this question, while its save is pending or after it failed: the boxes show it and the
   * pad and keyboard change nothing, so a retry sends exactly what the child first submitted (S1). Null while editing.
   */
  frozen: readonly string[] | null;
  error: string | null;
  onSubmit: (values: string[], timing: AnswerTiming) => void;
  /** "Email me a link to finish later", under the pad. */
  under?: ReactNode;
}

export function QuestionScreen(props: QuestionScreenProps) {
  const { form } = props.view.question;
  return form === "collected_polynomial" || form === "complete_factorization"
    ? <SymbolicQuestionScreen {...props} form={form} />
    : <NumericQuestionScreen {...props} form={form} />;
}

function SymbolicQuestionScreen({ view, form, saving, frozen, error, onSubmit, under }: QuestionScreenProps & {
  form: "collected_polynomial" | "complete_factorization";
}) {
  const progressId = useId();
  const inputId = useId();
  const [text, setText] = useState("");
  const [clockRef, readClock] = useQuestionClock();
  const values = frozen ?? [text];
  const canSubmit = !saving && boxesProblem(form, values) === null;
  const layout = questionPrompt(view.question.question.prompt, form);
  const authoredInstruction = /^[A-Za-z][A-Za-z ]*[.!?]?\r?\n/.test(layout.text);
  const mathPrompt = hasPlacementMath(layout.text);
  const standalone = standaloneMath(layout.text);
  const prompt = standalone ? <StandaloneMathPrompt parts={standalone} describedBy={progressId} />
    : <p className="pv2-question" tabIndex={-1} ref={focusOnShow} aria-describedby={progressId}><PlacementMath text={layout.text} /></p>;
  const label = <label className={authoredInstruction ? "pv2-sr" : undefined} htmlFor={inputId}>{form === "complete_factorization" ? "Complete factorization" : "Collected expression"}</label>;
  const field = <div className="pv2-field">
    {!layout.inline && label}
    <textarea className="pv2-input pv2-expression-input" id={inputId} rows={2} inputMode="text" enterKeyHint="done"
      maxLength={MAX_POLYNOMIAL_ANSWER_CHARS} aria-required="true"
      autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false}
      value={values[0]} readOnly={frozen !== null} onChange={(event) => setText(event.target.value.replace(/[\u0000-\u001f\u007f]+/g, " "))}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
      }} />
  </div>;
  return (
    <div className="pv2-spot" ref={clockRef}>
      <header className="pv2-spot-top">
        <Wordmark />
        <div className="pv2-spot-center"><Progress answered={view.answeredCount} labelId={progressId} /></div>
        <span aria-hidden="true" />
      </header>
      <main className={`pv2-stage pv2-q-in${mathPrompt ? " pv2-symbolic-math" : ""}`}>
        {!layout.inline && prompt}
        <form className={`pv2-answer-form${layout.inline ? " pv2-symbolic-form" : ""}`} onSubmit={(event) => { event.preventDefault(); if (canSubmit) onSubmit([...values], readClock()); }}>
          {layout.inline
            ? <>
              {label}
              <div className="pv2-inline-entry pv2-inline-equation pv2-inline-symbolic" style={mathPrompt ? undefined : inlinePromptStyle(layout.text.length)}>{prompt}{field}</div>
            </>
            : field}
          <button type="submit" className="pv2-submit" disabled={!canSubmit}>Submit</button>
        </form>
        {error && <p className="pv2-error" role="alert">{error}</p>}
      </main>
      <div className="pv2-under">{under}</div>
    </div>
  );
}

function NumericQuestionScreen({ view, form: keyForm, phone, saving, frozen, error, onSubmit, under }: QuestionScreenProps & { form: NumericAnswerForm }) {
  const { lowestTerms, question, presentation } = view.question;
  const story = presentation === "story";
  // A graph-reading prompt starts with its graph in words: the screen draws the graph and shows only the question.
  const graph = story ? null : graphPrompt(question.prompt);
  const math = story || graph ? null : arithmeticPrompt(question.prompt, keyForm);
  const layout = graph ? { text: graph.question, inline: false } : story ? { text: question.prompt, inline: false } : questionPrompt(question.prompt, keyForm);
  const inlineArithmetic = math?.kind === "division-line" || math?.kind === "multiplication-line";
  const groupedMath = math && !inlineArithmetic ? math : null;
  const inline = inlineArithmetic || layout.inline;
  const form = isQuotientOnlyDivision(question.prompt, keyForm) ? "quotient_remainder" : keyForm;
  const multipleBoxes = BOX_NAMES[form].length > 1;
  const mixed = form === "mixed_number";
  const triple = form === "solution_triple";
  const coordinates = form === "solution_pair" || triple;
  const remainder = form === "quotient_remainder";
  const progressId = useId();
  const remainderNoteId = useId();
  const [boxes, setBoxes] = useState(() => emptyBoxes(form));
  const [clockRef, readClock] = useQuestionClock();
  const locked = frozen !== null;
  const press = useCallback((key: PadKey) => {
    if (!locked) setBoxes((b) => pressBox(b, key));
  }, [locked, setBoxes]);
  const move = useCallback((step: 1 | -1) => setBoxes((b) => moveFocus(b, step)), [setBoxes]);
  const values: readonly string[] = frozen ?? boxes.values;
  const canSubmit = !saving && (locked || answerReady(boxes));
  const problem = locked ? null : answerProblem(boxes);
  const submit = useCallback(() => {
    if (canSubmit) onSubmit([...values], readClock());
  }, [canSubmit, values, onSubmit, readClock]);
  const keysRef = useAnswerKeys(press, submit, multipleBoxes ? move : null);
  const rule = focusRule(boxes);
  const describedBy = remainder ? `${progressId} ${remainderNoteId}` : progressId;
  const box = (i: number) => <Box name={BOX_NAMES[form][i]} value={values[i] ?? ""} active={boxes.focus === i}
    onPick={() => setBoxes((b) => focusBox(b, i))} />;
  const answer = <AnswerBoxes form={form} box={box} />;
  const standalone = math || graph || story || triple || layout.parts ? null : standaloneMath(layout.text);
  const prompt = math ? <ArithmeticNotation math={math} describedBy={describedBy} /> : standalone ? <StandaloneMathPrompt parts={standalone} describedBy={describedBy} /> : (
    <p className={`pv2-question${triple ? " pv2-system" : ""}${story || graph ? " pv2-story" : ""}${graph ? " pv2-graph-question" : ""}${layout.parts ? " pv2-inline-entry pv2-in-place" : ""}`}
      tabIndex={-1} ref={focusOnShow} aria-describedby={describedBy} data-form={layout.parts ? form : undefined}
      style={layout.parts ? inlinePromptStyle(layout.text.length) : undefined}>
      {layout.parts
        ? layout.parts.map((part, i) => <Fragment key={i}>{i > 0 && box(i - 1)}{part}</Fragment>)
        : <PlacementMath text={triple ? layout.text.replaceAll("; ", "\n") : layout.text} />}
    </p>
  );
  return (
    <div className="pv2-spot" ref={clockRef}>
      <div className="pv2-keys" ref={coordinates ? undefined : keysRef}>
        <header className="pv2-spot-top">
          <Wordmark />
          <div className="pv2-spot-center"><Progress answered={view.answeredCount} labelId={progressId} /></div>
          <span aria-hidden="true" />
        </header>
        <main className="pv2-stage pv2-q-in">
          {groupedMath ? (
            <div className={`pv2-arithmetic pv2-${groupedMath.kind}`}>
              {prompt}
              <div className="pv2-answer">{answer}</div>
            </div>
          ) : inline ? (
            <div className={`pv2-inline-entry pv2-inline-equation${!math && form === "number" ? " pv2-inline-readable" : ""}`} data-form={form}
              style={inlinePromptStyle(layout.text.length + (inlineArithmetic ? 4 : 0))}>
              {prompt}
              <div className="pv2-answer">{answer}</div>
            </div>
          ) : prompt}
          {graph && <PlacementGraph spec={graph.spec} description={graph.description} />}
          {remainder && <p className="pv2-question-note" id={remainderNoteId}>Leave R blank if there is no remainder.</p>}
          {mixed
            ? <p className="pv2-question-note">{lowestTerms ? "Write the mixed number in lowest terms." : "Write a mixed number."}</p>
            : lowestTerms && <p className="pv2-question-note">Write the fraction in lowest terms.</p>}
          {!groupedMath && !inline && !layout.parts && <div className="pv2-answer">
            {coordinates ? (
              <form className="pv2-answer-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
                <fieldset className="pv2-coordinate-fields">
                  <legend>{triple ? "Enter x, y and z" : "Enter x and y"}</legend>
                  {BOX_NAMES[form].map((label, i) => (
                    <label className="pv2-field" key={label}>{label}
                      <input className="pv2-input" type="text" inputMode="text" maxLength={25} aria-required="true"
                        autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false}
                        value={values[i] ?? ""} readOnly={locked} onChange={(event) => {
                          const value = event.target.value;
                          setBoxes((b) => ({ ...b, values: b.values.map((current, at) => at === i ? value : current) }));
                        }} />
                    </label>
                  ))}
                </fieldset>
                <button type="submit" className="pv2-submit" disabled={!canSubmit}>Submit</button>
              </form>
            ) : answer}
          </div>}
          {multipleBoxes && !coordinates && <BoxHint name={BOX_NAMES[form][boxes.focus]} visible={mixed || boxHintVisible(view.twoBoxAnswered)} phone={phone} />}
          {problem && <p className="pv2-question-note" role="status">{problem}</p>}
          {error && <p className="pv2-error" role="alert">{error}</p>}
        </main>
        {!coordinates && <AnswerPad press={press} submit={submit} canSubmit={canSubmit} allowed={(k) => keyAllowed(k, rule)} frozen={locked} />}
        <div className="pv2-under">{under}</div>
      </div>
    </div>
  );
}
