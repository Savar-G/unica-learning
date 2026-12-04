"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  CANADA_PROVINCES, GOAL_QUESTIONS, GRADES, REQUIRED_COPY, SAMPLE_FACTS,
  SAMPLE_FRACTION_QUESTION as FQ, SAMPLE_REMAINDER_QUESTION as RQ, US_STATES,
  type PrototypeProps, type VariantDefinition,
} from "../types";
import "./r2-sol.css";

function Action({ children, onClick, disabled = false }: {
  children: ReactNode; onClick?: () => void; disabled?: boolean;
}) {
  return <button className="r2s-action" type={onClick ? "button" : "submit"} onClick={onClick} disabled={disabled}>
    {children}<span aria-hidden="true">→</span>
  </button>;
}

function Progress({ percent, label }: { percent: number; label: string }) {
  return <div className="r2s-progress" data-part="progress-bar">
    <div className="r2s-segments" role="progressbar" aria-label="Placement progress" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      {Array.from({ length: 16 }, (_, index) => <span className={`r2s-segment ${index < Math.round(percent * 16 / 100) ? "r2s-filled" : ""}`} key={index} />)}
    </div>
    <span className="r2s-progress-label">{label}</span>
  </div>;
}

function FinishLater() {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const id = useId();
  const host = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    emailInput.current?.focus();
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !host.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  return <div className="r2s-later" data-part="finish-later" ref={host} onKeyDown={event => {
    if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); }
  }}>
    <button className="r2s-text-button r2s-later-trigger" type="button" ref={trigger} aria-label={REQUIRED_COPY.finishLater} aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
      <svg className="r2s-mail-icon" width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="2" y="4" width="16" height="12" rx="2" stroke="currentColor" /><path d="m3 5 7 6 7-6" stroke="currentColor" /></svg>
      <span>{REQUIRED_COPY.finishLater}</span>
    </button>
    {open && <section className="r2s-popover" id={id} aria-label="Finish later">
      <div className="r2s-popover-heading"><span className="r2s-label">Pick up where you left off.</span><button type="button" className="r2s-close" aria-label="Close finish later" onClick={() => { setOpen(false); trigger.current?.focus(); }}>×</button></div>
      {sent ? <p className="r2s-note" role="status">Your link is ready for {email}.</p> : <form className="r2s-fields" onSubmit={event => { event.preventDefault(); setSent(true); }}>
        <label className="r2s-label">Parent email<input ref={emailInput} className="r2s-input" type="email" autoComplete="email" placeholder="you@example.com" required value={email} onChange={event => setEmail(event.target.value)} /></label>
        <Action>Email my link</Action>
      </form>}
    </section>}
  </div>;
}

function Header({ children, later = false }: { children?: ReactNode; later?: boolean }) {
  return <header className="r2s-header">
    <span className="r2s-wordmark"><span className="r2s-brand-square" aria-hidden="true" />Unica Learning</span>
    {children || <span className="r2s-header-caption">Placement test</span>}
    {later ? <FinishLater /> : <span className="r2s-header-end">One step at a time.</span>}
  </header>;
}

function Editorial({ number, eyebrow, children }: { number: string; eyebrow: string; children: ReactNode }) {
  return <main className="r2s-editorial">
    <div className="r2s-thread" aria-hidden="true"><span className="r2s-thread-dot" /></div>
    <div className="r2s-editorial-body"><p className="r2s-eyebrow"><span className="r2s-section-number">{number}</span>{eyebrow}</p>{children}</div>
  </main>;
}

