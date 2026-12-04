"use client";

import {
  GOAL_QUESTIONS,
  GRADES,
  REQUIRED_COPY,
  SAMPLE_FRACTION_QUESTION,
  SAMPLE_REMAINDER_QUESTION,
  type PrototypeProps,
  type PrototypeScreen,
} from "../types";
import {
  BackspaceIcon,
  FinishLaterAction,
  StackedFraction,
  VerificationCodeInput,
  Wordmark,
} from "./primitives";
import { usePlacementFlow, type PadKey } from "./shared";

const CALC_ORDER_DIGITS: readonly PadKey[] = [
  "7",
  "8",
  "9",
  "4",
  "5",
  "6",
  "1",
  "2",
  "3",
];

function getPhaseIndex(screen: PrototypeScreen): number {
  if (screen === "start" || screen === "rules") return 0;
  if (screen === "facts") return 1;
  if (screen === "question-fraction" || screen === "question-remainder") return 2;
  return 3;
}

const PHASES = [
  { id: "prep", label: "Get ready" },
  { id: "facts", label: "Math warm-up" },
  { id: "placement", label: "Placement" },
  { id: "report", label: "Parent report" },
] as const;

export function PencilRailVariant({
  screen,
  onNavigate,
  viewport,
  childName,
  onChildNameChange,
  grade,
  onGradeChange,
}: PrototypeProps) {
  const flow = usePlacementFlow(screen, onNavigate);
  const rootClass = `nv-root nv3-root ${viewport === "phone" ? "nv-phone" : ""}`.trim();
  const displayName = childName.trim() || "your child";
  const phaseIdx = getPhaseIndex(screen);

  const isQuestion = screen === "question-fraction" || screen === "question-remainder";
  const isFraction = screen === "question-fraction";
  const progressLabel = isFraction
    ? SAMPLE_FRACTION_QUESTION.progressLabel
    : SAMPLE_REMAINDER_QUESTION.progressLabel;
  const progressPercent = isFraction
    ? SAMPLE_FRACTION_QUESTION.progressPercent
    : SAMPLE_REMAINDER_QUESTION.progressPercent;

  return (
    <div className={rootClass}>
      <div className="nv3-app">
        <aside className="nv3-rail" aria-label="Test progress">
          <div className="nv3-rail-top">
            <Wordmark />
            <span className="nv3-rail-student">
              {childName.trim() ? `${childName.trim()} · Gr ${grade}` : `Grade ${grade}`}
            </span>
          </div>

          <ol className="nv3-phase-list">
            {PHASES.map((phase, idx) => {
              const state =
                idx < phaseIdx ? "done" : idx === phaseIdx ? "active" : "upcoming";
              return (
                <li key={phase.id} className={`nv3-phase-item is-${state}`}>
                  <span className="nv3-phase-marker" aria-hidden="true">
                    {state === "done" ? "✓" : idx + 1}
                  </span>
                  <div className="nv3-phase-copy">
                    <span className="nv3-phase-name">{phase.label}</span>
                    {phase.id === "facts" && screen === "facts" && (
                      <div className="nv3-rail-meter" data-part="facts-timer">
                        <span className="nv3-rail-clock">{flow.clockLabel}</span>
                        <span className="nv3-rail-sub">
                          {flow.solvedFacts.length} answered
                        </span>
                      </div>
                    )}
                    {phase.id === "placement" && isQuestion && (
                      <div className="nv3-rail-meter" data-part="progress-bar">
                        <div
                          className="nv3-rail-track"
                          role="progressbar"
                          aria-valuenow={progressPercent}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          <div
                            className="nv3-rail-fill"
                            style={{ width: `${progressPercent}%` }}
                          />
                        </div>
                        <span className="nv3-rail-sub">{progressLabel}</span>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>

          <div className="nv3-rail-bottom">
            {isQuestion ? (
              <FinishLaterAction
                sent={flow.finishLaterSent}
                onTrigger={flow.triggerFinishLater}
                className="nv3-rail-finish"
              />
            ) : screen === "facts" ? (
              <button
                type="button"
                className="nv3-rail-skip"
                onClick={() => onNavigate("question-fraction")}
              >
                Continue to questions →
              </button>
            ) : (
              <span className="nv3-rail-note" data-part="device-note">
                {REQUIRED_COPY.deviceNote}
              </span>
            )}
          </div>
        </aside>

        {/* Compact top strip shown only in phone mode */}
        <div className="nv3-phone-bar">
          <div className="nv3-phone-bar-row">
            <Wordmark className="nv3-phone-logo" />
            {screen === "facts" ? (
              <span className="nv3-phone-pill" data-part="facts-timer">
                Warm-up · {flow.clockLabel}
              </span>
            ) : isQuestion ? (
              <span className="nv3-phone-pill" data-part="progress-bar">
                {progressLabel}
              </span>
            ) : (
              <span className="nv3-phone-pill">Grade {grade}</span>
            )}
          </div>
          {isQuestion && (
            <div className="nv3-phone-track" aria-hidden="true">
              <div className="nv3-phone-fill" style={{ width: `${progressPercent}%` }} />
            </div>
          )}
        </div>

        <main className="nv3-main">
          {screen === "start" && (
            <div className="nv3-content-card">
              <div className="nv-eyebrow">PLACEMENT ASSESSMENT</div>
              <h1 className="nv3-title">Set up {displayName}&apos;s placement check</h1>
              <p className="nv3-lead">
                Pick the current school grade and enter a first name. No account is needed to begin.
              </p>

              <div className="nv3-start-fields">
                <div className="nv3-field" data-part="child-name-input">
                  <label className="nv3-label" htmlFor="nv3-name">
                    Child&apos;s first name
                  </label>
                  <input
                    id="nv3-name"
                    type="text"
                    className="nv3-input"
                    value={childName}
                    onChange={(e) => onChildNameChange(e.target.value)}
                    placeholder="First name"
                    autoComplete="given-name"
                  />
                </div>

                <div className="nv3-field" data-part="grade-picker">
                  <span className="nv3-label">Current school grade (3–12)</span>
                  <div className="nv3-grade-grid" role="radiogroup" aria-label="Grade">
                    {GRADES.map((g) => {
                      const active = grade === g;
                      return (
                        <button
                          key={g}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={`nv3-grade-btn ${active ? "is-active" : ""}`}
                          onClick={() => onGradeChange(g)}
                        >
                          Grade {g}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="nv3-footer-row">
                <button
                  type="button"
                  className="nv-btn-primary nv3-primary-btn"
                  onClick={() => onNavigate("rules")}
                >
                  Next: Quick rules →
                </button>
                <span className="nv3-device-text" data-part="device-note">
                  {REQUIRED_COPY.deviceNote}
                </span>
              </div>
            </div>
          )}

          {screen === "rules" && (
            <div className="nv3-content-card">
              <div className="nv-eyebrow">BEFORE YOU START</div>
              <h1 className="nv3-title">How to get an accurate placement</h1>

              <div className="nv3-rules-grid">
                <article className="nv3-rule-primary" data-part="rules-card">
                  <span className="nv3-rule-tag">RULE 01</span>
                  <p className="nv3-rule-copy">{REQUIRED_COPY.rulesMain}</p>
                </article>

                <aside className="nv3-rule-scrap" data-part="scrap-paper-note">
                  <span className="nv3-rule-tag">WORK SPACE</span>
                  <p className="nv3-scrap-copy">{REQUIRED_COPY.rulesScrapPaper}</p>
                  <div className="nv3-mini-paper" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                </aside>
              </div>

              <div className="nv3-footer-row">
                <button
                  type="button"
                  className="nv-btn-primary nv3-primary-btn"
                  onClick={() => onNavigate("facts")}
                >
                  Start 2-minute warm-up →
                </button>
              </div>
            </div>
          )}

          {screen === "facts" && (
            <div className="nv3-workspace">
              <section className="nv3-slate" data-part="facts-display">
                <div className="nv3-slate-head">
                  <div className="nv-eyebrow">MATH FACTS WARM-UP</div>
                  <span className="nv3-slate-badge">{flow.clockLabel}</span>
                </div>

                <div className="nv3-slate-body">
                  <p className="nv3-slate-prompt">Type the answer and press Submit.</p>
                  <div className="nv3-equation-line">
                    <span className="nv3-eq-text">{flow.currentFact.prompt} =</span>
                    <div
                      className="nv3-box nv3-box-fact is-focused"
                      aria-live="polite"
                      aria-label="Current answer"
                    >
                      {flow.factAnswer || <span className="nv3-box-ph">?</span>}
                    </div>
                  </div>
                  {flow.factHint && (
                    <p className="nv3-hint">Tap a number on the pad to submit.</p>
                  )}
                </div>

                <div className="nv3-slate-foot">
                  <span className="nv3-foot-count">
                    {flow.solvedFacts.length} facts completed
                  </span>
                  <button
                    type="button"
                    className="nv3-inline-skip"
                    onClick={() => onNavigate("question-fraction")}
                  >
                    Proceed to placement questions →
                  </button>
                </div>
              </section>

              <section className="nv3-calc-col" data-part="answer-pad">
                <div className="nv3-calc-grid">
                  {CALC_ORDER_DIGITS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      className="nv3-key"
                      onClick={() => flow.handleFactKey(d)}
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="nv3-key nv3-key-zero"
                    onClick={() => flow.handleFactKey("0")}
                  >
                    0
                  </button>
                  <button
                    type="button"
                    className="nv3-key nv3-key-util"
                    onClick={() => flow.handleFactKey("backspace")}
                    aria-label="Backspace"
                  >
                    <BackspaceIcon />
                  </button>
                </div>
                <button
                  type="button"
                  className="nv-btn-primary nv3-calc-submit"
                  onClick={flow.submitFact}
                >
                  Submit →
                </button>
              </section>
            </div>
          )}

          {isQuestion && (
            <div className="nv3-workspace">
              <section className="nv3-slate">
                <div className="nv3-slate-head">
                  <div className="nv-eyebrow">
                    {isFraction
                      ? SAMPLE_FRACTION_QUESTION.eyebrow
                      : SAMPLE_REMAINDER_QUESTION.eyebrow}
                  </div>
                </div>

                <div className="nv3-slate-body">
                  <h1 className="nv3-slate-prompt">
                    {isFraction
                      ? SAMPLE_FRACTION_QUESTION.prompt
                      : SAMPLE_REMAINDER_QUESTION.prompt}
                  </h1>

                  {isFraction ? (
                    <>
                      <div className="nv3-equation-line">
                        <StackedFraction
                          num={SAMPLE_FRACTION_QUESTION.leftNum}
                          den={SAMPLE_FRACTION_QUESTION.leftDen}
                          className="nv3-frac-ref"
                        />
                        <span className="nv3-op">{SAMPLE_FRACTION_QUESTION.operator}</span>
                        <StackedFraction
                          num={SAMPLE_FRACTION_QUESTION.rightNum}
                          den={SAMPLE_FRACTION_QUESTION.rightDen}
                          className="nv3-frac-ref"
                        />
                        <span className="nv3-op">=</span>

                        <div
                          className="nv3-frac-stack"
                          data-part="fraction-input"
                          role="group"
                          aria-label="Fraction answer"
                        >
                          <button
                            type="button"
                            className={`nv3-box nv3-box-frac ${
                              flow.fracFocus === "num" ? "is-focused" : ""
                            }`}
                            aria-label="Numerator"
                            aria-pressed={flow.fracFocus === "num"}
                            onClick={() => flow.setFracFocus("num")}
                          >
                            {flow.fracNum || <span className="nv3-box-ph">top</span>}
                          </button>
                          <span className="nv3-frac-line" aria-hidden="true" />
                          <button
                            type="button"
                            className={`nv3-box nv3-box-frac ${
                              flow.fracFocus === "den" ? "is-focused" : ""
                            }`}
                            aria-label="Denominator"
                            aria-pressed={flow.fracFocus === "den"}
                            onClick={() => flow.setFracFocus("den")}
                          >
                            {flow.fracDen || <span className="nv3-box-ph">bottom</span>}
                          </button>
                        </div>
                      </div>

                      <div className="nv3-slot-tabs" role="tablist" aria-label="Choose fraction box">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={flow.fracFocus === "num"}
                          className={`nv3-slot-tab ${flow.fracFocus === "num" ? "is-active" : ""}`}
                          onClick={() => flow.setFracFocus("num")}
                        >
                          Top number (numerator)
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={flow.fracFocus === "den"}
                          className={`nv3-slot-tab ${flow.fracFocus === "den" ? "is-active" : ""}`}
                          onClick={() => flow.setFracFocus("den")}
                        >
                          Bottom number (denominator)
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="nv3-equation-line nv3-eq-wrap">
                        <span className="nv3-eq-text">
                          {SAMPLE_REMAINDER_QUESTION.expression}
                        </span>
                        <div
                          className="nv3-rem-group"
                          data-part="remainder-input"
                          role="group"
                          aria-label="Quotient and remainder"
                        >
                          <button
                            type="button"
                            className={`nv3-box nv3-box-rem ${
                              flow.remFocus === "quotient" ? "is-focused" : ""
                            }`}
                            aria-label="Quotient"
                            aria-pressed={flow.remFocus === "quotient"}
                            onClick={() => flow.setRemFocus("quotient")}
                          >
                            {flow.quotient || <span className="nv3-box-ph">Q</span>}
                          </button>
                          <span className="nv3-rem-letter" aria-hidden="true">
                            R
                          </span>
                          <button
                            type="button"
                            className={`nv3-box nv3-box-rem ${
                              flow.remFocus === "remainder" ? "is-focused" : ""
                            }`}
                            aria-label="Remainder"
                            aria-pressed={flow.remFocus === "remainder"}
                            onClick={() => flow.setRemFocus("remainder")}
                          >
                            {flow.remainder || <span className="nv3-box-ph">R</span>}
                          </button>
                        </div>
                      </div>

                      <div className="nv3-slot-tabs" role="tablist" aria-label="Choose answer box">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={flow.remFocus === "quotient"}
                          className={`nv3-slot-tab ${
                            flow.remFocus === "quotient" ? "is-active" : ""
                          }`}
                          onClick={() => flow.setRemFocus("quotient")}
                        >
                          Quotient
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={flow.remFocus === "remainder"}
                          className={`nv3-slot-tab ${
                            flow.remFocus === "remainder" ? "is-active" : ""
                          }`}
                          onClick={() => flow.setRemFocus("remainder")}
                        >
                          Remainder
                        </button>
                      </div>
                    </>
                  )}
                </div>

                <div className="nv3-slate-phone-finish">
                  <FinishLaterAction
                    sent={flow.finishLaterSent}
                    onTrigger={flow.triggerFinishLater}
                  />
                </div>
              </section>

              <section className="nv3-calc-col" data-part="answer-pad">
                <div className="nv3-calc-grid">
                  {CALC_ORDER_DIGITS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      className="nv3-key"
                      onClick={() =>
                        isFraction ? flow.handleFractionKey(d) : flow.handleRemainderKey(d)
                      }
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="nv3-key nv3-key-util"
                    onClick={() =>
                      isFraction ? flow.handleFractionKey("-") : flow.handleRemainderKey("-")
                    }
                    aria-label="Negative sign"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="nv3-key"
                    onClick={() =>
                      isFraction ? flow.handleFractionKey("0") : flow.handleRemainderKey("0")
                    }
                  >
                    0
                  </button>
                  <button
                    type="button"
                    className="nv3-key nv3-key-util"
                    onClick={() =>
                      isFraction ? flow.handleFractionKey(".") : flow.handleRemainderKey(".")
                    }
                    aria-label="Decimal point"
                  >
                    .
                  </button>
                </div>

                <div className="nv3-calc-bottom">
                  <button
                    type="button"
                    className="nv3-key nv3-key-del"
                    onClick={() =>
                      isFraction
                        ? flow.handleFractionKey("backspace")
                        : flow.handleRemainderKey("backspace")
                    }
                    aria-label="Backspace"
                  >
                    <BackspaceIcon />
                    <span>Erase</span>
                  </button>
                  <button
                    type="button"
                    className="nv-btn-primary nv3-calc-submit"
                    onClick={() =>
                      onNavigate(isFraction ? "question-remainder" : "end-email")
                    }
                  >
                    Submit →
                  </button>
                </div>
              </section>
            </div>
          )}

          {screen === "end-email" && (
            <div className="nv3-end-stack">
              <section className="nv3-celebrate-band" data-part="end-celebration">
                <span className="nv3-done-chip">Complete · Grade {grade}</span>
                <h1 className="nv3-celebrate-h1">{REQUIRED_COPY.endHeading}</h1>
                <p className="nv3-celebrate-sub">
                  Well done, <strong>{displayName}</strong>. Ask a parent to enter their email
                  below to unlock the placement report.
                </p>
              </section>

              <section className="nv3-content-card" data-part="parent-email-verify">
                <div className="nv-eyebrow">PARENT VERIFICATION</div>
                {flow.emailStep === "email" ? (
                  <div className="nv3-verify-form">
                    <h2 className="nv3-sub-title">Send {displayName}&apos;s report to your email</h2>
                    <div className="nv3-field">
                      <label className="nv3-label" htmlFor="nv3-email">
                        Parent email
                      </label>
                      <input
                        id="nv3-email"
                        type="email"
                        className="nv3-input"
                        value={flow.parentEmail}
                        onChange={(e) => flow.setParentEmail(e.target.value)}
                        placeholder="parent@example.com"
                        autoComplete="email"
                      />
                    </div>
                    <button
                      type="button"
                      className="nv-btn-primary nv3-primary-btn"
                      onClick={flow.sendEmailCode}
                    >
                      Send 6-digit code →
                    </button>
                  </div>
                ) : (
                  <div className="nv3-verify-form">
                    <h2 className="nv3-sub-title">Enter your 6-digit code</h2>
                    <p className="nv3-lead-sm">
                      Sent to <strong>{flow.displayEmail}</strong>.{" "}
                      <button
                        type="button"
                        className="nv3-link-btn"
                        onClick={() => flow.setEmailStep("email")}
                      >
                        Use a different email
                      </button>
                    </p>
                    <VerificationCodeInput
                      id="nv3-code"
                      value={flow.verifyCode}
                      onChange={flow.setVerifyCode}
                    />
                    <button
                      type="button"
                      className="nv-btn-primary nv3-primary-btn"
                      onClick={() => onNavigate("region-goals")}
                    >
                      Verify and continue →
                    </button>
                  </div>
                )}
              </section>
            </div>
          )}

          {screen === "region-goals" && (
            <div className="nv3-goals-wrap">
              <div className="nv3-content-card nv3-region-card" data-part="region-picker">
                <div className="nv-eyebrow">CURRICULUM REGION</div>
                <h1 className="nv3-title-sm">Where does {displayName} go to school?</h1>
                <div className="nv3-region-row">
                  <div className="nv3-seg" role="radiogroup" aria-label="Country">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={flow.country === "CA"}
                      className={`nv3-seg-btn ${flow.country === "CA" ? "is-active" : ""}`}
                      onClick={() => flow.handleCountryChange("CA")}
                    >
                      Canada
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={flow.country === "US"}
                      className={`nv3-seg-btn ${flow.country === "US" ? "is-active" : ""}`}
                      onClick={() => flow.handleCountryChange("US")}
                    >
                      United States
                    </button>
                  </div>
                  <select
                    aria-label={flow.country === "CA" ? "Province" : "State"}
                    className="nv3-select"
                    value={flow.region}
                    onChange={(e) => flow.setRegion(e.target.value)}
                  >
                    {flow.regions.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="nv3-goals-cards" data-part="goal-questions">
                {GOAL_QUESTIONS.map((q, idx) => (
                  <div key={q.id} className="nv3-goal-card">
                    <span className="nv3-goal-step">QUESTION 0{idx + 1}</span>
                    <h2 className="nv3-goal-q">{q.question}</h2>
                    <div className="nv3-goal-opts">
                      {q.options.map((opt) => {
                        const selected = flow.goals[q.id] === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            aria-pressed={selected}
                            className={`nv3-goal-btn ${selected ? "is-selected" : ""}`}
                            onClick={() => flow.selectGoal(q.id, opt)}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {flow.reportReady ? (
                <div className="nv3-ready-banner" data-part="report-ready-banner" role="status">
                  <span className="nv3-ready-icon" aria-hidden="true">
                    ✓
                  </span>
                  <div>
                    <strong>Placement report ready</strong>
                    <p>
                      Ready for {displayName} · Grade {grade} · {flow.region}
                    </p>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="nv-btn-primary nv3-primary-btn"
                  onClick={() => flow.setReportReady(true)}
                >
                  Finish and view report →
                </button>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
