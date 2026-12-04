"use client";

// opus-4 "Side Rail": a three-column workspace. A left rail holds the child, the five phases, and a tall
// vertical progress meter; the centre holds one card; a right tool column holds a calculator-order keypad
// (7-8-9 on top) or the parent panel. On phone the rail folds into a top strip and the keypad into a 4x4 grid.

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
import "./v4-rail.css";

const PHASES = ["Set up", "Rules", "Warm-up", "Questions", "Finish"] as const;
const PHASE_OF: Record<PrototypeScreen, number> = {
  start: 0,
  rules: 1,
  facts: 2,
  "question-fraction": 3,
  "question-remainder": 3,
  "end-email": 4,
  "region-goals": 4,
};

const CALC: readonly { k: PadKey; area: string }[] = [
  { k: "7", area: "k7" },
  { k: "8", area: "k8" },
  { k: "9", area: "k9" },
  { k: "4", area: "k4" },
  { k: "5", area: "k5" },
  { k: "6", area: "k6" },
  { k: "1", area: "k1" },
  { k: "2", area: "k2" },
  { k: "3", area: "k3" },
  { k: "-", area: "km" },
  { k: "0", area: "k0" },
  { k: ".", area: "kd" },
  { k: "del", area: "kb" },
];

type Nav = PrototypeProps["onNavigate"];

export function SideRail(props: PrototypeProps) {
  const { screen, viewport, childName, grade, onNavigate } = props;
  const phase = PHASE_OF[screen];
  const body = (() => {
    switch (screen) {
      case "start":
        return <Start {...props} />;
      case "rules":
        return <Rules onNavigate={onNavigate} />;
      case "facts":
        return <Facts onNavigate={onNavigate} />;
      case "question-fraction":
        return <FractionQ onNavigate={onNavigate} />;
      case "question-remainder":
        return <RemainderQ onNavigate={onNavigate} />;
      case "end-email":
        return <End childName={childName} onNavigate={onNavigate} />;
      case "region-goals":
        return <Region childName={childName} grade={grade} />;
    }
  })();
  return (
    <div className={rootClass("ov4", viewport, screen)}>
      <Rail phase={phase} childName={childName} grade={grade} />
      {body}
    </div>
  );
}

/* ---------- rail ---------- */

function Rail({ phase, childName, grade }: { phase: number; childName: string; grade: number }) {
  return (
    <aside className="ov4-rail">
      <div className="ov4-rail-head">
        <Wordmark />
        <div className="ov4-kid">
          <span className="ov4-avatar" aria-hidden="true">
            {(childName.trim()[0] ?? "?").toUpperCase()}
          </span>
          <span>
            <b>{childName || "Your child"}</b>
            <small>Grade {grade}</small>
          </span>
        </div>
      </div>
      <ol className="ov4-phases" aria-label="Test phases">
        {PHASES.map((p, i) => (
          <li key={p} className={i < phase ? "is-done" : i === phase ? "is-now" : ""} aria-current={i === phase ? "step" : undefined}>
            <i aria-hidden="true" />
            <span>{p}</span>
          </li>
        ))}
      </ol>
    </aside>
  );
}

/** Rail context block rendered by each screen (meter, timer, quiet links). Sits in the grid's rail column. */
function RailContext({ children }: { children: ReactNode }) {
  return <div className="ov4-railctx">{children}</div>;
}

function Meter({ percent, label }: { percent: number; label: string }) {
  return (
    <div className="ov4-meter" data-part="progress-bar">
      <div className="ov4-meter-bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <i style={{ height: `${percent}%` }} />
        <i className="ov4-meter-h" style={{ width: `${percent}%` }} />
      </div>
      <div className="ov4-meter-text">
        <span className="ov4-meter-k">Questions</span>
        <b>{label}</b>
      </div>
    </div>
  );
}

function Calc({ press, submit, canSubmit }: { press: (k: PadKey) => void; submit: () => void; canSubmit: boolean }) {
  return (
    <div className="ov4-calc" data-part="answer-pad">
      {CALC.map(({ k, area }) => (
        <PadButton key={k} k={k} onPress={press} className={`ov4-key ov4-${area}`} />
      ))}
      <button type="button" className="ov-btn ov4-sub" disabled={!canSubmit} onClick={submit}>
        Submit
      </button>
    </div>
  );
}

