"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import {
  CANADA_PROVINCES, GOAL_QUESTIONS, GRADES, REQUIRED_COPY, SAMPLE_FACTS,
  SAMPLE_FRACTION_QUESTION, SAMPLE_REMAINDER_QUESTION, US_STATES,
  type PrototypeProps,
} from "../types";

type Design = 1 | 2 | 3 | 4;
type ExperienceProps = PrototypeProps & { design: Design };
type Slots = { question: ReactNode; answer: ReactNode; pad: ReactNode; later: ReactNode; progress: ReactNode };

function Wordmark() {
  return <span className="sv-wordmark"><i className="sv-brand-square" aria-hidden="true" />Unica Learning</span>;
}

function Primary({ children, onClick, disabled = false }: { children: ReactNode; onClick?: () => void; disabled?: boolean }) {
  return <button className="sv-primary" type={onClick ? "button" : "submit"} onClick={onClick} disabled={disabled}>{children}<span aria-hidden="true">↗</span></button>;
}

function ChapterRail({ active, childName }: { active: string; childName: string }) {
  return <aside className="sv1-rail" data-part="chapter-rail">
    <span className="sv-eyebrow">Placement test</span>
    <ol className="sv1-chapters">{["Get ready", "Warm up", "Your questions", "Your report"].map((label, index) => <li className={`sv1-chapter ${active === label ? "sv1-current" : ""}`} key={label} aria-current={active === label ? "step" : undefined}><span className="sv1-chapter-number">0{index + 1}</span>{label}</li>)}</ol>
    <span className="sv1-rail-name">{childName || "Your child"}<span className="sv-muted">One step at a time.</span></span>
  </aside>;
}

function Progress({ design, facts, remainder }: { design: Design; facts: boolean; remainder: boolean }) {
  const sample = remainder ? SAMPLE_REMAINDER_QUESTION : SAMPLE_FRACTION_QUESTION;
  const percent = facts ? 15 : sample.progressPercent;
  return <div className={`sv-progress sv${design}-progress`} data-part="progress-bar">
    <span className="sv-progress-label">{facts ? "A two-minute warm-up" : sample.progressLabel}</span>
    <div className="sv-progress-track" role="progressbar" aria-label={facts ? "Warm-up progress" : "Placement progress"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} style={{ "--sv-progress": `${percent}%` } as CSSProperties}>
      {design === 4 ? Array.from({ length: 12 }, (_, i) => <span key={i} className={`sv-progress-segment ${i < Math.round(percent * 12 / 100) ? "sv-segment-filled" : ""}`} />) : <span className="sv-progress-fill" />}
    </div>
  </div>;
}

const PAD_KEYS: Record<Design, readonly string[]> = {
  1: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "-", "0", ".", "erase"],
  2: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", ".", "-", "erase"],
  3: ["7", "8", "9", "4", "5", "6", "1", "2", "3", "-", "0", ".", "erase"],
  4: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", ".", "-", "erase"],
};

function NumberPad({ design, onKey, onSubmit, disabled }: { design: Design; onKey: (key: string) => void; onSubmit: () => void; disabled: boolean }) {
  return <section className={`sv-pad sv${design}-pad`} data-part="answer-pad" aria-label="Answer pad">
    <div className="sv-pad-keys">{PAD_KEYS[design].map(key => <button type="button" key={key} aria-label={key === "erase" ? "Delete last digit" : key === "-" ? "Minus" : key === "." ? "Decimal point" : key} className={`sv-key ${key === "erase" ? "sv-key-erase" : ""}`} onMouseDown={event => event.preventDefault()} onClick={() => onKey(key)}>{key === "erase" ? <span aria-hidden="true">⌫</span> : key}</button>)}</div>
    <Primary onClick={onSubmit} disabled={disabled}>Submit</Primary>
  </section>;
}

function StaticFraction({ numerator, denominator }: { numerator: string; denominator: string }) {
  return <span className="sv-static-fraction" aria-label={`${numerator} over ${denominator}`}><span className="sv-fraction-number">{numerator}</span><span className="sv-fraction-number">{denominator}</span></span>;
}