function Start(props: PrototypeProps) {
  return <><Header /><Editorial number="01" eyebrow="A starting point">
    <h1 className="r2s-title">A little math.<br />A place to begin.</h1>
    <p className="r2s-lead">Let’s find the right starting point for your child.</p>
    <form className="r2s-fields r2s-start-form" onSubmit={event => { event.preventDefault(); if (props.childName.trim()) props.onNavigate("rules"); }}>
      <label className="r2s-label">Child’s first name<input className="r2s-input r2s-name-input" name="childName" autoComplete="given-name" placeholder="First name" required maxLength={40} value={props.childName} onChange={event => props.onChildNameChange(event.target.value)} /></label>
      <fieldset className="r2s-fieldset" data-part="grade-picker"><legend className="r2s-label">School grade</legend>
        <div className="r2s-grades">{GRADES.map(grade => <button className={`r2s-grade ${props.grade === grade ? "r2s-selected" : ""}`} type="button" aria-label={`Grade ${grade}`} aria-pressed={props.grade === grade} key={grade} onClick={() => props.onGradeChange(grade)}>{grade}</button>)}</div>
      </fieldset>
      <Action disabled={!props.childName.trim()}>Let’s begin</Action>
      <p className="r2s-note">{REQUIRED_COPY.deviceNote}</p>
    </form>
  </Editorial></>;
}

function Rules({ childName, onNavigate }: PrototypeProps) {
  return <><Header /><Editorial number="02" eyebrow="Before you begin">
    <section className="r2s-rules" data-part="rules-card">
      <h1 className="r2s-title">Your work.<br />Your starting point.</h1>
      <p className="r2s-lead">Ready, {childName || "there"}?</p>
      <p className="r2s-rules-main">{REQUIRED_COPY.rulesMain}</p>
      <p className="r2s-paper-note"><span className="r2s-small-square" aria-hidden="true" />{REQUIRED_COPY.rulesScrapPaper}</p>
      <Action onClick={() => onNavigate("facts")}>I’m ready</Action>
    </section>
  </Editorial></>;
}

function Fraction({ numerator, denominator }: { numerator: string; denominator: string }) {
  return <span className="r2s-fraction" role="img" aria-label={`${numerator} over ${denominator}`}>
    <span className="r2s-fraction-number">{numerator}</span><span className="r2s-fraction-number">{denominator}</span>
  </span>;
}

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"] as const;
const NUMBER = /^-?\d*(\.\d*)?$/;
const filledNumber = (value: string) => /\d/.test(value) && Number.isFinite(Number(value));