/* ---------- start ---------- */

function Start({ childName, onChildNameChange, grade, onGradeChange, onNavigate }: PrototypeProps) {
  return (
    <main className="ov4-main ov4-one">
      <section className="ov4-card ov4-narrow ov-enter">
        <span className="ov-eyebrow">Placement test</span>
        <h1 className="ov4-h1">Who is taking the test?</h1>
        <label className="ov-field">
          <span className="ov-label">Child&apos;s first name</span>
          <input className="ov-input" value={childName} onChange={(e) => onChildNameChange(e.target.value)} placeholder="First name" autoComplete="off" />
        </label>
        <div className="ov4-slider" data-part="grade-picker">
          <div className="ov4-slider-top">
            <label className="ov-label" htmlFor="ov4-grade">
              Grade this school year
            </label>
            <output htmlFor="ov4-grade">Grade {grade}</output>
          </div>
          <input
            id="ov4-grade"
            type="range"
            min={GRADES[0]}
            max={GRADES[GRADES.length - 1]}
            step={1}
            value={grade}
            onChange={(e) => onGradeChange(Number(e.target.value))}
            style={{ ["--ov4-fill" as string]: `${((grade - GRADES[0]) / (GRADES.length - 1)) * 100}%` }}
          />
          <div className="ov4-ticks" aria-hidden="true">
            {GRADES.map((g) => (
              <span key={g} className={g === grade ? "is-on" : ""}>
                {g}
              </span>
            ))}
          </div>
        </div>
        <div className="ov4-row">
          <span className="ov-mono">{REQUIRED_COPY.deviceNote}</span>
          <button type="button" className="ov-btn ov-btn-arrow" disabled={!childName.trim()} onClick={() => onNavigate("rules")}>
            Start
          </button>
        </div>
      </section>
    </main>
  );
}

/* ---------- rules ---------- */

function Rules({ onNavigate }: { onNavigate: Nav }) {
  return (
    <main className="ov4-main ov4-one">
      <section className="ov4-rules ov-enter" data-part="rules-card">
        <span className="ov-eyebrow">Before you start</span>
        <div className="ov4-rule-grid">
          <article className="ov4-rule ov4-rule-a">
            <h2>On your own</h2>
            <p>{REQUIRED_COPY.rulesMain}</p>
          </article>
          <article className="ov4-rule ov4-rule-b">
            <h2>Scrap paper</h2>
            <p>{REQUIRED_COPY.rulesScrapPaper}</p>
          </article>
        </div>
        <div className="ov4-row ov4-row-end">
          <button type="button" className="ov-btn ov-btn-arrow" onClick={() => onNavigate("facts")}>
            I understand
          </button>
        </div>
      </section>
    </main>
  );
}

/* ---------- facts ---------- */

function Facts({ onNavigate }: { onNavigate: Nav }) {
  const [timer, timerRef] = useCountdown();
  const flow = useFactsFlow(() => onNavigate("question-fraction"));
  const keyRef = usePadKeyboard(flow.press, flow.submit);
  const r = 30;
  const c = 2 * Math.PI * r;
  return (
    <>
      <RailContext>
        <div ref={timerRef} className="ov4-timer" data-part="timer">
          <svg viewBox="0 0 72 72" width="72" height="72" aria-hidden="true">
            <circle cx="36" cy="36" r={r} className="ov4-timer-track" />
            <circle cx="36" cy="36" r={r} className="ov4-timer-fill" strokeDasharray={c} strokeDashoffset={c * (1 - timer.fraction)} />
          </svg>
          <div>
            <span className="ov4-meter-k">Warm-up</span>
            <b>{timer.label}</b>
          </div>
        </div>
        <button type="button" className="ov-link ov4-railfoot" onClick={() => onNavigate("question-fraction")}>
          Go to the questions
        </button>
      </RailContext>
      <main ref={keyRef} className="ov4-main ov4-three">
        <section className="ov4-center">
          <div className="ov4-card ov4-qcard">
            <span className="ov-eyebrow">Quick facts</span>
            <p className="ov4-prompt">Answer as many as you can.</p>
            <div className="ov4-expr ov4-fact" key={flow.index}>
              <span>{flow.fact.prompt} =</span>
              <AnswerBox label="Answer" value={flow.value} focused onFocus={() => undefined} />
            </div>
            <span className="ov-mono">
              Fact {flow.index + 1} of {flow.total}
            </span>
          </div>
        </section>
        <section className="ov4-tools">
          <Calc press={flow.press} submit={flow.submit} canSubmit={flow.value !== ""} />
        </section>
      </main>
    </>
  );
}