function QuestionLayout({ design, slots }: { design: Design; slots: Slots }) {
  if (design === 1) return <div className="sv1-question-layout"><div className="sv1-page">{slots.progress}<div className="sv1-question-body">{slots.question}{slots.answer}</div>{slots.later}</div><aside className="sv1-key-column"><span className="sv-eyebrow">Your answer</span>{slots.pad}<span className="sv-pad-note">Use the number pad or your keyboard.</span></aside></div>;
  if (design === 2) return <div className="sv2-question-layout">{slots.progress}<div className="sv2-stage">{slots.question}{slots.answer}</div><div className="sv2-dock">{slots.pad}{slots.later}</div></div>;
  if (design === 3) return <div className="sv3-question-layout"><section className="sv3-reading-pane"><span className="sv-eyebrow">One question at a time</span>{slots.question}{slots.later}</section>{slots.progress}<section className="sv3-answer-pane"><span className="sv-eyebrow">Your answer</span>{slots.answer}{slots.pad}</section></div>;
  return <div className="sv4-question-layout">{slots.progress}<section className="sv4-question-row"><span className="sv4-margin-number" aria-hidden="true">{slots.question ? "Q." : ""}</span>{slots.question}</section><section className="sv4-answer-tray"><div className="sv4-answer-space"><span className="sv-eyebrow">Write your answer</span>{slots.answer}</div>{slots.pad}</section>{slots.later}</div>;
}

function QuestionScreen({ design, screen, onNavigate }: ExperienceProps) {
  const facts = screen === "facts";
  const remainder = screen === "question-remainder";
  const [factIndex, setFactIndex] = useState(0);
  const [values, setValues] = useState<[string, string]>(["", ""]);
  const [active, setActive] = useState<0 | 1>(0);
  const [sent, setSent] = useState(false);
  const sample = remainder ? SAMPLE_REMAINDER_QUESTION : SAMPLE_FRACTION_QUESTION;
  const label = facts ? "Your answer" : remainder ? active === 0 ? "Quotient" : "Remainder" : active === 0 ? "Numerator" : "Denominator";
  const write = (value: string, field: 0 | 1 = active) => setValues(current => {
    const next: [string, string] = [...current];
    next[field] = value.replace(/[^0-9.\-]/g, "").slice(0, 8);
    return next;
  });
  const key = (value: string) => setValues(current => {
    const next: [string, string] = [...current];
    next[active] = value === "erase" ? current[active].slice(0, -1) : (current[active] + value).slice(0, 8);
    return next;
  });
  const submit = () => {
    if (facts) { setFactIndex(index => (index + 1) % SAMPLE_FACTS.length); setValues(["", ""]); }
    else onNavigate(remainder ? "end-email" : "question-remainder");
  };
  const field = (index: 0 | 1, name: string) => <label className={`sv-answer-field ${active === index ? "sv-field-active" : ""}`}>
    <input className="sv-answer-input" aria-label={name} autoComplete="off" inputMode="none" value={values[index]} onFocus={() => setActive(index)} onClick={() => setActive(index)} onChange={event => write(event.target.value, index)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); if (values[0] && (facts || values[1])) submit(); } }} />
    <span className="sv-answer-placeholder" aria-hidden="true">{values[index] ? "" : "?"}</span>
  </label>;
  const question = <div className="sv-question" data-part="question-prompt">
    <div className="sv-question-meta"><span className="sv-eyebrow">{facts ? "A little warm-up" : sample.eyebrow}</span>{facts && <span className="sv-timer" data-part="warm-up-timer" aria-label="1 minute 42 seconds remaining">1:42</span>}</div>
    <h1 className="sv-question-heading">{facts ? "Find your rhythm." : remainder ? "A little division." : "Let’s add these."}</h1>
    <p className="sv-instruction">{facts ? "Work out each answer in your head." : sample.prompt}</p>
    <div className="sv-equation" aria-label={facts ? `${SAMPLE_FACTS[factIndex].prompt} equals` : remainder ? "47 divided by 6 equals" : "3 over 4 plus 1 over 8 equals"}>
      {facts ? <>{SAMPLE_FACTS[factIndex].prompt} <span className="sv-equals">=</span></> : remainder ? SAMPLE_REMAINDER_QUESTION.expression : <><StaticFraction numerator={SAMPLE_FRACTION_QUESTION.leftNum} denominator={SAMPLE_FRACTION_QUESTION.leftDen} /><span className="sv-operator">{SAMPLE_FRACTION_QUESTION.operator}</span><StaticFraction numerator={SAMPLE_FRACTION_QUESTION.rightNum} denominator={SAMPLE_FRACTION_QUESTION.rightDen} /><span className="sv-equals">=</span></>}
    </div>
  </div>;
  const answer = <div className="sv-answer" data-part={facts ? "facts-input" : remainder ? "remainder-input" : "fraction-input"}>
    <div className={`sv-answer-boxes ${!facts && !remainder ? "sv-answer-fraction" : "sv-answer-inline"}`}>
      {field(0, facts ? "Warm-up answer" : remainder ? "Quotient" : "Numerator")}
      {!facts && <>{remainder && <span className="sv-remainder-r">R</span>}{field(1, remainder ? "Remainder" : "Denominator")}</>}
    </div>
    <span className="sv-field-caption" aria-live="polite">{label}</span>
  </div>;
  const later = <div className="sv-later" data-part={facts ? "warm-up-continue" : "finish-later"}>
    {facts ? <button className="sv-text-button" type="button" onClick={() => onNavigate("question-fraction")}>Continue to questions <span aria-hidden="true">→</span></button> : <><button className="sv-text-button" type="button" aria-expanded={sent} onClick={() => setSent(value => !value)}>{REQUIRED_COPY.finishLater}</button>{sent && <p className="sv-confirmation" role="status">{"One-time link sent \u2014 email not saved"}</p>}</>}
  </div>;
  return <QuestionLayout design={design} slots={{ question, answer, later, progress: <Progress design={design} facts={facts} remainder={remainder} />, pad: <NumberPad design={design} onKey={key} onSubmit={submit} disabled={!values[0] || (!facts && !values[1])} /> }} />;
}

