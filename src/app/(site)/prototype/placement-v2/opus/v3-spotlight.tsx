"use client";

// opus-3 "Spotlight": no panes, no cards. One giant centred thing per screen, a ring progress meter in the
// header, and a floating two-row keypad dock with Submit built in. Parent screens run one question at a time.

import { useState, type ReactNode } from "react";
import {
  GOAL_QUESTIONS,
  GRADES,
  REQUIRED_COPY,
  SAMPLE_FRACTION_QUESTION as FQ,
  SAMPLE_REMAINDER_QUESTION as RQ,
  type PrototypeProps,
} from "../types";
import {
  AnswerBox,
  CodeInput,
  DoneBanner,
  FinishLater,
  FractionInput,
  PadButton,
  RemainderInput,
  StaticFraction,
  Wordmark,
  regionLabel,
  rootClass,
  useAnswerBoxes,
  useCountdown,
  useEndFlow,
  useFactsFlow,
  useGoalsFlow,
  usePadKeyboard,
  type PadKey,
} from "./shared";
import "./v3-spotlight.css";

const DOCK: readonly PadKey[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", ".", "-", "del"];

type Nav = PrototypeProps["onNavigate"];

export function Spotlight(props: PrototypeProps) {
  const { screen, viewport, childName } = props;
  return (
    <div className={rootClass("ov3", viewport, screen)}>
      {screen === "start" && <Start {...props} />}
      {screen === "rules" && <Rules onNavigate={props.onNavigate} />}
      {screen === "facts" && <Facts onNavigate={props.onNavigate} />}
      {screen === "question-fraction" && <FractionQ onNavigate={props.onNavigate} />}
      {screen === "question-remainder" && <RemainderQ onNavigate={props.onNavigate} />}
      {screen === "end-email" && <End childName={childName} onNavigate={props.onNavigate} />}
      {screen === "region-goals" && <Region childName={childName} />}
    </div>
  );
}

function Top({ children }: { children?: ReactNode }) {
  return (
    <header className="ov3-top">
      <Wordmark />
      <div className="ov3-top-right">{children}</div>
    </header>
  );
}

function Ring({ percent, label }: { percent: number; label: string }) {
  const r = 17;
  const c = 2 * Math.PI * r;
  return (
    <div className="ov3-ring" data-part="progress-bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">
        <circle cx="22" cy="22" r={r} className="ov3-ring-track" />
        <circle cx="22" cy="22" r={r} className="ov3-ring-fill" strokeDasharray={c} strokeDashoffset={c * (1 - percent / 100)} />
      </svg>
      <span>{label}</span>
    </div>
  );
}

function Dock({ press, submit, canSubmit }: { press: (k: PadKey) => void; submit: () => void; canSubmit: boolean }) {
  return (
    <div className="ov3-dock" data-part="answer-pad">
      {DOCK.map((k) => (
        <PadButton key={k} k={k} onPress={press} className="ov3-key" />
      ))}
      <button type="button" className="ov-btn ov3-submit" disabled={!canSubmit} onClick={submit}>
        Submit
      </button>
    </div>
  );
}

/* ---------- start: one sentence ---------- */

function Start({ childName, onChildNameChange, grade, onGradeChange, onNavigate }: PrototypeProps) {
  const lo = GRADES[0];
  const hi = GRADES[GRADES.length - 1];
  return (
    <>
      <Top />
      <main className="ov3-stage ov-enter">
        <span className="ov-eyebrow">Placement test</span>
        <p className="ov3-sentence">
          <input
            className="ov3-name"
            aria-label="Child's first name"
            value={childName}
            size={Math.max(childName.length, 7)}
            onChange={(e) => onChildNameChange(e.target.value)}
            placeholder="First name"
            autoComplete="off"
          />{" "}
          is in{" "}
          <span className="ov3-stepper" data-part="grade-picker">
            <button type="button" aria-label="Lower grade" disabled={grade <= lo} onClick={() => onGradeChange(grade - 1)}>
              −
            </button>
            <span aria-live="polite">Grade {grade}</span>
            <button type="button" aria-label="Higher grade" disabled={grade >= hi} onClick={() => onGradeChange(grade + 1)}>
              +
            </button>
          </span>
          .
        </p>
        <div className="ov3-ticks" aria-hidden="true">
          {GRADES.map((g) => (
            <button key={g} type="button" tabIndex={-1} className={g === grade ? "is-on" : ""} onClick={() => onGradeChange(g)}>
              {g}
            </button>
          ))}
        </div>
        <p className="ov3-note">{REQUIRED_COPY.deviceNote}</p>
        <button type="button" className="ov-btn ov-btn-arrow ov3-cta" disabled={!childName.trim()} onClick={() => onNavigate("rules")}>
          Start
        </button>
      </main>
    </>
  );
}

/* ---------- rules: one statement ---------- */

function Rules({ onNavigate }: { onNavigate: Nav }) {
  return (
    <>
      <Top />
      <main className="ov3-stage ov-enter">
        <div className="ov3-rules" data-part="rules-card">
          <p className="ov3-rule-main">{REQUIRED_COPY.rulesMain}</p>
          <p className="ov3-rule-sub">
            <mark>{REQUIRED_COPY.rulesScrapPaper}</mark>
          </p>
        </div>
        <button type="button" className="ov-btn ov-btn-arrow ov3-cta" onClick={() => onNavigate("facts")}>
          I understand
        </button>
      </main>
    </>
  );
}

/* ---------- facts ---------- */

function Facts({ onNavigate }: { onNavigate: Nav }) {
  const [timer, timerRef] = useCountdown();
  const flow = useFactsFlow(() => onNavigate("question-fraction"));
  const keyRef = usePadKeyboard(flow.press, flow.submit);
  return (
    <div ref={keyRef} className="ov3-frame">
      <div className="ov3-drain" aria-hidden="true">
        <i style={{ width: `${timer.fraction * 100}%` }} />
      </div>
      <Top>
        <span ref={timerRef} className="ov3-clock" data-part="timer">
          Warm-up · {timer.label}
        </span>
      </Top>
      <main className="ov3-stage">
        <div className="ov3-expr ov3-fact" key={flow.index}>
          <span>{flow.fact.prompt} =</span>
          <AnswerBox label="Answer" value={flow.value} focused onFocus={() => undefined} />
        </div>
        <div className="ov3-dots" aria-label={`Fact ${flow.index + 1} of ${flow.total}`}>
          {Array.from({ length: flow.total }, (_, i) => (
            <i key={i} className={i <= flow.index ? "is-on" : ""} />
          ))}
        </div>
      </main>
      <Dock press={flow.press} submit={flow.submit} canSubmit={flow.value !== ""} />
      <div className="ov3-under">
        <button type="button" className="ov-link" onClick={() => onNavigate("question-fraction")}>
          Go to the questions
        </button>
      </div>
    </div>
  );
}

/* ---------- questions ---------- */

function QuestionFrame({
  eyebrow,
  prompt,
  label,
  percent,
  children,
  press,
  submit,
  canSubmit,
}: {
  eyebrow: string;
  prompt: string;
  label: string;
  percent: number;
  children: ReactNode;
  press: (k: PadKey) => void;
  submit: () => void;
  canSubmit: boolean;
}) {
  return (
    <>
      <Top>
        <Ring percent={percent} label={label} />
      </Top>
      <main className="ov3-stage">
        <span className="ov-eyebrow">{eyebrow}</span>
        <p className="ov3-prompt">{prompt}</p>
        <div className="ov3-expr">{children}</div>
      </main>
      <Dock press={press} submit={submit} canSubmit={canSubmit} />
      <div className="ov3-under">
        <FinishLater />
        <span className="ov3-kbd">You can type on a keyboard too.</span>
      </div>
    </>
  );
}

function FractionQ({ onNavigate }: { onNavigate: Nav }) {
  const boxes = useAnswerBoxes(["num", "den"] as const);
  const submit = () => onNavigate("question-remainder");
  const keyRef = usePadKeyboard(boxes.press, submit);
  return (
    <div ref={keyRef} className="ov3-frame">
      <QuestionFrame eyebrow={FQ.eyebrow} prompt={FQ.prompt} label={FQ.progressLabel} percent={FQ.progressPercent} press={boxes.press} submit={submit} canSubmit={boxes.filled}>
        <StaticFraction num={FQ.leftNum} den={FQ.leftDen} />
        <span className="ov3-op">{FQ.operator}</span>
        <StaticFraction num={FQ.rightNum} den={FQ.rightDen} />
        <span className="ov3-op">=</span>
        <FractionInput boxes={boxes} />
      </QuestionFrame>
    </div>
  );
}

function RemainderQ({ onNavigate }: { onNavigate: Nav }) {
  const boxes = useAnswerBoxes(["q", "r"] as const);
  const submit = () => onNavigate("end-email");
  const keyRef = usePadKeyboard(boxes.press, submit);
  return (
    <div ref={keyRef} className="ov3-frame">
      <QuestionFrame eyebrow={RQ.eyebrow} prompt={RQ.prompt} label={RQ.progressLabel} percent={RQ.progressPercent} press={boxes.press} submit={submit} canSubmit={boxes.filled}>
        <span>{RQ.expression}</span>
        <RemainderInput boxes={boxes} />
      </QuestionFrame>
    </div>
  );
}

/* ---------- end: three full-screen moments ---------- */

function End({ childName, onNavigate }: { childName: string; onNavigate: Nav }) {
  const flow = useEndFlow();
  return (
    <>
      <Top />
      <main className="ov3-stage ov-enter" key={flow.step}>
        {flow.step === "celebrate" && (
          <div className="ov3-glow" data-part="celebration">
            <h1>{REQUIRED_COPY.endHeading}</h1>
            <p>Great work, {childName || "friend"}.</p>
            <button type="button" className="ov-btn ov-btn-arrow" onClick={() => flow.setStep("email")}>
              Hand this to a parent
            </button>
          </div>
        )}
        {flow.step === "email" && (
          <form
            className="ov3-ask"
            data-part="parent-email"
            onSubmit={(e) => {
              e.preventDefault();
              if (flow.emailValid) flow.setStep("code");
            }}
          >
            <span className="ov-eyebrow">For parents</span>
            <label className="ov3-ask-q" htmlFor="ov3-email">
              Where should we send {childName ? `${childName}'s` : "the"} report?
            </label>
            <input id="ov3-email" className="ov3-line-input" type="email" value={flow.email} onChange={(e) => flow.setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
            <button type="submit" className="ov-btn ov-btn-arrow ov3-cta" disabled={!flow.emailValid}>
              Send code
            </button>
          </form>
        )}
        {flow.step === "code" && (
          <div className="ov3-ask" data-part="parent-email">
            <span className="ov-eyebrow">Check your email</span>
            <p className="ov3-ask-q">Enter the 6-digit code.</p>
            <p className="ov3-note">Sent to {flow.email}</p>
            <CodeInput value={flow.code} onChange={flow.setCode} />
            <button type="button" className="ov-btn ov-btn-arrow ov3-cta" disabled={!flow.codeValid} onClick={() => onNavigate("region-goals")}>
              Verify and continue
            </button>
            <button type="button" className="ov-link" onClick={() => flow.setStep("email")}>
              Use a different email
            </button>
          </div>
        )}
      </main>
    </>
  );
}

/* ---------- region + goals: one question at a time ---------- */

function Region({ childName }: { childName: string }) {
  const g = useGoalsFlow();
  const [step, setStep] = useState(0);
  const total = GOAL_QUESTIONS.length + 1;
  const q = step > 0 && step <= GOAL_QUESTIONS.length ? GOAL_QUESTIONS[step - 1] : null;
  const pick = (id: string, option: string) => {
    g.setAnswer(id, option);
    window.setTimeout(() => setStep((s) => Math.min(s + 1, total)), 260);
  };
  return (
    <>
      <Top>
        <div className="ov3-steps" aria-label={`Question ${Math.min(step + 1, total)} of ${total}`}>
          {Array.from({ length: total }, (_, i) => (
            <button key={i} type="button" className={i === step ? "is-now" : i < step ? "is-done" : ""} aria-label={`Question ${i + 1}`} onClick={() => setStep(i)} />
          ))}
        </div>
      </Top>
      <main className="ov3-stage ov-enter" key={step}>
        {step === 0 && (
          <div className="ov3-ask" data-part="region-select">
            <span className="ov-eyebrow">For parents · 1 of {total}</span>
            <p className="ov3-ask-q">Where do you live?</p>
            <div className="ov-toggle" data-part="country-toggle">
              {(["Canada", "United States"] as const).map((c) => (
                <button key={c} type="button" aria-pressed={g.country === c} onClick={() => g.setCountry(c)}>
                  {c}
                </button>
              ))}
            </div>
            <label className="ov3-select">
              <span className="ov-sr">{regionLabel(g.country)}</span>
              <select className="ov-select" value={g.region} onChange={(e) => g.setRegion(e.target.value)}>
                <option value="">Choose a {regionLabel(g.country).toLowerCase()}</option>
                {g.regions.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            <button type="button" className="ov-btn ov-btn-arrow ov3-cta" disabled={!g.region} onClick={() => setStep(1)}>
              Next
            </button>
          </div>
        )}
        {q && (
          <div className="ov3-ask" data-part="goal-question">
            <span className="ov-eyebrow">
              For parents · {step + 1} of {total}
            </span>
            <p className="ov3-ask-q">{q.question}</p>
            <div className="ov3-cards" role="radiogroup" aria-label={q.question}>
              {q.options.map((o) => (
                <button key={o} type="button" role="radio" aria-checked={g.answers[q.id] === o} onClick={() => pick(q.id, o)}>
                  {o}
                </button>
              ))}
            </div>
          </div>
        )}
        {step === total && (
          <div className="ov3-ask" data-part="goals-finish">
            {g.done ? (
              <DoneBanner childName={childName} className="ov3-done" />
            ) : (
              <>
                <span className="ov-eyebrow">All set</span>
                <p className="ov3-ask-q">{g.complete ? "Thank you. Your report is ready to see." : "A question still needs an answer."}</p>
                <button type="button" className="ov-btn ov-btn-arrow ov3-cta" disabled={!g.complete} onClick={() => g.setDone(true)}>
                  See placement report
                </button>
              </>
            )}
          </div>
        )}
      </main>
    </>
  );
}