/* ---------- questions ---------- */

function QuestionLayout({
  eyebrow,
  prompt,
  label,
  percent,
  children,
  press,
  submit,
  canSubmit,
  keyRef,
}: {
  eyebrow: string;
  prompt: string;
  label: string;
  percent: number;
  children: ReactNode;
  press: (k: PadKey) => void;
  submit: () => void;
  canSubmit: boolean;
  keyRef: (node: HTMLElement | null) => void;
}) {
  return (
    <>
      <RailContext>
        <Meter percent={percent} label={label} />
        <FinishLater className="ov4-railfoot" />
      </RailContext>
      <main ref={keyRef} className="ov4-main ov4-three">
        <section className="ov4-center">
          <div className="ov4-card ov4-qcard">
            <span className="ov-eyebrow">{eyebrow}</span>
            <p className="ov4-prompt">{prompt}</p>
            <div className="ov4-expr">{children}</div>
          </div>
          <FinishLater className="ov4-later-phone" />
        </section>
        <section className="ov4-tools">
          <Calc press={press} submit={submit} canSubmit={canSubmit} />
        </section>
      </main>
    </>
  );
}

function FractionQ({ onNavigate }: { onNavigate: Nav }) {
  const boxes = useAnswerBoxes(["num", "den"] as const);
  const submit = () => onNavigate("question-remainder");
  const keyRef = usePadKeyboard(boxes.press, submit);
  return (
    <QuestionLayout eyebrow={FQ.eyebrow} prompt={FQ.prompt} label={FQ.progressLabel} percent={FQ.progressPercent} press={boxes.press} submit={submit} canSubmit={boxes.filled} keyRef={keyRef}>
      <StaticFraction num={FQ.leftNum} den={FQ.leftDen} />
      <span className="ov4-op">{FQ.operator}</span>
      <StaticFraction num={FQ.rightNum} den={FQ.rightDen} />
      <span className="ov4-op">=</span>
      <FractionInput boxes={boxes} />
    </QuestionLayout>
  );
}

function RemainderQ({ onNavigate }: { onNavigate: Nav }) {
  const boxes = useAnswerBoxes(["q", "r"] as const);
  const submit = () => onNavigate("end-email");
  const keyRef = usePadKeyboard(boxes.press, submit);
  return (
    <QuestionLayout eyebrow={RQ.eyebrow} prompt={RQ.prompt} label={RQ.progressLabel} percent={RQ.progressPercent} press={boxes.press} submit={submit} canSubmit={boxes.filled} keyRef={keyRef}>
      <span>{RQ.expression}</span>
      <RemainderInput boxes={boxes} />
    </QuestionLayout>
  );
}

/* ---------- end: celebration card + parent panel in the tool column ---------- */

