"use client";

import { useCallback, useState, type MouseEvent, type ReactNode } from "react";
import {
  CANADA_PROVINCES, GOAL_QUESTIONS, GRADES, REQUIRED_COPY, SAMPLE_FACTS,
  SAMPLE_FRACTION_QUESTION as FQ, SAMPLE_REMAINDER_QUESTION as RQ, US_STATES,
  type PrototypeProps, type VariantDefinition,
} from "../types";
import "./r3-desk.css";

type PadKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "." | "-" | "backspace";
type CountryCode = "CA" | "US";

const MAX_LEN = 6;
const SEGMENTS = 12;
const INITIAL_SECONDS = 102; // 1:42
const DIGITS: readonly PadKey[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];

function applyPadKey(current: string, key: PadKey, allowSym: boolean): string {
  if (key === "backspace") return current.slice(0, -1);
  if (key === "-") {
    if (!allowSym) return current;
    if (current.startsWith("-")) return current.slice(1);
    return current.length >= MAX_LEN ? current : `-${current}`;
  }
  if (key === ".") {
    if (!allowSym || current.includes(".") || current.length >= MAX_LEN) return current;
    return current === "" || current === "-" ? `${current}0.` : `${current}.`;
  }
  return current.length >= MAX_LEN ? current : `${current}${key}`;
}

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, totalSeconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function Wordmark() {
  return <span className="r3d-wordmark"><span className="r3d-wordmark-sq" aria-hidden="true" />Unica Learning</span>;
}

function SimpleTopBar({ pill, right }: { pill?: ReactNode; right?: ReactNode }) {
  return (
    <header className="r3d-topbar r3d-topbar-simple">
      <div className="r3d-topbar-left"><Wordmark />{pill}</div>
      {right}
    </header>
  );
}

function BackspaceSvg() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M9 6H19C20.1 6 21 6.9 21 8V16C21 17.1 20.1 18 19 18H9L3 12L9 6Z" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
      <path d="M12.5 9.5L17.5 14.5M17.5 9.5L12.5 14.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

function StaticFraction({ num, den }: { num: string; den: string }) {
  return (
    <span className="r3d-frac" aria-label={`${num} over ${den}`}>
      <span className="r3d-frac-num">{num}</span>
      <span className="r3d-frac-bar" aria-hidden="true" />
      <span className="r3d-frac-den">{den}</span>
    </span>
  );
}

function SegmentedProgress({ percent, label }: { percent: number; label: string }) {
  const filled = Math.round((percent / 100) * SEGMENTS);
  return (
    <div className="r3d-progress-wrap" data-part="progress-bar">
      <div className="r3d-seg-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        {Array.from({ length: SEGMENTS }, (_, i) => (
          <span key={i} className={`r3d-seg ${i < filled ? "is-done" : i === filled ? "is-current" : ""}`} />
        ))}
      </div>
      <span className="r3d-mono-pill">{label}</span>
    </div>
  );
}