function Welcome({ childName, onChildNameChange, grade, onGradeChange, onNavigate }: ExperienceProps) {
  return <form className="sv-form sv-start-form" onSubmit={event => { event.preventDefault(); onNavigate("rules"); }}>
    <span className="sv-eyebrow">A starting point, just for you</span>
    <h1 className="sv-title">A little math.<br /><span className="sv-title-mark">A good place to start.</span></h1>
    <p className="sv-lead">Let’s find the right starting point for your child.</p>
    <label className="sv-label">Child’s first name<input className="sv-input" name="childName" autoComplete="given-name" value={childName} onChange={event => onChildNameChange(event.target.value)} placeholder="First name" required maxLength={40} /></label>
    <fieldset className="sv-grade-field" data-part="grade-picker"><legend className="sv-label">School grade</legend><div className="sv-grades">{GRADES.map(value => <button type="button" className={`sv-grade ${grade === value ? "sv-selected" : ""}`} aria-pressed={grade === value} key={value} onClick={() => onGradeChange(value)}><span className="sv-grade-prefix">Grade </span>{value}</button>)}</div></fieldset>
    <Primary>Let’s begin</Primary><p className="sv-device-note">{REQUIRED_COPY.deviceNote}</p>
  </form>;
}

function Rules({ childName, onNavigate }: ExperienceProps) {
  return <section className="sv-form sv-rules" data-part="rules-card"><span className="sv-eyebrow">Before you start</span><h1 className="sv-title">Your own work.<br /><span className="sv-title-mark">Your starting point.</span></h1><p className="sv-rules-greeting">Ready, {childName || "there"}?</p><div className="sv-rules-main"><span className="sv-rule-number" aria-hidden="true">01</span><p className="sv-rule-copy">{REQUIRED_COPY.rulesMain}</p></div><div className="sv-rules-paper"><span className="sv-rule-number" aria-hidden="true">02</span><p className="sv-rule-copy">{REQUIRED_COPY.rulesScrapPaper}</p></div><Primary onClick={() => onNavigate("facts")}>I’m ready</Primary></section>;
}

