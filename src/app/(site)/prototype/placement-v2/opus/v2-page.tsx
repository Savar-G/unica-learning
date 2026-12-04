"use client";

// opus-2 "Workbook Page": every screen is one paper sheet on a warm desk, like the mailed workbook.
// Progress is the orange pencil thread running down the sheet margin; the answer pad is a ruler strip
// docked along the bottom edge of the sheet (13 keys in one row; two rows on phone).

import type { ReactNode } from "react";
import {
  GOAL_QUESTIONS,
  GRADES,
  REQUIRED_COPY,
  SAMPLE_FACTS,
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
import "./v2-page.css";

const RULER: readonly PadKey[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", ".", "-", "del"];

type Nav = PrototypeProps["onNavigate"];

export function WorkbookPage(props: PrototypeProps) {
  const { screen, viewport, childName } = props;
  return (
    <div className={rootClass("ov2", viewport, screen)}>
      <header className="ov2-top">
        <Wordmark />
        <span className="ov2-top-note">Placement test{childName ? ` · ${childName}` : ""}</span>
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

/** One sheet of paper with a ruled background and an orange margin rule. `thread` draws progress down the margin. */
function Sheet({
  children,
  thread,
  corner,
  className = "",
}: {
  children: ReactNode;
  thread?: { percent: number; label: string };
  corner?: ReactNode;
  className?: string;
}) {
  return (
    <main className="ov2-desk">
      <article className={`ov2-sheet ${className}`.trim()}>
        {thread ? (
          <div
            className="ov2-thread"
            data-part="progress-bar"
            role="progressbar"
            aria-valuenow={thread.percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={thread.label}
          >
            <i style={{ height: `${thread.percent}%` }} />
            <b style={{ top: `${thread.percent}%` }} />
          </div>
        ) : (
          <div className="ov2-margin" aria-hidden="true" />
        )}
        {corner && <div className="ov2-corner">{corner}</div>}
        <div className="ov2-body">{children}</div>
      </article>
    </main>
  );
}

function Ruler({ press }: { press: (k: PadKey) => void }) {
  return (
    <div className="ov2-ruler" data-part="answer-pad">
      {RULER.map((k) => (
        <PadButton key={k} k={k} onPress={press} className="ov2-key" />
      ))}
    </div>
  );
}

/* ---------- start ---------- */

function Start({ childName, onChildNameChange, grade, onGradeChange, onNavigate }: PrototypeProps) {
  return (
    <Sheet className="ov2-cover">
      <span className="ov-eyebrow">Placement test</span>
      <h1 className="ov2-h1">Let&apos;s find your starting page.</h1>
      <label className="ov2-line" data-part="name-input">
        <span>Name</span>
        <input value={childName} onChange={(e) => onChildNameChange(e.target.value)} placeholder="First name" autoComplete="off" />
      </label>
      <fieldset className="ov2-bubbles" data-part="grade-picker">
        <legend>Circle your grade</legend>
        <div>
          {GRADES.map((g) => (
            <button key={g} type="button" aria-pressed={grade === g} onClick={() => onGradeChange(g)}>
              {g}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="ov2-foot">
        <p className="ov-mono">{REQUIRED_COPY.deviceNote}</p>
        <button type="button" className="ov-btn ov-btn-arrow" disabled={!childName.trim()} onClick={() => onNavigate("rules")}>
          Start
        </button>
      </div>
    </Sheet>
  );
}

/* ---------- rules ---------- */

function Rules({ onNavigate }: { onNavigate: Nav }) {
  const [before, after] = REQUIRED_COPY.rulesMain.split("with no help and no outside tools (AI or a calculator)");
  return (
    <Sheet>
      <span className="ov-eyebrow">Before you begin</span>
      <h1 className="ov2-h1">Read this first.</h1>
      <ol className="ov2-rules" data-part="rules-card">
        <li>
          {before}
          <mark className="ov2-hl">with no help and no outside tools (AI or a calculator)</mark>
          {after}
        </li>
        <li>{REQUIRED_COPY.rulesScrapPaper}</li>
      </ol>
      <div className="ov2-foot">
        <span />
        <button type="button" className="ov-btn ov-btn-arrow" onClick={() => onNavigate("facts")}>
          I understand
        </button>
      </div>
    </Sheet>
  );
}

/* ---------- facts: a worksheet column ---------- */

function Facts({ onNavigate }: { onNavigate: Nav }) {
  const [timer, timerRef] = useCountdown();
  const flow = useFactsFlow(() => onNavigate("question-fraction"));
  const keyRef = usePadKeyboard(flow.press, flow.submit);
  return (
    <div ref={keyRef} className="ov2-wrap">
      <Sheet
        thread={{ percent: Math.round((flow.index / flow.total) * 100), label: `Warm-up fact ${flow.index + 1} of ${flow.total}` }}
        corner={
          <span ref={timerRef} className="ov2-timer" data-part="timer">
            <i style={{ width: `${timer.fraction * 100}%` }} aria-hidden="true" />
            {timer.label}
          </span>
        }
      >
        <div className="ov2-qhead">
          <span className="ov-eyebrow">Warm-up</span>
          <span className="ov-mono">Answer as many as you can.</span>
        </div>
        <ol className="ov2-facts" data-part="fact-list">
          {SAMPLE_FACTS.map((f, i) => (
            <li key={f.prompt} className={i < flow.index ? "is-done" : i === flow.index ? "is-now" : ""}>
              <span className="ov2-fact-n">{i + 1}</span>
              <span className="ov2-fact-p">{f.prompt} =</span>
              {i === flow.index ? (
                <AnswerBox label="Answer" value={flow.value} focused onFocus={() => undefined} />
              ) : (
                <span className="ov2-fact-a">{flow.answers[i] ?? ""}</span>
              )}
            </li>
          ))}
        </ol>
        <Ruler press={flow.press} />
        <div className="ov2-foot">
          <button type="button" className="ov-link" onClick={() => onNavigate("question-fraction")}>
            Go to the questions
          </button>
          <button type="button" className="ov-btn" disabled={!flow.value} onClick={flow.submit}>
            Submit
          </button>
        </div>
      </Sheet>
    </div>
  );
}

/* ---------- questions ---------- */

function QuestionSheet({
  eyebrow,
  prompt,
  label,
  percent,
  expr,
  press,
  submit,
  canSubmit,
}: {
  eyebrow: string;
  prompt: string;
  label: string;
  percent: number;
  expr: ReactNode;
  press: (k: PadKey) => void;
  submit: () => void;
  canSubmit: boolean;
}) {
  return (
    <Sheet thread={{ percent, label }} corner={<span className="ov2-left">{label}</span>}>
      <div className="ov2-qhead">
        <span className="ov-eyebrow">{eyebrow}</span>
      </div>
      <p className="ov2-prompt">{prompt}</p>
      <div className="ov2-expr">{expr}</div>
      <Ruler press={press} />
      <div className="ov2-foot">
        <FinishLater />
        <button type="button" className="ov-btn ov-btn-arrow" disabled={!canSubmit} onClick={submit}>
          Submit
        </button>
      </div>
    </Sheet>
  );
}

function FractionQ({ onNavigate }: { onNavigate: Nav }) {
  const boxes = useAnswerBoxes(["num", "den"] as const);
  const submit = () => onNavigate("question-remainder");
  const keyRef = usePadKeyboard(boxes.press, submit);
  return (
    <div ref={keyRef} className="ov2-wrap">
      <QuestionSheet
        eyebrow={FQ.eyebrow}
        prompt={FQ.prompt}
        label={FQ.progressLabel}
        percent={FQ.progressPercent}
        press={boxes.press}
        submit={submit}
        canSubmit={boxes.filled}
        expr={
          <>
            <StaticFraction num={FQ.leftNum} den={FQ.leftDen} />
            <span>{FQ.operator}</span>
            <StaticFraction num={FQ.rightNum} den={FQ.rightDen} />
            <span>=</span>
            <FractionInput boxes={boxes} />
          </>
        }
      />
    </div>
  );
}

function RemainderQ({ onNavigate }: { onNavigate: Nav }) {
  const boxes = useAnswerBoxes(["q", "r"] as const);
  const submit = () => onNavigate("end-email");
  const keyRef = usePadKeyboard(boxes.press, submit);
  return (
    <div ref={keyRef} className="ov2-wrap">
      <QuestionSheet
        eyebrow={RQ.eyebrow}
        prompt={RQ.prompt}
        label={RQ.progressLabel}
        percent={RQ.progressPercent}
        press={boxes.press}
        submit={submit}
        canSubmit={boxes.filled}
        expr={
          <>
            <span>{RQ.expression}</span>
            <RemainderInput boxes={boxes} />
          </>
        }
      />
    </div>
  );
}

/* ---------- end: celebration above, a tear-off parent slip below ---------- */

function End({ childName, onNavigate }: { childName: string; onNavigate: Nav }) {
  const flow = useEndFlow();
  const slipOpen = flow.step !== "celebrate";
  return (
    <Sheet thread={{ percent: 100, label: "All questions answered" }}>
      <div className="ov2-cheer">
        <span className="ov2-stamp" aria-hidden="true">Done</span>
        <h1 className="ov2-h1 ov2-big">{REQUIRED_COPY.endHeading}</h1>
        <p className="ov2-prompt">Great work, {childName || "friend"}. That&apos;s the last page.</p>
        {!slipOpen && (
          <button type="button" className="ov-btn ov-btn-arrow" onClick={() => flow.setStep("email")}>
            Hand this to a parent
          </button>
        )}
      </div>
      {slipOpen && (
        <section className="ov2-slip ov-enter" data-part="parent-email">
          <span className="ov2-slip-label">For a parent</span>
          {flow.step === "email" ? (
            <form
              className="ov2-slip-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (flow.emailValid) flow.setStep("code");
              }}
            >
              <label className="ov-field">
                <span className="ov-label">Email for {childName ? `${childName}'s` : "the"} report</span>
                <input className="ov-input" type="email" value={flow.email} onChange={(e) => flow.setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
              </label>
              <button type="submit" className="ov-btn" disabled={!flow.emailValid}>
                Send code
              </button>
            </form>
          ) : (
            <div className="ov2-slip-row">
              <div className="ov-field">
                <span className="ov-label">6-digit code sent to {flow.email}</span>
                <CodeInput value={flow.code} onChange={flow.setCode} />
              </div>
              <button type="button" className="ov-btn ov-btn-arrow" disabled={!flow.codeValid} onClick={() => onNavigate("region-goals")}>
                Verify
              </button>
            </div>
          )}
        </section>
      )}
    </Sheet>
  );
}

/* ---------- region + goals: a numbered paper form ---------- */

function Region({ childName }: { childName: string }) {
  const g = useGoalsFlow();
  return (
    <Sheet className="ov2-form-sheet">
      <span className="ov-eyebrow">For parents</span>
      <h1 className="ov2-h1">Four quick questions.</h1>
      <ol className="ov2-form">
        <li data-part="region-select">
          <p className="ov2-q">Where do you live?</p>
          <div className="ov2-region">
            <div className="ov-toggle" data-part="country-toggle">
              {(["Canada", "United States"] as const).map((c) => (
                <button key={c} type="button" aria-pressed={g.country === c} onClick={() => g.setCountry(c)}>
                  {c}
                </button>
              ))}
            </div>
            <label className="ov2-region-sel">
              <span className="ov-sr">{regionLabel(g.country)}</span>
              <select className="ov-select" value={g.region} onChange={(e) => g.setRegion(e.target.value)}>
                <option value="">{regionLabel(g.country)}</option>
                {g.regions.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
          </div>
        </li>
        {GOAL_QUESTIONS.map((q) => (
          <li key={q.id} data-part="goal-question">
            <p className="ov2-q">{q.question}</p>
            <div className="ov2-opts" role="radiogroup" aria-label={q.question}>
              {q.options.map((o) => (
                <button key={o} type="button" role="radio" aria-checked={g.answers[q.id] === o} onClick={() => g.setAnswer(q.id, o)}>
                  <i aria-hidden="true" />
                  {o}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ol>
      {g.done ? (
        <DoneBanner childName={childName} />
      ) : (
        <div className="ov2-foot">
          <span className="ov-mono">{g.complete ? "Ready." : "Answer all four to see the report."}</span>
          <button type="button" className="ov-btn ov-btn-arrow" disabled={!g.complete} onClick={() => g.setDone(true)}>
            See placement report
          </button>
        </div>
      )}
    </Sheet>
  );
}