function FinishLaterPopover() {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);

  const dismissRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const onPointerDown = (e: PointerEvent) => { if (!node.contains(e.target as Node)) setOpen(false); };
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => { window.removeEventListener("pointerdown", onPointerDown); window.removeEventListener("keydown", onKeyDown); };
  }, []);

  return (
    <div ref={dismissRef} className="r3d-later-wrap" data-part="finish-later">
      <button type="button" className={`r3d-later-trigger ${sent ? "is-sent" : ""}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {sent ? "Link sent ✓" : REQUIRED_COPY.finishLater}
      </button>
      {open && (
        <div className="r3d-later-popover" role="dialog" aria-label="Finish later">
          {sent ? (
            <>
              <div className="r3d-popover-sent" role="status"><span aria-hidden="true">✓</span><span>One-time link sent — email not saved.</span></div>
              <div className="r3d-popover-actions">
                <button type="button" className="r3d-btn-ghost" onClick={() => setOpen(false)}>Back to question</button>
              </div>
            </>
          ) : (
            <form className="r3d-field" onSubmit={(e) => { e.preventDefault(); setSent(true); }}>
              <p className="r3d-popover-title">Pause and finish later</p>
              <p className="r3d-popover-copy">We&apos;ll email a one-time link so you can pick up right where you left off.</p>
              <input type="email" className="r3d-input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="parent@example.com" aria-label="Parent email for finish-later link" autoComplete="email" />
              <div className="r3d-popover-actions">
                <button type="submit" className="r3d-btn r3d-btn-sm">Send link</button>
                <button type="button" className="r3d-btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

function TactileKeypad({
  activeLabel, switchLabel, onSwitch, allowSym, ready, submitLabel, onKey, onSubmit, hintText,
}: {
  activeLabel: string; switchLabel?: string; onSwitch?: () => void; allowSym: boolean; ready: boolean;
  submitLabel: string; onKey: (k: PadKey) => void; onSubmit: () => void; hintText: string;
}) {
  const preventSteal = (e: MouseEvent) => e.preventDefault();
  return (
    <aside className="r3d-pad-pane" data-part="answer-pad" aria-label="Answer keypad">
      <div className="r3d-pad-dock">
        <div className="r3d-pad-header">
          <span className="r3d-active-slot" aria-live="polite"><span className="r3d-dot-sky" aria-hidden="true" />{activeLabel}</span>
          {onSwitch && switchLabel ? (
            <button type="button" className="r3d-switch-pill" onMouseDown={preventSteal} onClick={onSwitch}>{switchLabel}</button>
          ) : (
            <span className="r3d-pad-mono-hint">Keyboard or tap</span>
          )}
        </div>
        <div className="r3d-pad-grid">
          {DIGITS.map((d) => (
            <button key={d} type="button" className={`r3d-key r3d-k-${d}`} onMouseDown={preventSteal} onClick={() => onKey(d)}>{d}</button>
          ))}
          <button type="button" className="r3d-key r3d-key-sym r3d-k-minus" aria-label="Negative sign" disabled={!allowSym} onMouseDown={preventSteal} onClick={() => onKey("-")}>−</button>
          <button type="button" className="r3d-key r3d-key-sym r3d-k-dot" aria-label="Decimal point" disabled={!allowSym} onMouseDown={preventSteal} onClick={() => onKey(".")}>.</button>
          <button type="button" className="r3d-key r3d-key-back r3d-k-back" aria-label="Delete last digit" onMouseDown={preventSteal} onClick={() => onKey("backspace")}><BackspaceSvg /></button>
          <button type="button" className={`r3d-key-submit r3d-k-submit ${ready ? "is-ready" : ""}`} onMouseDown={preventSteal} onClick={onSubmit}>{submitLabel}</button>
        </div>
        <p className="r3d-kbd-note">{hintText}</p>
      </div>
    </aside>
  );
}

function useDeskKeyboard(onKey: (k: PadKey) => void, onSubmit: () => void, onSwitch?: () => void) {
  return useCallback(
    (node: HTMLElement | null) => {
      if (!node) return;
      const onKeyDown = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return;
        if (/^[0-9]$/.test(e.key)) { e.preventDefault(); onKey(e.key as PadKey); }
        else if (e.key === "." || e.key === "-") { e.preventDefault(); onKey(e.key); }
        else if (e.key === "Backspace") { e.preventDefault(); onKey("backspace"); }
        else if (e.key === "Enter" && tag !== "BUTTON") { e.preventDefault(); onSubmit(); }
        else if (onSwitch && (e.key === "/" || e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); onSwitch(); }
      };
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    },
    [onKey, onSubmit, onSwitch]
  );
}

function StartScreen({ childName, onChildNameChange, grade, onGradeChange, onNavigate }: PrototypeProps) {
  return (
    <>
      <SimpleTopBar right={<span className="r3d-mono-pill">FREE PLACEMENT CHECK</span>} />
      <main className="r3d-start-main">
        <form className="r3d-start-form" onSubmit={(e) => { e.preventDefault(); onNavigate("rules"); }}>
          <span className="r3d-eyebrow">START HERE</span>
          <h1 className="r3d-h1">Find a clear starting <span className="r3d-hl">math level.</span></h1>
          <p className="r3d-lead">Enter a first name and current school grade to begin. No account is needed to start.</p>
          <div className="r3d-field">
            <label className="r3d-label" htmlFor="r3d-child-name">Child&apos;s first name</label>
            <input id="r3d-child-name" type="text" className="r3d-input" value={childName} onChange={(e) => onChildNameChange(e.target.value)} placeholder="First name" autoComplete="given-name" />
          </div>
          <fieldset className="r3d-grade-fieldset" data-part="grade-picker">
            <legend className="r3d-label">Current grade (3–12)</legend>
            <div className="r3d-grade-grid" role="radiogroup" aria-label="Current grade">
              {GRADES.map((g) => (
                <button key={g} type="button" role="radio" aria-checked={grade === g} className={`r3d-grade-pill ${grade === g ? "is-active" : ""}`} onClick={() => onGradeChange(g)}>{g}</button>
              ))}
            </div>
          </fieldset>
          <div className="r3d-start-actions">
            <button type="submit" className="r3d-btn r3d-btn-full">Continue for {childName.trim() || "student"} →</button>
            <p className="r3d-device-note" data-part="device-note">
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <rect x="2.5" y="4" width="15" height="10" rx="1.8" stroke="currentColor" strokeWidth="1.5" />
                <path d="M1 16H19" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              {REQUIRED_COPY.deviceNote}
            </p>
          </div>
        </form>
        <aside className="r3d-start-panel r3d-grain-field" aria-label="What to expect">
          <div className="r3d-preview-sheet">
            <div className="r3d-preview-top">
              <span className="r3d-eyebrow">PAPER DESK</span>
              <span className="r3d-preview-grade">Grade {grade}</span>
            </div>
            <div className="r3d-preview-eq" aria-hidden="true">
              <StaticFraction num="3" den="4" /><span className="r3d-math-op">+</span>
              <StaticFraction num="1" den="8" /><span className="r3d-math-op">=</span>
              <span className="r3d-preview-box">?</span>
            </div>
            <ol className="r3d-preview-steps">
              <li><span className="r3d-step-num">01</span><div><strong>Calm fact warm-up</strong><span>Simple arithmetic to settle in comfortably</span></div></li>
              <li><span className="r3d-step-num">02</span><div><strong>Adaptive math questions</strong><span>Adjusts to find exact strengths and gaps</span></div></li>
              <li><span className="r3d-step-num">03</span><div><strong>Private parent placement report</strong><span>Clear starting level and recommended plan</span></div></li>
            </ol>
          </div>
        </aside>
      </main>
    </>
  );
}

function RulesScreen({ childName, grade, onNavigate }: PrototypeProps) {
  const displayName = childName.trim() || "there";
  return (
    <>
      <SimpleTopBar
        pill={<span className="r3d-mono-pill">{childName.trim() ? `${childName.trim()} · Grade ${grade}` : `Grade ${grade}`}</span>}
        right={<button type="button" className="r3d-quiet-btn" onClick={() => onNavigate("start")}>← Back</button>}
      />
      <main className="r3d-rules-main">
        <div className="r3d-rules-intro">
          <span className="r3d-eyebrow">BEFORE YOU START</span>
          <h1 className="r3d-h1">Your own work, at your own pace.</h1>
          <p className="r3d-lead">Ready, {displayName}? Read these two quick notes before the warm-up begins.</p>
        </div>
        <section className="r3d-rules-card" data-part="rules-card">
          <span className="r3d-rules-corner" aria-hidden="true" />
          <ol className="r3d-rules-list">
            <li className="r3d-rules-row"><span className="r3d-rules-num">01</span><p className="r3d-rules-text">{REQUIRED_COPY.rulesMain}</p></li>
            <li className="r3d-rules-row">
              <span className="r3d-rules-num">02</span>
              <div className="r3d-scrap-box"><span className="r3d-scrap-icon" aria-hidden="true">✎</span><p className="r3d-scrap-text">{REQUIRED_COPY.rulesScrapPaper}</p></div>
            </li>
          </ol>
          <button type="button" className="r3d-btn r3d-btn-full" onClick={() => onNavigate("facts")}>I understand — start warm-up →</button>
        </section>
      </main>
    </>
  );
}

function FactsScreen({ onNavigate }: { onNavigate: PrototypeProps["onNavigate"] }) {
  const [secondsLeft, setSecondsLeft] = useState(INITIAL_SECONDS);
  const [factIndex, setFactIndex] = useState(0);
  const [value, setValue] = useState("");
  const [solved, setSolved] = useState<{ prompt: string; typed: string }[]>([]);
  const [hint, setHint] = useState(false);

  const timerRef = useCallback((node: HTMLSpanElement | null) => {
    if (!node) return;
    const id = window.setInterval(() => setSecondsLeft((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => window.clearInterval(id);
  }, []);

  const currentFact = SAMPLE_FACTS[factIndex];
  const handleKey = useCallback((k: PadKey) => { setHint(false); setValue((prev) => applyPadKey(prev, k, false)); }, []);
  const handleSubmit = useCallback(() => {
    if (!value.trim()) { setHint(true); return; }
    setHint(false);
    setSolved((prev) => [...prev.slice(-3), { prompt: currentFact.prompt, typed: value.trim() }]);
    setValue("");
    if (factIndex + 1 >= SAMPLE_FACTS.length) onNavigate("question-fraction");
    else setFactIndex((i) => i + 1);
  }, [currentFact.prompt, factIndex, onNavigate, value]);

  const kbdRef = useDeskKeyboard(handleKey, handleSubmit);
  const timePercent = Math.max(4, Math.min(100, (secondsLeft / 120) * 100));

  return (
    <div ref={kbdRef} style={{ display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0 }}>
      <header className="r3d-topbar">
        <div className="r3d-topbar-left"><Wordmark /></div>
        <div className="r3d-topbar-center">
          <div className="r3d-progress-wrap" data-part="progress-bar">
            <div className="r3d-facts-track" aria-hidden="true"><span className="r3d-facts-fill" style={{ width: `${timePercent}%` }} /></div>
            <span ref={timerRef} className="r3d-clock-pill" data-part="timer"><span className="r3d-dot-leaf" aria-hidden="true" />Warm-up · {formatClock(secondsLeft)}</span>
          </div>
        </div>
        <div className="r3d-topbar-right">
          <button type="button" className="r3d-quiet-btn" onClick={() => onNavigate("question-fraction")}>Continue to questions →</button>
        </div>
      </header>
      <main className="r3d-desk-split">
        <section className="r3d-stage-pane">
          <article className="r3d-paper-stage">
            <div className="r3d-stage-head">
              <span className="r3d-eyebrow">MATH FACTS WARM-UP</span>
              <span className="r3d-stage-count">{factIndex + 1} of {SAMPLE_FACTS.length}</span>
            </div>
            <div className="r3d-stage-body">
              <p className="r3d-prompt">Answer steadily in your head.</p>
              <div className="r3d-equation-row">
                <span>{currentFact.prompt}</span><span className="r3d-math-op">=</span>
                <div className="r3d-answer-box r3d-answer-fact is-focused" aria-live="polite" aria-label="Current warm-up answer">
                  {value || <span className="r3d-slot-placeholder">?</span>}
                </div>
              </div>
              {hint && <p className="r3d-hint-warn">Type a number to continue.</p>}
            </div>
            <div className="r3d-stage-foot">
              <div className="r3d-fact-dots" aria-label={`Fact ${factIndex + 1} of ${SAMPLE_FACTS.length}`}>
                {SAMPLE_FACTS.map((_, i) => (<span key={i} className={`r3d-fact-dot ${i < factIndex ? "is-done" : i === factIndex ? "is-now" : ""}`} />))}
              </div>
              <div className="r3d-solved-strip" aria-label="Recently answered facts">
                {solved.length === 0 ? (
                  <span className="r3d-stage-note">Take your time — answers flow quietly here.</span>
                ) : (
                  solved.map((item, idx) => (<span key={`${item.prompt}-${idx}`} className="r3d-solved-chip">{item.prompt} = {item.typed}</span>))
                )}
              </div>
            </div>
          </article>
        </section>
        <TactileKeypad
          activeLabel="Typing answer" allowSym={false} ready={value.trim().length > 0}
          submitLabel={factIndex + 1 >= SAMPLE_FACTS.length ? "Finish warm-up →" : "Next →"}
          onKey={handleKey} onSubmit={handleSubmit} hintText="Type on your keyboard · Enter for next"
        />
      </main>
    </div>
  );
}

function QuestionScreen({ kind, onNavigate }: { kind: "fraction" | "remainder"; onNavigate: PrototypeProps["onNavigate"] }) {
  const isFraction = kind === "fraction";
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [slot, setSlot] = useState<0 | 1>(0);

  const handleKey = useCallback((k: PadKey) => {
    if (slot === 0) setFirst((prev) => applyPadKey(prev, k, true));
    else setSecond((prev) => applyPadKey(prev, k, true));
  }, [slot]);

  const handleSwitch = useCallback(() => setSlot((s) => (s === 0 ? 1 : 0)), []);
  const handleSubmit = useCallback(() => onNavigate(isFraction ? "question-remainder" : "end-email"), [isFraction, onNavigate]);
  const kbdRef = useDeskKeyboard(handleKey, handleSubmit, handleSwitch);
  const activeLabel = isFraction ? (slot === 0 ? "Active: Top" : "Active: Bottom") : (slot === 0 ? "Active: Quotient" : "Active: Remainder");
  const ready = first.trim().length > 0 && second.trim().length > 0;

  return (
    <div ref={kbdRef} style={{ display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0 }}>
      <header className="r3d-topbar">
        <div className="r3d-topbar-left"><Wordmark /></div>
        <div className="r3d-topbar-center">
          <SegmentedProgress percent={isFraction ? FQ.progressPercent : RQ.progressPercent} label={isFraction ? FQ.progressLabel : RQ.progressLabel} />
        </div>
        <div className="r3d-topbar-right"><FinishLaterPopover /></div>
      </header>
      <main className="r3d-desk-split">
        <section className="r3d-stage-pane">
          <article className="r3d-paper-stage">
            <div className="r3d-stage-head"><span className="r3d-eyebrow">{isFraction ? FQ.eyebrow : RQ.eyebrow}</span></div>
            <div className="r3d-stage-body">
              <p className="r3d-prompt">{isFraction ? FQ.prompt : RQ.prompt}</p>
              {isFraction ? (
                <div className="r3d-equation-row">
                  <StaticFraction num={FQ.leftNum} den={FQ.leftDen} /><span className="r3d-math-op">{FQ.operator}</span>
                  <StaticFraction num={FQ.rightNum} den={FQ.rightDen} /><span className="r3d-math-op">=</span>
                  <div className="r3d-frac-answer" data-part="fraction-input" role="group" aria-label="Fraction answer">
                    <button type="button" className={`r3d-answer-box ${slot === 0 ? "is-focused" : ""}`} aria-label="Top number (numerator)" aria-pressed={slot === 0} onClick={() => setSlot(0)}>
                      {first || <span className="r3d-slot-placeholder">Top</span>}
                    </button>
                    <span className="r3d-frac-input-bar" aria-hidden="true" />
                    <button type="button" className={`r3d-answer-box ${slot === 1 ? "is-focused" : ""}`} aria-label="Bottom number (denominator)" aria-pressed={slot === 1} onClick={() => setSlot(1)}>
                      {second || <span className="r3d-slot-placeholder">Bottom</span>}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="r3d-equation-row">
                  <span>{RQ.expression}</span>
                  <div className="r3d-rem-answer" data-part="remainder-input" role="group" aria-label="Quotient and remainder answer">
                    <div className="r3d-rem-col">
                      <span className="r3d-rem-caption">Quotient</span>
                      <button type="button" className={`r3d-answer-box ${slot === 0 ? "is-focused" : ""}`} aria-label="Quotient" aria-pressed={slot === 0} onClick={() => setSlot(0)}>
                        {first || <span className="r3d-slot-placeholder">?</span>}
                      </button>
                    </div>
                    <span className="r3d-rem-r" aria-hidden="true">R</span>
                    <div className="r3d-rem-col">
                      <span className="r3d-rem-caption">Remainder</span>
                      <button type="button" className={`r3d-answer-box ${slot === 1 ? "is-focused" : ""}`} aria-label="Remainder" aria-pressed={slot === 1} onClick={() => setSlot(1)}>
                        {second || <span className="r3d-slot-placeholder">?</span>}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="r3d-stage-foot"><span className="r3d-stage-note">{REQUIRED_COPY.rulesScrapPaper}</span></div>
          </article>
        </section>
        <TactileKeypad
          activeLabel={activeLabel} switchLabel="Switch box ↕" onSwitch={handleSwitch} allowSym ready={ready}
          submitLabel="Submit →" onKey={handleKey} onSubmit={handleSubmit} hintText="Keyboard or tap · / to switch box · Enter to submit"
        />
      </main>
    </div>
  );
}

function EndEmailScreen({ childName, grade, onNavigate }: PrototypeProps) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const displayName = childName.trim() || "your child";
  const displayEmail = email.trim() || "parent@example.com";

  return (
    <>
      <SimpleTopBar right={<span className="r3d-mono-pill"><span className="r3d-dot-leaf" aria-hidden="true" />ASSESSMENT COMPLETE</span>} />
      <main className="r3d-parent-main">
        <section className="r3d-celebrate-card r3d-grain-field" data-part="end-celebration">
          <span className="r3d-check-disc" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
              <path d="M5 12.5L9.5 17L19 7.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <span className="r3d-celebrate-pill">Grade {grade} · Finished</span>
          <h1 className="r3d-celebrate-title">{REQUIRED_COPY.endHeading}</h1>
          <p className="r3d-celebrate-copy">
            Nice steady focus, <span className="r3d-parent-emphasis">{displayName}</span>. Every answer is saved — you can hand the screen to a parent now.
          </p>
        </section>
        <section className="r3d-parent-card" data-part="parent-email-verify">
          <span className="r3d-eyebrow">FOR PARENTS</span>
          {step === "email" ? (
            <form className="r3d-field" style={{ gap: 18 }} onSubmit={(e) => { e.preventDefault(); setStep("code"); }}>
              <h2 className="r3d-parent-h2">Where should we send {displayName}&apos;s placement report?</h2>
              <p className="r3d-parent-copy">We&apos;ll send a quick 6-digit verification code so your report stays private.</p>
              <div className="r3d-field">
                <label className="r3d-label" htmlFor="r3d-parent-email">Parent email</label>
                <input id="r3d-parent-email" type="email" className="r3d-input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="parent@example.com" autoComplete="email" />
              </div>
              <button type="submit" className="r3d-btn r3d-btn-full">Send 6-digit code →</button>
              <p className="r3d-parent-support">Used only to verify and deliver {displayName}&apos;s report.</p>
            </form>
          ) : (
            <form className="r3d-field" style={{ gap: 18 }} onSubmit={(e) => { e.preventDefault(); onNavigate("region-goals"); }}>
              <h2 className="r3d-parent-h2">Check your inbox</h2>
              <p className="r3d-parent-copy">
                Enter the 6-digit code sent to <span className="r3d-parent-emphasis">{displayEmail}</span>.{" "}
                <button type="button" className="r3d-inline-btn" onClick={() => setStep("email")}>Change email</button>
              </p>
              <div className="r3d-field">
                <label className="r3d-label" htmlFor="r3d-verify-code">6-digit verification code</label>
                <div className="r3d-code-wrap">
                  <input id="r3d-verify-code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="r3d-code-input" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
                  <div className="r3d-code-slots" aria-hidden="true">
                    {Array.from({ length: 6 }, (_, i) => (
                      <span key={i} className={`r3d-code-slot ${code[i] ? "is-filled" : i === code.length ? "is-next" : ""}`}>{code[i] ?? "·"}</span>
                    ))}
                  </div>
                </div>
              </div>
              <button type="submit" className="r3d-btn r3d-btn-full">Verify and continue →</button>
            </form>
          )}
        </section>
      </main>
    </>
  );
}

function RegionGoalsScreen({ childName, grade, onNavigate }: PrototypeProps) {
  const [country, setCountry] = useState<CountryCode>("CA");
  const [region, setRegion] = useState<string>(CANADA_PROVINCES[1]);
  const [goals, setGoals] = useState<Record<string, string>>({});
  const [ready, setReady] = useState(false);

  const displayName = childName.trim() || "your child";
  const regions = country === "CA" ? CANADA_PROVINCES : US_STATES;
  const answered = GOAL_QUESTIONS.filter((q) => Boolean(goals[q.id])).length;

  return (
    <>
      <SimpleTopBar
        pill={<span className="r3d-mono-pill">FINAL STEP</span>}
        right={<button type="button" className="r3d-quiet-btn" onClick={() => onNavigate("end-email")}>← Back</button>}
      />
      <main className="r3d-goals-main">
        <aside className="r3d-parent-card" data-part="region-picker">
          <span className="r3d-eyebrow">CURRICULUM MATCH</span>
          <h1 className="r3d-parent-h2">Tailor {displayName}&apos;s report</h1>
          <p className="r3d-parent-copy">Choose your province or state so we line up the report with local school math.</p>
          <div className="r3d-field">
            <span className="r3d-label">Country</span>
            <div className="r3d-seg-toggle" role="radiogroup" aria-label="Country">
              <button type="button" role="radio" aria-checked={country === "CA"} className={`r3d-seg-tab ${country === "CA" ? "is-active" : ""}`} onClick={() => { setCountry("CA"); setRegion(CANADA_PROVINCES[1]); setReady(false); }}>Canada</button>
              <button type="button" role="radio" aria-checked={country === "US"} className={`r3d-seg-tab ${country === "US" ? "is-active" : ""}`} onClick={() => { setCountry("US"); setRegion(US_STATES[0]); setReady(false); }}>United States</button>
            </div>
          </div>
          <div className="r3d-field">
            <label className="r3d-label" htmlFor="r3d-region-select">{country === "CA" ? "Province" : "State"}</label>
            <select id="r3d-region-select" className="r3d-select" value={region} onChange={(e) => { setRegion(e.target.value); setReady(false); }}>
              {regions.map((r) => (<option key={r} value={r}>{r}</option>))}
            </select>
          </div>
          <span className="r3d-mono-pill">{answered} of 3 goals selected</span>
        </aside>
        <section className="r3d-parent-card" data-part="goal-questions">
          <div className="r3d-goal-list">
            {GOAL_QUESTIONS.map((q, qi) => (
              <fieldset key={q.id} className="r3d-goal-group">
                <legend className="r3d-goal-legend"><span className="r3d-goal-idx">0{qi + 1}</span><span>{q.question}</span></legend>
                <div className="r3d-goal-options">
                  {q.options.map((opt) => {
                    const selected = goals[q.id] === opt;
                    return (
                      <button key={opt} type="button" aria-pressed={selected} className={`r3d-goal-opt ${selected ? "is-selected" : ""}`} onClick={() => { setGoals((prev) => ({ ...prev, [q.id]: opt })); setReady(false); }}>
                        <span className="r3d-radio-dot" aria-hidden="true" /><span>{opt}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ))}
            {ready ? (
              <div className="r3d-ready-banner" data-part="report-ready-banner" role="status">
                <div className="r3d-ready-left">
                  <span className="r3d-ready-check" aria-hidden="true">✓</span>
                  <div>
                    <p className="r3d-ready-title">Placement report ready</p>
                    <p className="r3d-ready-sub">Prepared for {displayName} · Grade {grade} · {region}.</p>
                  </div>
                </div>
                <button type="button" className="r3d-btn-ghost" onClick={() => setReady(false)}>Edit</button>
              </div>
            ) : (
              <button type="button" className="r3d-btn r3d-btn-full" onClick={() => setReady(true)}>See placement report →</button>
            )}
          </div>
        </section>
      </main>
    </>
  );
}

function PaperDeskHybrid(props: PrototypeProps) {
  const { screen, viewport } = props;
  const isDesk = screen === "facts" || screen === "question-fraction" || screen === "question-remainder";
  const isParent = screen === "end-email" || screen === "region-goals";
  const rootClass = ["r3d-root", isDesk && "r3d-is-desk", isParent && "r3d-parent-surface", viewport === "phone" && "r3d-phone"].filter(Boolean).join(" ");

  return (
    <div className={rootClass}>
      {screen === "start" && <StartScreen {...props} />}
      {screen === "rules" && <RulesScreen {...props} />}
      {screen === "facts" && <FactsScreen key="facts" onNavigate={props.onNavigate} />}
      {screen === "question-fraction" && <QuestionScreen key="fraction" kind="fraction" onNavigate={props.onNavigate} />}
      {screen === "question-remainder" && <QuestionScreen key="remainder" kind="remainder" onNavigate={props.onNavigate} />}
      {screen === "end-email" && <EndEmailScreen {...props} />}
      {screen === "region-goals" && <RegionGoalsScreen {...props} />}
    </div>
  );
}

export const R3_DESK_VARIANTS: readonly VariantDefinition[] = [
  { id: "r3-1", model: "Neon High", shortLabel: "R3 · 1", name: "White Desk", summary: "Split desk from r2-2 with your notes applied: clean white question sheet (no warm paper tint), the 12-segment progress bar, and r2-3's large math type (light numbers, grey + and =, stacked fractions). The answer pad stays on the right.", Component: PaperDeskHybrid },
];