function EndEmail({ childName, onNavigate }: ExperienceProps) {
  const [step, setStep] = useState<"celebrate" | "email" | "code">("celebrate");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  return <section className="sv-form sv-end" data-part="end-email">
    <span className="sv-celebration-mark" aria-hidden="true">✳</span>
    <span className="sv-eyebrow">{step === "celebrate" ? `Well done, ${childName || "you"}` : "For the parent"}</span>
    <h1 className="sv-title">{step === "celebrate" ? REQUIRED_COPY.endHeading : step === "email" ? "See the starting point." : "Check your email."}</h1>
    {step === "celebrate" ? <><p className="sv-lead">{childName || "You"}, thank you for giving it a try.</p><p className="sv-support">You can pass the screen to your parent now.</p><Primary onClick={() => setStep("email")}>Continue with a parent</Primary></> : step === "email" ? <form className="sv-form-inner" onSubmit={event => { event.preventDefault(); setStep("code"); }}><p className="sv-support">Enter your email to continue to your child’s placement report.</p><label className="sv-label">Parent email<input className="sv-input" type="email" name="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} required placeholder="you@example.com" /></label><Primary>Send verification code</Primary></form> : <form className="sv-form-inner" onSubmit={event => { event.preventDefault(); if (code.length === 6) onNavigate("region-goals"); }}><p className="sv-support">Enter the 6-digit code sent to <strong className="sv-email-address">{email}</strong>.</p><label className="sv-label">Verification code<input className="sv-input sv-code" inputMode="numeric" autoComplete="one-time-code" name="code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" required /></label><Primary disabled={code.length !== 6}>Continue</Primary><button className="sv-text-button" type="button" onClick={() => setStep("email")}>Use a different email</button></form>}
  </section>;
}

function RegionGoals() {
  const [country, setCountry] = useState<"Canada" | "United States">("Canada");
  const [region, setRegion] = useState("");
  const [goals, setGoals] = useState<Record<string, string>>({});
  const [complete, setComplete] = useState(false);
  return <form className="sv-form sv-goals-form" data-part="region-goals" onSubmit={event => { event.preventDefault(); setComplete(true); }}>
    <span className="sv-eyebrow">For your family</span><h1 className="sv-title">Make it your own.</h1><p className="sv-support">Your region and goals help shape the next step.</p>
    <fieldset className="sv-country-field"><legend className="sv-label">Country</legend><div className="sv-country-toggle">{(["Canada", "United States"] as const).map(value => <button className={`sv-country ${country === value ? "sv-selected" : ""}`} type="button" key={value} aria-pressed={country === value} onClick={() => { setCountry(value); setRegion(""); setComplete(false); }}>{value}</button>)}</div></fieldset>
    <label className="sv-label">{country === "Canada" ? "Province" : "State"}<select className="sv-input" value={region} onChange={event => { setRegion(event.target.value); setComplete(false); }} required><option value="">Select {country === "Canada" ? "province" : "state"}</option>{(country === "Canada" ? CANADA_PROVINCES : US_STATES).map(value => <option key={value}>{value}</option>)}</select></label>
    <div className="sv-goals">{GOAL_QUESTIONS.map((question, index) => <label className="sv-label sv-goal" key={question.id}><span className="sv-goal-title"><span className="sv-goal-number">0{index + 1}</span>{question.question}</span><select className="sv-input" required value={goals[question.id] ?? ""} onChange={event => { setGoals(current => ({ ...current, [question.id]: event.target.value })); setComplete(false); }}><option value="">Choose an answer</option>{question.options.map(option => <option key={option}>{option}</option>)}</select></label>)}</div>
    {complete ? <div className="sv-complete" role="status" data-part="completion-banner"><span className="sv-complete-check" aria-hidden="true">✓</span><span>Placement report ready</span></div> : <Primary>See placement report</Primary>}
  </form>;
}

function FormScreen(props: ExperienceProps) {
  if (props.screen === "start") return <Welcome {...props} />;
  if (props.screen === "rules") return <Rules {...props} />;
  if (props.screen === "end-email") return <EndEmail {...props} />;
  return <RegionGoals />;
}

function Companion({ screen, childName }: ExperienceProps) {
  const ending = screen === "end-email" || screen === "region-goals";
  return <aside className="sv-companion" data-part="welcome-panel"><div className="sv-companion-corner" aria-hidden="true" /><span className="sv-eyebrow">{ending ? "The next chapter" : "A starting point"}</span><div className="sv-companion-graphic" aria-hidden="true"><span className="sv-graphic-tile">3</span><span className="sv-graphic-line" /><span className="sv-graphic-tile">4</span><span className="sv-graphic-plus">+</span><span className="sv-graphic-tile sv-graphic-small">1<span className="sv-graphic-line" />8</span></div><p className="sv-companion-title">{ending ? `Room to grow, ${childName || "together"}.` : "Every child starts somewhere."}</p><span className="sv-support">{ending ? "A little more about your family." : "Let’s find a good place to begin."}</span></aside>;
}

export function SolExperience(props: ExperienceProps) {
  const { design, screen, viewport, childName } = props;
  const isQuestion = screen === "facts" || screen === "question-fraction" || screen === "question-remainder";
  const chapter = screen === "facts" ? "Warm up" : isQuestion ? "Your questions" : screen === "end-email" || screen === "region-goals" ? "Your report" : "Get ready";
  return <main className={`sv-root sv${design}-root ${viewport === "phone" ? "sv-phone" : ""} ${isQuestion ? "sv-question-screen" : "sv-form-screen"}`} data-look="warm" data-part={`sol-${design}-experience`}>
    <header className="sv-header"><Wordmark /><span className="sv-header-meta">{isQuestion ? childName || "Your questions" : "Placement test"}</span></header>
    <div className={`sv-body sv${design}-body`}>
      {design === 1 && <ChapterRail active={chapter} childName={childName} />}
      {isQuestion ? <QuestionScreen key={screen} {...props} /> : design === 1 ? <div className="sv1-form-layout"><FormScreen key={screen} {...props} /></div> : design === 2 ? <div className="sv2-form-layout"><span className="sv2-step-dot" aria-hidden="true" /><FormScreen key={screen} {...props} /></div> : design === 3 ? <div className="sv3-form-layout"><Companion {...props} /><FormScreen key={screen} {...props} /></div> : <div className="sv4-form-layout"><aside className="sv4-form-margin"><span className="sv-eyebrow">Placement</span><span className="sv4-section-number" aria-hidden="true">{screen === "start" ? "01" : screen === "rules" ? "02" : "03"}</span><span className="sv-support">{chapter}</span></aside><FormScreen key={screen} {...props} /></div>}
    </div>
  </main>;
}