function Question({ screen, onNavigate }: PrototypeProps) {
  const facts = screen === "facts";
  const remainder = screen === "question-remainder";
  const [values, setValues] = useState<[string, string]>(["", ""]);
  const [active, setActive] = useState<0 | 1>(0);
  const [factIndex, setFactIndex] = useState(0);
  const [seconds, setSeconds] = useState(120);
  const inputs = useRef<[HTMLInputElement | null, HTMLInputElement | null]>([null, null]);
  const deadline = useRef<number | null>(null);
  useEffect(() => { inputs.current[0]?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    if (!facts) return;
    deadline.current ??= Date.now() + 120_000;
    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.ceil(((deadline.current ?? Date.now()) - Date.now()) / 1000));
      setSeconds(left);
      if (!left) { window.clearInterval(timer); onNavigate("question-fraction"); }
    }, 250);
    return () => window.clearInterval(timer);
  }, [facts, onNavigate]);
  const canSubmit = filledNumber(values[0]) && (facts || filledNumber(values[1]));
  const focus = (index: 0 | 1) => { setActive(index); inputs.current[index]?.focus({ preventScroll: true }); };
  const write = (index: 0 | 1, value: string) => {
    if (value.length > 8 || !NUMBER.test(value)) return;
    setValues(current => { const next: [string, string] = [...current]; next[index] = value; return next; });
  };
  const press = (key: string) => {
    setValues(current => {
      const previous = current[active];
      const value = key === "erase" ? previous.slice(0, -1) : key === "-" ? previous.startsWith("-") ? previous.slice(1) : `-${previous}` : previous + key;
      if (value.length > 8 || !NUMBER.test(value)) return current;
      const next: [string, string] = [...current]; next[active] = value; return next;
    });
    inputs.current[active]?.focus({ preventScroll: true });
  };
  const submit = () => {
    if (!canSubmit) return;
    if (!facts) { onNavigate(remainder ? "end-email" : "question-remainder"); return; }
    if (factIndex === SAMPLE_FACTS.length - 1) { onNavigate("question-fraction"); return; }
    setFactIndex(index => index + 1); setValues(["", ""]); focus(0);
  };
  const field = (index: 0 | 1, label: string) => <label className={`r2s-answer-field ${active === index ? "r2s-field-active" : ""}`}>
    <span className="r2s-field-label">{label}</span>
    <input className="r2s-answer-input" ref={node => { inputs.current[index] = node; }} aria-label={label} inputMode="none" autoComplete="off" spellCheck={false} value={values[index]} placeholder="?" onFocus={() => setActive(index)} onChange={event => write(index, event.target.value)} onKeyDown={event => {
      if (!facts && (event.key === "ArrowDown" || event.key === "/")) { event.preventDefault(); focus(1); }
      if (!facts && event.key === "ArrowUp") { event.preventDefault(); focus(0); }
      if (event.key === "Enter") { event.preventDefault(); if (!facts && index === 0 && !values[1]) focus(1); else submit(); }
    }} />
  </label>;
  const percent = facts ? Math.round((120 - seconds) / 120 * 100) : remainder ? RQ.progressPercent : FQ.progressPercent;
  const label = facts ? "2-minute warm-up" : remainder ? RQ.progressLabel : FQ.progressLabel;
  return <>
    <Header later><Progress percent={percent} label={label} /></Header>
    {facts && <div className="r2s-timer-track" role="progressbar" aria-label="Warm-up time remaining" aria-valuemin={0} aria-valuemax={120} aria-valuenow={seconds}><span className="r2s-timer-fill" style={{ width: `${seconds / 120 * 100}%` }} /></div>}
    <form className="r2s-question-form" onSubmit={event => { event.preventDefault(); submit(); }}>
      <main className={`r2s-stage ${facts ? "r2s-facts-stage" : remainder ? "r2s-division-stage" : ""}`}>
        <div className="r2s-question-meta"><span className="r2s-section-number">{facts ? "01" : remainder ? "03" : "02"}</span><span className="r2s-eyebrow">{facts ? "Math facts" : remainder ? RQ.eyebrow : FQ.eyebrow}</span>{facts && <span className="r2s-clock" role="timer" aria-label="Warm-up countdown">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>}</div>
        <h1 className="r2s-prompt">{facts ? "Work out each answer in your head." : remainder ? RQ.prompt : FQ.prompt}</h1>
        <div className={`r2s-equation ${remainder ? "r2s-division-equation" : ""}`} data-part="question-prompt">
          {facts ? <><span className="r2s-expression">{SAMPLE_FACTS[factIndex].prompt} =</span><div className="r2s-fact-answer" data-part="facts-input">{field(0, "Answer")}</div></> : remainder ? <><span className="r2s-expression">{RQ.expression}</span><div className="r2s-remainder" data-part="remainder-input">{field(0, "Quotient")}<span className="r2s-remainder-symbol" aria-hidden="true">R</span>{field(1, "Remainder")}</div></> : <><Fraction numerator={FQ.leftNum} denominator={FQ.leftDen} /><span className="r2s-operator">+</span><Fraction numerator={FQ.rightNum} denominator={FQ.rightDen} /><span className="r2s-operator">=</span><div className="r2s-fraction-answer" data-part="fraction-input">{field(0, "Numerator")}<span className="r2s-answer-rule" aria-hidden="true" />{field(1, "Denominator")}</div></>}
        </div>
        <p className="r2s-answer-hint">{facts ? `Question ${factIndex + 1} of ${SAMPLE_FACTS.length}` : "Tap a box to choose where to type."}</p>
      </main>
      <footer className="r2s-dock-area">
        <div className="r2s-dock-meta"><span className="r2s-mono">Your answer</span><span className="r2s-note">Use the number pad or your keyboard.</span></div>
        <div className="r2s-dock" data-part="answer-pad" role="group" aria-label="Answer pad">
          {DIGITS.map(digit => <button className={`r2s-key ${digit === "0" ? "r2s-key-zero" : ""}`} type="button" key={digit} onMouseDown={event => event.preventDefault()} onClick={() => press(digit)}>{digit}</button>)}
          <button className="r2s-key r2s-key-minus" type="button" aria-label="Minus" onMouseDown={event => event.preventDefault()} onClick={() => press("-")}>−</button>
          <button className="r2s-key r2s-key-decimal" type="button" aria-label="Decimal point" onMouseDown={event => event.preventDefault()} onClick={() => press(".")}>.</button>
          <button className="r2s-key r2s-key-erase" type="button" aria-label="Delete last digit" onMouseDown={event => event.preventDefault()} onClick={() => press("erase")}>⌫</button>
          <button className="r2s-submit" type="submit" disabled={!canSubmit}>Submit<span aria-hidden="true">↵</span></button>
        </div>
        <div className="r2s-dock-foot"><span className="r2s-note">{facts ? "A little warm-up before your questions." : "Take your time. Work it out on scrap paper if you need to."}</span>{facts && <button className="r2s-text-button" type="button" onClick={() => onNavigate("question-fraction")}>Go to questions <span aria-hidden="true">→</span></button>}</div>
      </footer>
    </form>
  </>;
}

