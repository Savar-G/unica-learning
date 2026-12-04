"use client";

import { useCallback, useState, type MouseEvent, type ReactNode } from "react";
import {
  CANADA_PROVINCES, GOAL_QUESTIONS, GRADES, REQUIRED_COPY, SAMPLE_FACTS,
  SAMPLE_FRACTION_QUESTION as FQ, SAMPLE_REMAINDER_QUESTION as RQ, US_STATES,
  type PrototypeProps,
} from "../types";
import "./r4-desk.css";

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
  return <span className="r4d-wordmark"><span className="r4d-wordmark-sq" aria-hidden="true" />Unica Learning</span>;
}

function SimpleTopBar({ pill, right }: { pill?: ReactNode; right?: ReactNode }) {
  return (
    <header className="r4d-topbar r4d-topbar-simple">
      <div className="r4d-topbar-left"><Wordmark />{pill}</div>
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
    <span className="r4d-frac" aria-label={`${num} over ${den}`}>
      <span className="r4d-frac-num">{num}</span>
      <span className="r4d-frac-bar" aria-hidden="true" />
      <span className="r4d-frac-den">{den}</span>
    </span>
  );
}

function SegmentedProgress({ percent, label }: { percent: number; label: string }) {
  const filled = Math.round((percent / 100) * SEGMENTS);
  return (
    <div className="r4d-progress-wrap" data-part="progress-bar">
      <div className="r4d-seg-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        {Array.from({ length: SEGMENTS }, (_, i) => (
          <span key={i} className={`r4d-seg ${i < filled ? "is-done" : i === filled ? "is-current" : ""}`} />
        ))}
      </div>
      <span className="r4d-mono-pill">{label}</span>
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
    <div ref={dismissRef} className="r4d-later-wrap" data-part="finish-later">
      <button type="button" className={`r4d-later-trigger ${sent ? "is-sent" : ""}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {sent ? "Link sent ✓" : REQUIRED_COPY.finishLater}
      </button>
      {open && (
        <div className="r4d-later-popover" role="dialog" aria-label="Finish later">
          {sent ? (
            <>
              <div className="r4d-popover-sent" role="status"><span aria-hidden="true">✓</span><span>One-time link sent - email not saved.</span></div>
              <div className="r4d-popover-actions">
                <button type="button" className="r4d-btn-ghost" onClick={() => setOpen(false)}>Back to question</button>
              </div>
            </>
          ) : (
            <form className="r4d-field" onSubmit={(e) => { e.preventDefault(); setSent(true); }}>
              <p className="r4d-popover-title">Pause and finish later</p>
              <p className="r4d-popover-copy">We&apos;ll email a one-time link so you can pick up right where you left off.</p>
              <input type="email" className="r4d-input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="parent@example.com" aria-label="Parent email for finish-later link" autoComplete="email" />
              <div className="r4d-popover-actions">
                <button type="submit" className="r4d-btn r4d-btn-sm">Send link</button>
                <button type="button" className="r4d-btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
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
    <aside className="r4d-pad-pane" data-part="answer-pad" aria-label="Answer keypad">
      <div className="r4d-pad-dock">
        <div className="r4d-pad-header">
          <span className="r4d-active-slot" aria-live="polite"><span className="r4d-dot-sky" aria-hidden="true" />{activeLabel}</span>
          {onSwitch && switchLabel ? (
            <button type="button" className="r4d-switch-pill" onMouseDown={preventSteal} onClick={onSwitch}>{switchLabel}</button>
          ) : (
            <span className="r4d-pad-mono-hint">Keyboard or tap</span>
          )}
        </div>
        <div className="r4d-pad-grid">
          {DIGITS.map((d) => (
            <button key={d} type="button" className={`r4d-key r4d-k-${d}`} onMouseDown={preventSteal} onClick={() => onKey(d)}>{d}</button>
          ))}
          <button type="button" className="r4d-key r4d-key-sym r4d-k-minus" aria-label="Negative sign" disabled={!allowSym} onMouseDown={preventSteal} onClick={() => onKey("-")}>−</button>
          <button type="button" className="r4d-key r4d-key-sym r4d-k-dot" aria-label="Decimal point" disabled={!allowSym} onMouseDown={preventSteal} onClick={() => onKey(".")}>.</button>
          <button type="button" className="r4d-key r4d-key-back r4d-k-back" aria-label="Delete last digit" onMouseDown={preventSteal} onClick={() => onKey("backspace")}><BackspaceSvg /></button>
          <button type="button" className={`r4d-key-submit r4d-k-submit ${ready ? "is-ready" : ""}`} onMouseDown={preventSteal} onClick={onSubmit}>{submitLabel}</button>
        </div>
        <p className="r4d-kbd-note">{hintText}</p>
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

export function StartScreen({ childName, onChildNameChange, grade, onGradeChange, onNavigate }: PrototypeProps) {
  return (
    <>
      <SimpleTopBar />
      <main className="r4d-start-main r4d-enter">
        <form className="r4d-start-form" onSubmit={(e) => { e.preventDefault(); onNavigate("rules"); }}>
          <span className="r4d-eyebrow">START HERE</span>
          <h1 className="r4d-h1">Find a clear starting <span className="r4d-hl">math level.</span></h1>
          <p className="r4d-lead">Enter a first name and current school grade to begin. No account is needed to start.</p>
          <div className="r4d-field">
            <label className="r4d-label" htmlFor="r4d-child-name">Child&apos;s first name</label>
            <input id="r4d-child-name" type="text" className="r4d-input" value={childName} onChange={(e) => onChildNameChange(e.target.value)} placeholder="First name" autoComplete="given-name" />
          </div>
          <fieldset className="r4d-grade-fieldset" data-part="grade-picker">
            <legend className="r4d-label">Current grade (3–12)</legend>
            <div className="r4d-grade-grid" role="radiogroup" aria-label="Current grade">
              {GRADES.map((g) => (
                <button key={g} type="button" role="radio" aria-checked={grade === g} className={`r4d-grade-pill ${grade === g ? "is-active" : ""}`} onClick={() => onGradeChange(g)}>{g}</button>
              ))}
            </div>
          </fieldset>
          <div className="r4d-start-actions">
            <button type="submit" className="r4d-btn r4d-btn-full">Continue for {childName.trim() || "student"} →</button>
            <p className="r4d-device-note" data-part="device-note">
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <rect x="2.5" y="4" width="15" height="10" rx="1.8" stroke="currentColor" strokeWidth="1.5" />
                <path d="M1 16H19" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              {REQUIRED_COPY.deviceNote}
            </p>
          </div>
        </form>
        <aside className="r4d-start-panel r4d-grain-field" aria-label="What to expect">
          <div className="r4d-preview-sheet">
            <div className="r4d-preview-top">
              <span className="r4d-eyebrow">WHAT TO EXPECT</span>
              <span className="r4d-preview-grade">Grade {grade}</span>
            </div>
            <div className="r4d-preview-eq" aria-hidden="true">
              <StaticFraction num="3" den="4" /><span className="r4d-math-op">+</span>
              <StaticFraction num="1" den="8" /><span className="r4d-math-op">=</span>
              <span className="r4d-preview-box">?</span>
            </div>
            <ol className="r4d-preview-steps">
              <li><span className="r4d-step-num">01</span><div><strong>2-minute warm-up</strong><span>Quick facts like 7 × 8 to get started</span></div></li>
              <li><span className="r4d-step-num">02</span><div><strong>Adaptive math questions</strong><span>Adjusts to find exact strengths and gaps</span></div></li>
              <li><span className="r4d-step-num">03</span><div><strong>Parent placement report</strong><span>Clear starting level and recommended plan</span></div></li>
            </ol>
          </div>
        </aside>
      </main>
    </>
  );
}

export type RulesLook = "a" | "b" | "c" | "d";

function NoToolsIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="6" y="3" width="12" height="18" rx="2" stroke="currentColor" strokeWidth="1.6" />
      <path d="M9 7h6M9 11h1M12 11h1M15 11h0M9 14h1M12 14h1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M3 3l18 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 20l1-4L16 5l3 3L8 19l-4 1z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M14 7l3 3" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function RulesEyebrow({ look }: { look: RulesLook }) {
  if (look === "b") return <span className="r4d-eb-step"><span className="r4d-dot-leaf" aria-hidden="true" />STEP 1 OF 3 · BEFORE YOU START</span>;
  if (look === "c") return <span className="r4d-eb-quiet">Before you start</span>;
  if (look === "d") return <span className="r4d-eb-tag">Before you start</span>;
  return <span className="r4d-eyebrow">BEFORE YOU START</span>;
}

function RulesBody({ look, onStart }: { look: RulesLook; onStart: () => void }) {
  const [ticks, setTicks] = useState<[boolean, boolean]>([false, false]);
  if (look === "b") {
    return (
      <section className="r4d-rules-tiles" data-part="rules-card">
        <div className="r4d-rule-tile">
          <span className="r4d-rule-tile-icon is-ink"><NoToolsIcon /></span>
          <strong>On your own</strong>
          <p>{REQUIRED_COPY.rulesMain}</p>
        </div>
        <div className="r4d-rule-tile is-soft">
          <span className="r4d-rule-tile-icon"><PencilIcon /></span>
          <strong>Scrap paper is fine</strong>
          <p>{REQUIRED_COPY.rulesScrapPaper}</p>
        </div>
        <button type="button" className="r4d-btn r4d-btn-full r4d-rule-tiles-cta" onClick={onStart}>I understand. Start the warm-up →</button>
      </section>
    );
  }
  if (look === "c") {
    const both = ticks[0] && ticks[1];
    const toggle = (i: 0 | 1) => setTicks((t) => (i === 0 ? [!t[0], t[1]] : [t[0], !t[1]]));
    return (
      <section className="r4d-rules-card r4d-rules-ticks" data-part="rules-card">
        <p className="r4d-ticks-lead">Tick both to start.</p>
        {[REQUIRED_COPY.rulesMain, REQUIRED_COPY.rulesScrapPaper].map((text, i) => (
          <label key={text} className={`r4d-tick-row ${ticks[i] ? "is-on" : ""}`}>
            <input type="checkbox" checked={ticks[i]} onChange={() => toggle(i as 0 | 1)} />
            <span className="r4d-tick-box" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M5 12.5L9.5 17L19 7.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </span>
            <span className="r4d-tick-text">{text}</span>
          </label>
        ))}
        <button type="button" className="r4d-btn r4d-btn-full" disabled={!both} onClick={onStart}>{both ? "Start the warm-up →" : "Tick both to start"}</button>
      </section>
    );
  }
  if (look === "d") {
    return (
      <section className="r4d-rules-note" data-part="rules-card">
        <p className="r4d-note-main">{REQUIRED_COPY.rulesMain}</p>
        <div className="r4d-sticky"><PencilIcon /><span>{REQUIRED_COPY.rulesScrapPaper}</span></div>
        <button type="button" className="r4d-btn" onClick={onStart}>I understand. Start the warm-up →</button>
      </section>
    );
  }
  return (
    <section className="r4d-rules-card" data-part="rules-card">
      <ol className="r4d-rules-list">
        <li className="r4d-rules-row"><span className="r4d-rules-num">01</span><p className="r4d-rules-text">{REQUIRED_COPY.rulesMain}</p></li>
        <li className="r4d-rules-row"><span className="r4d-rules-num">02</span><p className="r4d-rules-text">{REQUIRED_COPY.rulesScrapPaper}</p></li>
        <li className="r4d-rules-row r4d-rules-kbd"><span className="r4d-rules-num">03</span><p className="r4d-rules-text">You can also type your answers on a keyboard.</p></li>
      </ol>
      <button type="button" className="r4d-btn r4d-btn-full" onClick={onStart}>I understand. Start the warm-up →</button>
    </section>
  );
}

export function RulesScreen({ childName, grade, onNavigate, look }: PrototypeProps & { look: RulesLook }) {
  const displayName = childName.trim() || "there";
  return (
    <>
      <SimpleTopBar
        pill={<span className="r4d-topbar-meta">{childName.trim() ? `${childName.trim()} · Grade ${grade}` : `Grade ${grade}`}</span>}
        right={<button type="button" className="r4d-quiet-btn" onClick={() => onNavigate("start")}>← Back</button>}
      />
      <main className={`r4d-rules-main r4d-rules-look-${look} r4d-enter`}>
        <div className="r4d-rules-intro">
          <RulesEyebrow look={look} />
          <h1 className="r4d-h1">Your own work, at your own pace.</h1>
          <p className="r4d-lead">Ready, {displayName}? Read these quick notes before the warm-up begins.</p>
        </div>
        <RulesBody key={look} look={look} onStart={() => onNavigate("facts")} />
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
      <header className="r4d-topbar">
        <div className="r4d-topbar-left"><Wordmark /></div>
        <div className="r4d-topbar-center">
          <div className="r4d-progress-wrap" data-part="progress-bar">
            <div className="r4d-facts-track" aria-hidden="true"><span className="r4d-facts-fill" style={{ width: `${timePercent}%` }} /></div>
            <span ref={timerRef} className="r4d-clock-pill" data-part="timer"><span className="r4d-dot-leaf" aria-hidden="true" />Warm-up · {formatClock(secondsLeft)}</span>
          </div>
        </div>
        <div className="r4d-topbar-right">
          <button type="button" className="r4d-quiet-btn" onClick={() => onNavigate("question-fraction")}>Continue to questions →</button>
        </div>
      </header>
      <main className="r4d-desk-split">
        <section className="r4d-stage-pane">
          <article className="r4d-paper-stage">
            <div className="r4d-stage-head">
              <span className="r4d-eyebrow">MATH FACTS WARM-UP</span>
              <span className="r4d-stage-count">{factIndex + 1} of {SAMPLE_FACTS.length}</span>
            </div>
            <div className="r4d-stage-body">
              <p className="r4d-prompt">Answer steadily in your head.</p>
              <div className="r4d-equation-row">
                <span>{currentFact.prompt}</span><span className="r4d-math-op">=</span>
                <div className="r4d-answer-box r4d-answer-fact is-focused" aria-live="polite" aria-label="Current warm-up answer">
                  {value || <span className="r4d-slot-placeholder">?</span>}
                </div>
              </div>
              {hint && <p className="r4d-hint-warn">Type a number to continue.</p>}
            </div>
            <div className="r4d-stage-foot">
              <div className="r4d-fact-dots" aria-label={`Fact ${factIndex + 1} of ${SAMPLE_FACTS.length}`}>
                {SAMPLE_FACTS.map((_, i) => (<span key={i} className={`r4d-fact-dot ${i < factIndex ? "is-done" : i === factIndex ? "is-now" : ""}`} />))}
              </div>
              <div className="r4d-solved-strip" aria-label="Recently answered facts">
                {solved.length === 0 ? (
                  <span className="r4d-stage-note">Take your time - answers flow quietly here.</span>
                ) : (
                  solved.map((item, idx) => (<span key={`${item.prompt}-${idx}`} className="r4d-solved-chip">{item.prompt} = {item.typed}</span>))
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
      <header className="r4d-topbar">
        <div className="r4d-topbar-left"><Wordmark /></div>
        <div className="r4d-topbar-center">
          <SegmentedProgress percent={isFraction ? FQ.progressPercent : RQ.progressPercent} label={isFraction ? FQ.progressLabel : RQ.progressLabel} />
        </div>
        <div className="r4d-topbar-right"><FinishLaterPopover /></div>
      </header>
      <main className="r4d-desk-split">
        <section className="r4d-stage-pane">
          <article className="r4d-paper-stage">
            <div className="r4d-stage-head"><span className="r4d-eyebrow">{isFraction ? FQ.eyebrow : RQ.eyebrow}</span></div>
            <div className="r4d-stage-body">
              <p className="r4d-prompt">{isFraction ? FQ.prompt : RQ.prompt}</p>
              {isFraction ? (
                <div className="r4d-equation-row">
                  <StaticFraction num={FQ.leftNum} den={FQ.leftDen} /><span className="r4d-math-op">{FQ.operator}</span>
                  <StaticFraction num={FQ.rightNum} den={FQ.rightDen} /><span className="r4d-math-op">=</span>
                  <div className="r4d-frac-answer" data-part="fraction-input" role="group" aria-label="Fraction answer">
                    <button type="button" className={`r4d-answer-box ${slot === 0 ? "is-focused" : ""}`} aria-label="Top number (numerator)" aria-pressed={slot === 0} onClick={() => setSlot(0)}>
                      {first || <span className="r4d-slot-placeholder">Top</span>}
                    </button>
                    <span className="r4d-frac-input-bar" aria-hidden="true" />
                    <button type="button" className={`r4d-answer-box ${slot === 1 ? "is-focused" : ""}`} aria-label="Bottom number (denominator)" aria-pressed={slot === 1} onClick={() => setSlot(1)}>
                      {second || <span className="r4d-slot-placeholder">Bottom</span>}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="r4d-equation-row">
                  <span>{RQ.expression}</span>
                  <div className="r4d-rem-answer" data-part="remainder-input" role="group" aria-label="Quotient and remainder answer">
                    <div className="r4d-rem-col">
                      <span className="r4d-rem-caption">Quotient</span>
                      <button type="button" className={`r4d-answer-box ${slot === 0 ? "is-focused" : ""}`} aria-label="Quotient" aria-pressed={slot === 0} onClick={() => setSlot(0)}>
                        {first || <span className="r4d-slot-placeholder">?</span>}
                      </button>
                    </div>
                    <span className="r4d-rem-r" aria-hidden="true">R</span>
                    <div className="r4d-rem-col">
                      <span className="r4d-rem-caption">Remainder</span>
                      <button type="button" className={`r4d-answer-box ${slot === 1 ? "is-focused" : ""}`} aria-label="Remainder" aria-pressed={slot === 1} onClick={() => setSlot(1)}>
                        {second || <span className="r4d-slot-placeholder">?</span>}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="r4d-stage-foot"><span className="r4d-stage-note">{REQUIRED_COPY.rulesScrapPaper}</span></div>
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

export function EndEmailScreen({ childName, onNavigate }: PrototypeProps) {
  const [email, setEmail] = useState("");
  const name = childName.trim();
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  return (
    <>
      <SimpleTopBar />
      <main className="r4d-parent-main">
        <section className="r4d-celebrate-card r4d-grain-field r4d-end-card" data-part="end-celebration">
          <span className="r4d-check-disc" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
              <path d="M5 12.5L9.5 17L19 7.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <h1 className="r4d-celebrate-title">{name ? `Great job, ${name}. You did it!` : "Great job. You did it!"}</h1>
          <p className="r4d-celebrate-copy">Hand the screen back to your parent now.</p>
        </section>
        <section className="r4d-parent-card r4d-end-parent" data-part="parent-email">
          <span className="r4d-eyebrow">FOR PARENTS</span>
          <form className="r4d-field" style={{ gap: 18 }} onSubmit={(e) => { e.preventDefault(); if (emailOk) onNavigate("region-goals"); }}>
            <h2 className="r4d-parent-h2">Where should we send {name ? `${name}'s` : "the"} placement report?</h2>
            <div className="r4d-field">
              <label className="r4d-label" htmlFor="r4d-parent-email">Parent email</label>
              <input id="r4d-parent-email" type="email" className="r4d-input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="parent@example.com" autoComplete="email" />
            </div>
            <button type="submit" className="r4d-btn r4d-btn-full" disabled={!emailOk}>Send the report →</button>
          </form>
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
        pill={<span className="r4d-mono-pill">FINAL STEP</span>}
        right={<button type="button" className="r4d-quiet-btn" onClick={() => onNavigate("end-email")}>← Back</button>}
      />
      <main className="r4d-goals-main">
        <aside className="r4d-parent-card" data-part="region-picker">
          <span className="r4d-eyebrow">CURRICULUM MATCH</span>
          <h1 className="r4d-parent-h2">Tailor {displayName}&apos;s report</h1>
          <p className="r4d-parent-copy">Choose your province or state so we line up the report with local school math.</p>
          <div className="r4d-field">
            <span className="r4d-label">Country</span>
            <div className="r4d-seg-toggle" role="radiogroup" aria-label="Country">
              <button type="button" role="radio" aria-checked={country === "CA"} className={`r4d-seg-tab ${country === "CA" ? "is-active" : ""}`} onClick={() => { setCountry("CA"); setRegion(CANADA_PROVINCES[1]); setReady(false); }}>Canada</button>
              <button type="button" role="radio" aria-checked={country === "US"} className={`r4d-seg-tab ${country === "US" ? "is-active" : ""}`} onClick={() => { setCountry("US"); setRegion(US_STATES[0]); setReady(false); }}>United States</button>
            </div>
          </div>
          <div className="r4d-field">
            <label className="r4d-label" htmlFor="r4d-region-select">{country === "CA" ? "Province" : "State"}</label>
            <select id="r4d-region-select" className="r4d-select" value={region} onChange={(e) => { setRegion(e.target.value); setReady(false); }}>
              {regions.map((r) => (<option key={r} value={r}>{r}</option>))}
            </select>
          </div>
          <span className="r4d-mono-pill">{answered} of 3 goals selected</span>
        </aside>
        <section className="r4d-parent-card" data-part="goal-questions">
          <div className="r4d-goal-list">
            {GOAL_QUESTIONS.map((q, qi) => (
              <fieldset key={q.id} className="r4d-goal-group">
                <legend className="r4d-goal-legend"><span className="r4d-goal-idx">0{qi + 1}</span><span>{q.question}</span></legend>
                <div className="r4d-goal-options">
                  {q.options.map((opt) => {
                    const selected = goals[q.id] === opt;
                    return (
                      <button key={opt} type="button" aria-pressed={selected} className={`r4d-goal-opt ${selected ? "is-selected" : ""}`} onClick={() => { setGoals((prev) => ({ ...prev, [q.id]: opt })); setReady(false); }}>
                        <span className="r4d-radio-dot" aria-hidden="true" /><span>{opt}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ))}
            {ready ? (
              <div className="r4d-ready-banner" data-part="report-ready-banner" role="status">
                <div className="r4d-ready-left">
                  <span className="r4d-ready-check" aria-hidden="true">✓</span>
                  <div>
                    <p className="r4d-ready-title">Placement report ready</p>
                    <p className="r4d-ready-sub">Prepared for {displayName} · Grade {grade} · {region}.</p>
                  </div>
                </div>
                <button type="button" className="r4d-btn-ghost" onClick={() => setReady(false)}>Edit</button>
              </div>
            ) : (
              <button type="button" className="r4d-btn r4d-btn-full" onClick={() => setReady(true)}>See placement report →</button>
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
  const rootClass = ["r4d-root", isDesk && "r4d-is-desk", isParent && "r4d-parent-surface", viewport === "phone" && "r4d-phone"].filter(Boolean).join(" ");

  return (
    <div className={rootClass}>
      {screen === "start" && <StartScreen {...props} />}
      {screen === "rules" && <RulesScreen {...props} look="a" />}
      {screen === "facts" && <FactsScreen key="facts" onNavigate={props.onNavigate} />}
      {screen === "question-fraction" && <QuestionScreen key="fraction" kind="fraction" onNavigate={props.onNavigate} />}
      {screen === "question-remainder" && <QuestionScreen key="remainder" kind="remainder" onNavigate={props.onNavigate} />}
      {screen === "end-email" && <EndEmailScreen {...props} />}
      {screen === "region-goals" && <RegionGoalsScreen {...props} />}
    </div>
  );
}

export { PaperDeskHybrid };