function End({ childName, onNavigate }: { childName: string; onNavigate: Nav }) {
  const flow = useEndFlow();
  return (
    <main className="ov4-main ov4-three">
      <section className="ov4-center">
        <div className="ov4-card ov4-cheer ov-enter" data-part="celebration">
          <span className="ov4-check" aria-hidden="true" />
          <h1 className="ov4-h1 ov4-big">{REQUIRED_COPY.endHeading}</h1>
          <p className="ov4-prompt">Great work, {childName || "friend"}. All your answers are saved.</p>
        </div>
      </section>
      <section className="ov4-tools ov4-parent" data-part="parent-email">
        <span className="ov-eyebrow">For a parent</span>
        {flow.step === "celebrate" && (
          <div className="ov4-stack ov-enter">
            <p className="ov4-tools-h">Two short steps to get {childName ? `${childName}'s` : "the"} report.</p>
            <button type="button" className="ov-btn ov-btn-arrow ov4-wide" onClick={() => flow.setStep("email")}>
              Continue as parent
            </button>
          </div>
        )}
        {flow.step === "email" && (
          <form
            className="ov4-stack ov-enter"
            onSubmit={(e) => {
              e.preventDefault();
              if (flow.emailValid) flow.setStep("code");
            }}
          >
            <label className="ov-field">
              <span className="ov-label">Your email</span>
              <input className="ov-input" type="email" value={flow.email} onChange={(e) => flow.setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
            </label>
            <button type="submit" className="ov-btn ov4-wide" disabled={!flow.emailValid}>
              Send code
            </button>
          </form>
        )}
        {flow.step === "code" && (
          <div className="ov4-stack ov-enter">
            <p className="ov4-tools-h">Enter the 6-digit code sent to {flow.email}.</p>
            <CodeInput value={flow.code} onChange={flow.setCode} />
            <button type="button" className="ov-btn ov-btn-arrow ov4-wide" disabled={!flow.codeValid} onClick={() => onNavigate("region-goals")}>
              Verify and continue
            </button>
            <button type="button" className="ov-link" onClick={() => flow.setStep("email")}>
              Use a different email
            </button>
          </div>
        )}
      </section>
    </main>
  );
}

/* ---------- region + goals: form cards + live summary column ---------- */

function Region({ childName, grade }: { childName: string; grade: number }) {
  const g = useGoalsFlow();
  return (
    <main className="ov4-main ov4-three ov4-scroll">
      <section className="ov4-center ov4-top-align">
        <div className="ov4-card ov4-form" data-part="region-select">
          <span className="ov-eyebrow">Where you live</span>
          <div className="ov4-region">
            <div className="ov-toggle" data-part="country-toggle">
              {(["Canada", "United States"] as const).map((c) => (
                <button key={c} type="button" aria-pressed={g.country === c} onClick={() => g.setCountry(c)}>
                  {c}
                </button>
              ))}
            </div>
            <label className="ov4-grow">
              <span className="ov-sr">{regionLabel(g.country)}</span>
              <select className="ov-select" value={g.region} onChange={(e) => g.setRegion(e.target.value)}>
                <option value="">Choose a {regionLabel(g.country).toLowerCase()}</option>
                {g.regions.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
          </div>
        </div>
        {GOAL_QUESTIONS.map((q) => (
          <div key={q.id} className="ov4-card ov4-form" data-part="goal-question">
            <p className="ov4-q">{q.question}</p>
            <div className="ov4-chips" role="radiogroup" aria-label={q.question}>
              {q.options.map((o) => (
                <button key={o} type="button" role="radio" aria-checked={g.answers[q.id] === o} onClick={() => g.setAnswer(q.id, o)}>
                  {o}
                </button>
              ))}
            </div>
          </div>
        ))}
      </section>
      <section className="ov4-tools ov4-summary" data-part="report-summary">
        <span className="ov-eyebrow">Report for {childName || "your child"}</span>
        <dl>
          <div>
            <dt>Grade</dt>
            <dd>{grade}</dd>
          </div>
          <div>
            <dt>{regionLabel(g.country)}</dt>
            <dd>{g.region || "Not chosen"}</dd>
          </div>
          <div>
            <dt>Goals</dt>
            <dd>
              {g.answeredCount} of {GOAL_QUESTIONS.length}
            </dd>
          </div>
        </dl>
        {g.done ? (
          <DoneBanner childName={childName} />
        ) : (
          <button type="button" className="ov-btn ov-btn-arrow ov4-wide" disabled={!g.complete} onClick={() => g.setDone(true)}>
            See placement report
          </button>
        )}
      </section>
    </main>
  );
}