function EndEmail({ childName, onNavigate }: PrototypeProps) {
  const [step, setStep] = useState<"celebrate" | "email" | "code">("celebrate");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  return <><Header /><Editorial number="03" eyebrow={step === "celebrate" ? "All questions complete" : "For the parent"}>
    {step === "celebrate" ? <section className="r2s-end" data-part="end-celebration">
      <span className="r2s-done-mark" aria-hidden="true">✓</span>
      <h1 className="r2s-title r2s-celebration-title">{REQUIRED_COPY.endHeading}</h1>
      <p className="r2s-lead">Thank you for giving it a try, {childName || "friend"}.</p>
      <p className="r2s-note">You can pass the screen to a parent now.</p>
      <Action onClick={() => setStep("email")}>Continue with a parent</Action>
    </section> : <form className="r2s-fields" data-part="parent-email-verify" onSubmit={event => {
      event.preventDefault(); if (step === "email") setStep("code"); else if (/^\d{6}$/.test(code)) onNavigate("region-goals");
    }}>
      <h1 className="r2s-title">{step === "email" ? "Their next chapter." : "Check your email."}</h1>
      <p className="r2s-lead">{step === "email" ? "Enter your email to continue to your child’s placement report." : <>Enter the 6-digit code for <span className="r2s-email-address">{email}</span>.</>}</p>
      {step === "email" ? <label className="r2s-label">Parent email<input className="r2s-input" type="email" autoComplete="email" required placeholder="you@example.com" value={email} onChange={event => setEmail(event.target.value)} /></label> : <label className="r2s-label">Verification code<input className="r2s-input r2s-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required placeholder="000000" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label>}
      <Action disabled={step === "code" && code.length !== 6}>{step === "email" ? "Send verification code" : "Verify and continue"}</Action>
      {step === "code" && <button type="button" className="r2s-text-button r2s-align-start" onClick={() => { setStep("email"); setCode(""); }}>Use a different email</button>}
    </form>}
  </Editorial></>;
}

function RegionGoals({ childName }: PrototypeProps) {
  const [step, setStep] = useState(0);
  const [country, setCountry] = useState<"Canada" | "United States">("Canada");
  const [region, setRegion] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);
  const question = step > 0 ? GOAL_QUESTIONS[step - 1] : null;
  return <><Header><Progress percent={done ? 100 : 60 + step * 10} label={done ? "All set" : step === 0 ? "Your region" : `Your goals · ${step} of 3`} /></Header>
    <Editorial number={step === 0 ? "01" : String(step).padStart(2, "0")} eyebrow={step === 0 ? "For your family" : "Your goals"}>
      {done ? <section className="r2s-end" data-part="completion-banner" role="status"><span className="r2s-done-mark" aria-hidden="true">✓</span><h1 className="r2s-title">A good place to start.</h1><p className="r2s-lead">Thank you. {childName || "Your child"}’s region and goals are saved.</p><button className="r2s-text-button" type="button" onClick={() => { setDone(false); setStep(0); }}>Review your answers <span aria-hidden="true">→</span></button></section> : <form className="r2s-fields" data-part="region-goals" onSubmit={event => {
        event.preventDefault(); if (!step && !region) return; if (question && !answers[question.id]) return;
        if (step === GOAL_QUESTIONS.length) setDone(true); else setStep(current => current + 1);
      }}>
        <h1 className={`r2s-title ${question ? "r2s-goal-title" : ""}`}>{question ? question.question : "Where do you live?"}</h1>
        {question ? <fieldset className="r2s-fieldset r2s-goal-options" data-part="goal-question"><legend className="r2s-sr">{question.question}</legend>
          {question.options.map((option, index) => <label key={option} className={`r2s-option ${answers[question.id] === option ? "r2s-selected" : ""}`}>
            <input className="r2s-radio" type="radio" name={question.id} value={option} checked={answers[question.id] === option} required onChange={() => setAnswers(current => ({ ...current, [question.id]: option }))} />
            <span className="r2s-option-number" aria-hidden="true">0{index + 1}</span><span className="r2s-option-copy">{option}</span><span className="r2s-option-check" aria-hidden="true">{answers[question.id] === option ? "✓" : ""}</span>
          </label>)}
        </fieldset> : <>
          <p className="r2s-lead">A little more about your family.</p>
          <fieldset className="r2s-fieldset"><legend className="r2s-label">Country</legend><div className="r2s-countries">{(["Canada", "United States"] as const).map(value => <button className={`r2s-country ${country === value ? "r2s-selected" : ""}`} type="button" key={value} aria-pressed={country === value} onClick={() => { setCountry(value); setRegion(""); }}>{value}<span aria-hidden="true">{country === value ? "✓" : ""}</span></button>)}</div></fieldset>
          <label className="r2s-label">{country === "Canada" ? "Province" : "State"}<select className="r2s-input" required value={region} onChange={event => setRegion(event.target.value)}><option value="">Select {country === "Canada" ? "province" : "state"}</option>{(country === "Canada" ? CANADA_PROVINCES : US_STATES).map(value => <option key={value}>{value}</option>)}</select></label>
        </>}
        <div className="r2s-form-actions">{step > 0 && <button className="r2s-text-button" type="button" onClick={() => setStep(current => current - 1)}>← Back</button>}<Action disabled={question ? !answers[question.id] : !region}>{step === GOAL_QUESTIONS.length ? "Finish" : "Continue"}</Action></div>
      </form>}
    </Editorial>
  </>;
}

function EditorialFlow(props: PrototypeProps) {
  const question = props.screen === "facts" || props.screen === "question-fraction" || props.screen === "question-remainder";
  return <div className={`r2s-root ${props.viewport === "phone" ? "r2s-phone" : ""} ${question ? "r2s-question-screen" : "r2s-form-screen"}`} data-look="warm" data-part="r2-4-experience">
    {question ? <Question key={props.screen} {...props} /> : props.screen === "start" ? <Start {...props} /> : props.screen === "rules" ? <Rules {...props} /> : props.screen === "end-email" ? <EndEmail {...props} /> : <RegionGoals {...props} />}
  </div>;
}

export const R2_SOL_VARIANTS: readonly VariantDefinition[] = [
  { id: "r2-4", model: "GPT-6.1 Sol High", shortLabel: "R2 · 4", name: "Editorial Flow", summary: "Segmented progress, an open math canvas, and a horizontal answer dock. A numbered editorial flow from first name to family goals.", Component: EditorialFlow },
];
