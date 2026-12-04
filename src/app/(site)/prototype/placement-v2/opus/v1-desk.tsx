"use client";

// opus-1 "Calm Desk": a two-pane desk. Question on a soft left pane, a phone-style keypad on the right,
// and a full-width top progress band. Phone stacks question over a thumb-zone keypad.

import type { ReactNode } from "react";
import {
  GOAL_QUESTIONS,
  GRADES,
  REQUIRED_COPY,
  SAMPLE_FRACTION_QUESTION as FQ,
  SAMPLE_REMAINDER_QUESTION as RQ,
  type PrototypeProps,
  type PrototypeScreen,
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
import "./v1-desk.css";

const STEP_LABEL: Record<PrototypeScreen, string> = {
  start: "Set up",
  rules: "Rules",
  facts: "Warm-up",
  "question-fraction": "Questions",
  "question-remainder": "Questions",
  "end-email": "Finish",
  "region-goals": "For parents",
};

const PAD: readonly PadKey[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "-"];

type Nav = PrototypeProps["onNavigate"];

export function CalmDesk(props: PrototypeProps) {
  const { screen, viewport, childName, grade } = props;
  return (
    <div className={rootClass("ov1", viewport, screen)}>
      <header className="ov1-top">
        <Wordmark />
        <span className="ov1-step">{STEP_LABEL[screen]}</span>
        {screen !== "start" && (
          <span className="ov1-who">
            {childName || "Your child"} · Grade {grade}
          </span>
        )}
      </header>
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

function Split({ left, right, tone = "soft" }: { left: ReactNode; right: ReactNode; tone?: "soft" | "field" }) {
  return (
    <main className="ov1-split">
      <section className={`ov1-left ov1-left-${tone}`}>{left}</section>
      <section className="ov1-right">{right}</section>
    </main>
  );
}

function DeskPad({
  press,
  submit,
  canSubmit,
  submitLabel = "Submit",
}: {
  press: (k: PadKey) => void;
  submit: () => void;
  canSubmit: boolean;
  submitLabel?: string;
}) {
  return (
    <div className="ov1-pad" data-part="answer-pad">
      {PAD.map((k) => (
        <PadButton key={k} k={k} onPress={press} className="ov1-key" />
      ))}
      <PadButton k="del" onPress={press} className="ov1-key" />
      <button type="button" className="ov-btn ov1-submit" disabled={!canSubmit} onClick={submit}>
        {submitLabel}
      </button>
    </div>
  );
}

function Progress({ label, percent }: { label: string; percent: number }) {
  return (
    <div className="ov1-progress" data-part="progress-bar">
      <div className="ov1-progress-meta">
        <span>Placement questions</span>
        <span>{label}</span>
      </div>
      <div className="ov1-track" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <i style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/* ---------- start ---------- */

function Start({ childName, onChildNameChange, grade, onGradeChange, onNavigate }: PrototypeProps) {
  return (
    <Split
      tone="field"
      left={
        <div className="ov1-hero">
          <span className="ov-eyebrow">Placement test</span>
          <h1>Let&apos;s find the right place to start.</h1>
          <p>Your child answers math questions on their own. We use the answers to pick their starting level.</p>
        </div>
      }
      right={
        <form
          className="ov1-form"
          onSubmit={(e) => {
            e.preventDefault();
            onNavigate("rules");
          }}
        >
          <label className="ov-field">
            <span className="ov-label">Child&apos;s first name</span>
            <input
              className="ov-input"
              value={childName}
              onChange={(e) => onChildNameChange(e.target.value)}
              placeholder="First name"
              autoComplete="off"
            />
          </label>
          <fieldset className="ov1-grades" data-part="grade-picker">
            <legend className="ov-label">Grade this school year</legend>
            <div className="ov1-grade-grid">
              {GRADES.map((g) => (
                <button
                  key={g}
                  type="button"
                  className="ov1-grade"
                  aria-pressed={grade === g}
                  onClick={() => onGradeChange(g)}
                >
                  {g}
                </button>
              ))}
            </div>
          </fieldset>
          <p className="ov1-device">
            <i aria-hidden="true" />
            {REQUIRED_COPY.deviceNote}
          </p>
          <button type="submit" className="ov-btn ov-btn-arrow ov1-cta" disabled={!childName.trim()}>
            Start
          </button>
        </form>
      }
    />
  );
}

/* ---------- rules ---------- */

function Rules({ onNavigate }: { onNavigate: Nav }) {
  return (
    <Split
      left={
        <div className="ov1-hero">
          <span className="ov-eyebrow">Before you start</span>
          <h1>Two things to know.</h1>
        </div>
      }
      right={
        <div className="ov1-rules">
          <ol className="ov1-rules-card" data-part="rules-card">
            <li>
              <span>01</span>
              <p>{REQUIRED_COPY.rulesMain}</p>
            </li>
            <li>
              <span>02</span>
              <p>{REQUIRED_COPY.rulesScrapPaper}</p>
            </li>
          </ol>
          <button type="button" className="ov-btn ov-btn-arrow ov1-cta" onClick={() => onNavigate("facts")}>
            I understand
          </button>
        </div>
      }
    />
  );
}

/* ---------- facts ---------- */

function Facts({ onNavigate }: { onNavigate: Nav }) {
  const [timer, timerRef] = useCountdown();
  const flow = useFactsFlow(() => onNavigate("question-fraction"));
  const keyRef = usePadKeyboard(flow.press, flow.submit);
  return (
    <div ref={keyRef} className="ov1-q-wrap">
      <div className="ov1-progress" data-part="progress-bar">
        <div className="ov1-progress-meta">
          <span>Warm-up</span>
          <span ref={timerRef} className="ov1-timer" data-part="timer">
            {timer.label}
          </span>
        </div>
        <div className="ov1-track ov1-track-time" aria-hidden="true">
          <i style={{ width: `${timer.fraction * 100}%` }} />
        </div>
      </div>
      <Split
        left={
          <div className="ov1-q">
            <span className="ov-eyebrow">Quick facts</span>
            <p className="ov1-prompt">Answer as many as you can. Take your time.</p>
            <div className="ov1-expr ov1-fact" data-part="fact-prompt">
              <span>{flow.fact.prompt} =</span>
              <AnswerBox label="Answer" value={flow.value} focused onFocus={() => undefined} />
            </div>
            <div className="ov1-dots" aria-label={`Fact ${flow.index + 1} of ${flow.total}`}>
              {Array.from({ length: flow.total }, (_, i) => (
                <i key={i} className={i < flow.index ? "is-done" : i === flow.index ? "is-now" : ""} />
              ))}
            </div>
            <button type="button" className="ov-link ov1-quiet" onClick={() => onNavigate("question-fraction")}>
              Go to the questions
            </button>
          </div>
        }
        right={<DeskPad press={flow.press} submit={flow.submit} canSubmit={flow.value !== ""} />}
      />
    </div>
  );
}

/* ---------- questions ---------- */

function FractionQ({ onNavigate }: { onNavigate: Nav }) {
  const boxes = useAnswerBoxes(["num", "den"] as const);
  const submit = () => onNavigate("question-remainder");
  const keyRef = usePadKeyboard(boxes.press, submit);
  return (
    <div ref={keyRef} className="ov1-q-wrap">
      <Progress label={FQ.progressLabel} percent={FQ.progressPercent} />
      <Split
        left={
          <div className="ov1-q">
            <span className="ov-eyebrow">{FQ.eyebrow}</span>
            <p className="ov1-prompt">{FQ.prompt}</p>
            <div className="ov1-expr">
              <StaticFraction num={FQ.leftNum} den={FQ.leftDen} />
              <span className="ov1-op">{FQ.operator}</span>
              <StaticFraction num={FQ.rightNum} den={FQ.rightDen} />
              <span className="ov1-op">=</span>
              <FractionInput boxes={boxes} />
            </div>
            <FinishLater className="ov1-later" />
          </div>
        }
        right={<DeskPad press={boxes.press} submit={submit} canSubmit={boxes.filled} />}
      />
    </div>
  );
}

function RemainderQ({ onNavigate }: { onNavigate: Nav }) {
  const boxes = useAnswerBoxes(["q", "r"] as const);
  const submit = () => onNavigate("end-email");
  const keyRef = usePadKeyboard(boxes.press, submit);
  return (
    <div ref={keyRef} className="ov1-q-wrap">
      <Progress label={RQ.progressLabel} percent={RQ.progressPercent} />
      <Split
        left={
          <div className="ov1-q">
            <span className="ov-eyebrow">{RQ.eyebrow}</span>
            <p className="ov1-prompt">{RQ.prompt}</p>
            <div className="ov1-expr">
              <span>{RQ.expression}</span>
              <RemainderInput boxes={boxes} />
            </div>
            <FinishLater className="ov1-later" />
          </div>
        }
        right={<DeskPad press={boxes.press} submit={submit} canSubmit={boxes.filled} />}
      />
    </div>
  );
}

/* ---------- end + email ---------- */

function End({ childName, onNavigate }: { childName: string; onNavigate: Nav }) {
  const flow = useEndFlow();
  return (
    <Split
      tone="field"
      left={
        <div className="ov1-hero ov1-cheer">
          <span className="ov1-cheer-mark" aria-hidden="true" />
          <h1>{REQUIRED_COPY.endHeading}</h1>
          <p>Great work, {childName || "friend"}. Every answer is saved.</p>
        </div>
      }
      right={
        <div className="ov1-form ov-enter" key={flow.step} data-part="parent-email">
          {flow.step === "celebrate" && (
            <>
              <span className="ov-eyebrow">Next</span>
              <h2 className="ov1-h2">Ask a parent to finish the last two steps.</h2>
              <button type="button" className="ov-btn ov-btn-arrow ov1-cta" onClick={() => flow.setStep("email")}>
                I&apos;m the parent
              </button>
            </>
          )}
          {flow.step === "email" && (
            <form
              className="ov1-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (flow.emailValid) flow.setStep("code");
              }}
            >
              <span className="ov-eyebrow">For parents</span>
              <h2 className="ov1-h2">Where should we send {childName ? `${childName}'s` : "the"} report?</h2>
              <label className="ov-field">
                <span className="ov-label">Your email</span>
                <input
                  className="ov-input"
                  type="email"
                  value={flow.email}
                  onChange={(e) => flow.setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                />
              </label>
              <button type="submit" className="ov-btn ov1-cta" disabled={!flow.emailValid}>
                Send code
              </button>
            </form>
          )}
          {flow.step === "code" && (
            <>
              <span className="ov-eyebrow">Check your email</span>
              <h2 className="ov1-h2">Enter the 6-digit code we sent to {flow.email}.</h2>
              <CodeInput value={flow.code} onChange={flow.setCode} />
              <button type="button" className="ov-btn ov-btn-arrow ov1-cta" disabled={!flow.codeValid} onClick={() => onNavigate("region-goals")}>
                Verify and continue
              </button>
              <button type="button" className="ov-link" onClick={() => flow.setStep("email")}>
                Use a different email
              </button>
            </>
          )}
        </div>
      }
    />
  );
}

/* ---------- region + goals ---------- */

function Region({ childName }: { childName: string }) {
  const g = useGoalsFlow();
  return (
    <Split
      left={
        <div className="ov1-hero ov1-region">
          <span className="ov-eyebrow">Almost done</span>
          <h1>A few questions for you.</h1>
          <div className="ov-field" data-part="country-toggle">
            <span className="ov-label">Country</span>
            <div className="ov-toggle">
              {(["Canada", "United States"] as const).map((c) => (
                <button key={c} type="button" aria-pressed={g.country === c} onClick={() => g.setCountry(c)}>
                  {c}
                </button>
              ))}
            </div>
          </div>
          <label className="ov-field" data-part="region-select">
            <span className="ov-label">{regionLabel(g.country)}</span>
            <select className="ov-select" value={g.region} onChange={(e) => g.setRegion(e.target.value)}>
              <option value="">Choose a {regionLabel(g.country).toLowerCase()}</option>
              {g.regions.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
        </div>
      }
      right={
        <div className="ov1-goals" data-part="goal-questions">
          {GOAL_QUESTIONS.map((q, qi) => (
            <fieldset key={q.id} className="ov1-goal">
              <legend>
                <span>{String(qi + 1).padStart(2, "0")}</span>
                {q.question}
              </legend>
              {q.options.map((o) => (
                <label key={o} className="ov1-opt">
                  <input type="radio" name={`ov1-${q.id}`} checked={g.answers[q.id] === o} onChange={() => g.setAnswer(q.id, o)} />
                  <span>{o}</span>
                </label>
              ))}
            </fieldset>
          ))}
          {g.done ? (
            <DoneBanner childName={childName} />
          ) : (
            <div className="ov1-goal-cta">
              <span className="ov-mono">{g.complete ? "All set." : `${g.answeredCount + (g.region ? 1 : 0)} of 4 answered`}</span>
              <button type="button" className="ov-btn ov-btn-arrow" disabled={!g.complete} onClick={() => g.setDone(true)}>
                See placement report
              </button>
            </div>
          )}
        </div>
      }
    />
  );
}
