"use client";

import {
  GOAL_QUESTIONS,
  GRADES,
  REQUIRED_COPY,
  SAMPLE_FRACTION_QUESTION,
  SAMPLE_REMAINDER_QUESTION,
  type PrototypeProps,
} from "../types";
import {
  BackspaceIcon,
  FinishLaterAction,
  StackedFraction,
  VerificationCodeInput,
  Wordmark,
} from "./primitives";
import { usePlacementFlow, type PadKey } from "./shared";

const HORIZONTAL_DIGITS: readonly PadKey[] = [
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "0",
];

export function QuietStageVariant({
  screen,
  onNavigate,
  viewport,
  childName,
  onChildNameChange,
  grade,
  onGradeChange,
}: PrototypeProps) {
  const flow = usePlacementFlow(screen, onNavigate);
  const rootClass = `nv-root nv2-root ${viewport === "phone" ? "nv-phone" : ""}`.trim();
  const displayName = childName.trim() || "your child";

  if (screen === "start") {
    return (
      <div className={rootClass}>
        <div className="nv2-thread-page">
          <header className="nv2-header">
            <Wordmark />
            <span className="nv2-header-note" data-part="device-note">
              {REQUIRED_COPY.deviceNote}
            </span>
          </header>

          <main className="nv2-center-column">
            <div className="nv2-pencil-rail" aria-hidden="true">
              <span className="nv2-pencil-knot" />
              <span className="nv2-pencil-line" />
            </div>

            <div className="nv2-column-body">
              <div className="nv-eyebrow">PLACEMENT TEST</div>
              <h1 className="nv2-hero-title">
                A quiet place to find the right starting point.
              </h1>

              <div className="nv2-form-block">
                <div className="nv2-line-field" data-part="child-name-input">
                  <label className="nv2-mono-label" htmlFor="nv2-name">
                    CHILD&apos;S FIRST NAME
                  </label>
                  <input
                    id="nv2-name"
                    type="text"
                    className="nv2-underline-input"
                    value={childName}
                    onChange={(e) => onChildNameChange(e.target.value)}
                    placeholder="Type first name"
                    autoComplete="given-name"
                  />
                </div>

                <div className="nv2-line-field" data-part="grade-picker">
                  <span className="nv2-mono-label">SCHOOL GRADE (3–12)</span>
                  <div className="nv2-grade-rail" role="radiogroup" aria-label="Grade">
                    {GRADES.map((g) => {
                      const active = grade === g;
                      return (
                        <button
                          key={g}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={`nv2-grade-pill ${active ? "is-active" : ""}`}
                          onClick={() => onGradeChange(g)}
                        >
                          {g}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="nv2-cta-stack">
                <button
                  type="button"
                  className="nv-btn-primary nv2-cta"
                  onClick={() => onNavigate("rules")}
                >
                  Begin placement check →
                </button>
                <span className="nv2-device-inline">{REQUIRED_COPY.deviceNote}</span>
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (screen === "rules") {
    return (
      <div className={rootClass}>
        <div className="nv2-thread-page">
          <header className="nv2-header">
            <Wordmark />
            <span className="nv2-header-note">
              {childName.trim() ? `${childName.trim()} · Grade ${grade}` : `Grade ${grade}`}
            </span>
          </header>

          <main className="nv2-center-column">
            <div className="nv2-pencil-rail" aria-hidden="true">
              <span className="nv2-pencil-knot" />
              <span className="nv2-pencil-line" />
            </div>

            <div className="nv2-column-body" data-part="rules-card">
              <div className="nv-eyebrow">JUST TWO THINGS TO KNOW</div>
              <h1 className="nv2-rules-statement">{REQUIRED_COPY.rulesMain}</h1>

              <div className="nv2-scrap-box" data-part="scrap-paper-note">
                <span className="nv2-scrap-dot" aria-hidden="true" />
                <span>{REQUIRED_COPY.rulesScrapPaper}</span>
              </div>

              <div className="nv2-cta-stack">
                <button
                  type="button"
                  className="nv-btn-primary nv2-cta"
                  onClick={() => onNavigate("facts")}
                >
                  Got it — start warm-up →
                </button>
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (screen === "facts") {
    const pct = Math.min(100, Math.round((flow.secondsLeft / 120) * 100));
    return (
      <div className={rootClass}>
        <div className="nv2-stage-shell">
          <div className="nv2-horizon-track" aria-hidden="true">
            <div className="nv2-horizon-fill nv2-horizon-calm" style={{ width: `${pct}%` }} />
          </div>

          <header className="nv2-stage-top">
            <Wordmark />
            <div className="nv2-stage-pill" data-part="facts-timer">
              <span className="nv2-pill-sq" aria-hidden="true" />
              <span>Warm-up · {flow.clockLabel}</span>
            </div>
            <button
              type="button"
              className="nv2-text-action"
              onClick={() => onNavigate("question-fraction")}
            >
              Go to questions →
            </button>
          </header>

          <main className="nv2-stage-center" data-part="facts-display">
            <span className="nv2-stage-kicker">
              MATH FACTS · {flow.solvedFacts.length} DONE
            </span>
            <div className="nv2-big-equation">
              <span className="nv2-big-expr">{flow.currentFact.prompt}</span>
              <span className="nv2-big-eq">=</span>
              <div
                className="nv2-slot nv2-slot-wide is-focused"
                aria-live="polite"
                aria-label="Current answer"
              >
                {flow.factAnswer || <span className="nv2-caret" aria-hidden="true" />}
              </div>
            </div>
            {flow.factHint ? (
              <p className="nv2-gentle-note">Enter a number below, then tap Submit.</p>
            ) : (
              <p className="nv2-gentle-note">Steady pace — no need to rush.</p>
            )}
          </main>

          <footer className="nv2-dock" data-part="answer-pad">
            <div className="nv2-dock-inner">
              <div className="nv2-digit-strip">
                {HORIZONTAL_DIGITS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className="nv2-strip-key"
                    onClick={() => flow.handleFactKey(d)}
                  >
                    {d}
                  </button>
                ))}
              </div>
              <div className="nv2-utility-row">
                <button
                  type="button"
                  className="nv2-util-key"
                  onClick={() => flow.handleFactKey("backspace")}
                  aria-label="Backspace"
                >
                  <BackspaceIcon />
                  <span>Delete</span>
                </button>
                <button
                  type="button"
                  className="nv2-submit-orange"
                  onClick={flow.submitFact}
                >
                  Submit answer →
                </button>
              </div>
            </div>
          </footer>
        </div>
      </div>
    );
  }

  if (screen === "question-fraction" || screen === "question-remainder") {
    const isFraction = screen === "question-fraction";
    const progressLabel = isFraction
      ? SAMPLE_FRACTION_QUESTION.progressLabel
      : SAMPLE_REMAINDER_QUESTION.progressLabel;
    const progressPercent = isFraction
      ? SAMPLE_FRACTION_QUESTION.progressPercent
      : SAMPLE_REMAINDER_QUESTION.progressPercent;

    const handleKey = (k: PadKey) =>
      isFraction ? flow.handleFractionKey(k) : flow.handleRemainderKey(k);
    const handleSubmit = () =>
      onNavigate(isFraction ? "question-remainder" : "end-email");

    return (
      <div className={rootClass}>
        <div className="nv2-stage-shell">
          <div
            className="nv2-horizon-track"
            data-part="progress-bar"
            role="progressbar"
            aria-valuenow={progressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={progressLabel}
          >
            <div className="nv2-horizon-fill" style={{ width: `${progressPercent}%` }} />
          </div>

          <header className="nv2-stage-top">
            <Wordmark />
            <div className="nv2-stage-pill" data-part="progress-bar">
              <span className="nv2-pill-sq nv2-sq-sky" aria-hidden="true" />
              <span>{progressLabel}</span>
            </div>
            <FinishLaterAction
              sent={flow.finishLaterSent}
              onTrigger={flow.triggerFinishLater}
              className="nv2-finish-right"
            />
          </header>

          <main className="nv2-stage-center">
            <div className="nv-eyebrow">
              {isFraction
                ? SAMPLE_FRACTION_QUESTION.eyebrow
                : SAMPLE_REMAINDER_QUESTION.eyebrow}
            </div>
            <h1 className="nv2-q-title">
              {isFraction
                ? SAMPLE_FRACTION_QUESTION.prompt
                : SAMPLE_REMAINDER_QUESTION.prompt}
            </h1>

            {isFraction ? (
              <div className="nv2-big-equation">
                <StackedFraction
                  num={SAMPLE_FRACTION_QUESTION.leftNum}
                  den={SAMPLE_FRACTION_QUESTION.leftDen}
                  className="nv2-frac-display"
                />
                <span className="nv2-big-op">{SAMPLE_FRACTION_QUESTION.operator}</span>
                <StackedFraction
                  num={SAMPLE_FRACTION_QUESTION.rightNum}
                  den={SAMPLE_FRACTION_QUESTION.rightDen}
                  className="nv2-frac-display"
                />
                <span className="nv2-big-eq">=</span>

                <div
                  className="nv2-frac-boxes"
                  data-part="fraction-input"
                  role="group"
                  aria-label="Fraction answer"
                >
                  <button
                    type="button"
                    className={`nv2-slot nv2-slot-frac ${
                      flow.fracFocus === "num" ? "is-focused" : ""
                    }`}
                    aria-label="Numerator"
                    aria-pressed={flow.fracFocus === "num"}
                    onClick={() => flow.setFracFocus("num")}
                  >
                    {flow.fracNum || <span className="nv2-slot-ghost">top</span>}
                  </button>
                  <span className="nv2-vinculum" aria-hidden="true" />
                  <button
                    type="button"
                    className={`nv2-slot nv2-slot-frac ${
                      flow.fracFocus === "den" ? "is-focused" : ""
                    }`}
                    aria-label="Denominator"
                    aria-pressed={flow.fracFocus === "den"}
                    onClick={() => flow.setFracFocus("den")}
                  >
                    {flow.fracDen || <span className="nv2-slot-ghost">bottom</span>}
                  </button>
                </div>
              </div>
            ) : (
              <div className="nv2-big-equation nv2-eq-wrap">
                <span className="nv2-big-expr">{SAMPLE_REMAINDER_QUESTION.expression}</span>
                <div
                  className="nv2-rem-boxes"
                  data-part="remainder-input"
                  role="group"
                  aria-label="Quotient and remainder"
                >
                  <button
                    type="button"
                    className={`nv2-slot nv2-slot-rem ${
                      flow.remFocus === "quotient" ? "is-focused" : ""
                    }`}
                    aria-label="Quotient"
                    aria-pressed={flow.remFocus === "quotient"}
                    onClick={() => flow.setRemFocus("quotient")}
                  >
                    {flow.quotient || <span className="nv2-slot-ghost">quotient</span>}
                  </button>
                  <span className="nv2-rem-badge" aria-hidden="true">
                    R
                  </span>
                  <button
                    type="button"
                    className={`nv2-slot nv2-slot-rem ${
                      flow.remFocus === "remainder" ? "is-focused" : ""
                    }`}
                    aria-label="Remainder"
                    aria-pressed={flow.remFocus === "remainder"}
                    onClick={() => flow.setRemFocus("remainder")}
                  >
                    {flow.remainder || <span className="nv2-slot-ghost">rem</span>}
                  </button>
                </div>
              </div>
            )}

            <p className="nv2-focus-caption">
              {isFraction
                ? flow.fracFocus === "num"
                  ? "Typing top number · tap bottom box to switch"
                  : "Typing bottom number · tap top box to switch"
                : flow.remFocus === "quotient"
                  ? "Typing quotient · tap remainder box to switch"
                  : "Typing remainder · tap quotient box to switch"}
            </p>
          </main>

          <footer className="nv2-dock" data-part="answer-pad">
            <div className="nv2-dock-inner">
              <div className="nv2-digit-strip">
                {HORIZONTAL_DIGITS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className="nv2-strip-key"
                    onClick={() => handleKey(d)}
                  >
                    {d}
                  </button>
                ))}
              </div>
              <div className="nv2-utility-row nv2-utility-4">
                <button
                  type="button"
                  className="nv2-util-key"
                  onClick={() => handleKey("-")}
                  aria-label="Negative sign"
                >
                  −
                </button>
                <button
                  type="button"
                  className="nv2-util-key"
                  onClick={() => handleKey(".")}
                  aria-label="Decimal point"
                >
                  .
                </button>
                <button
                  type="button"
                  className="nv2-util-key"
                  onClick={() => handleKey("backspace")}
                  aria-label="Backspace"
                >
                  <BackspaceIcon />
                </button>
                <button
                  type="button"
                  className="nv2-submit-orange"
                  onClick={handleSubmit}
                >
                  Submit answer →
                </button>
              </div>
            </div>
          </footer>
        </div>
      </div>
    );
  }

  if (screen === "end-email") {
    return (
      <div className={rootClass}>
        <div className="nv2-thread-page">
          <header className="nv2-header">
            <Wordmark />
            <span className="nv2-header-note">FINISHED</span>
          </header>

          <main className="nv2-center-column">
            <div className="nv2-pencil-rail" aria-hidden="true">
              <span className="nv2-pencil-knot nv2-knot-leaf" />
              <span className="nv2-pencil-line" />
            </div>

            <div className="nv2-column-body">
              <div className="nv2-done-block" data-part="end-celebration">
                <span className="nv2-sun-pill">{displayName} · Grade {grade}</span>
                <h1 className="nv2-done-heading">
                  <span className="nv2-sun-mark">{REQUIRED_COPY.endHeading}</span>
                </h1>
                <p className="nv2-done-lead">
                  All questions are done. Pass the device to a parent to unlock the report.
                </p>
              </div>

              <div className="nv2-handoff-card" data-part="parent-email-verify">
                <div className="nv2-step-indicator">
                  <span className={flow.emailStep === "email" ? "is-now" : "is-done"}>
                    1. Parent email
                  </span>
                  <span className="nv2-step-sep">/</span>
                  <span className={flow.emailStep === "code" ? "is-now" : ""}>
                    2. 6-digit code
                  </span>
                </div>

                {flow.emailStep === "email" ? (
                  <div className="nv2-handoff-body">
                    <label className="nv2-mono-label" htmlFor="nv2-email">
                      PARENT EMAIL ADDRESS
                    </label>
                    <input
                      id="nv2-email"
                      type="email"
                      className="nv2-box-input"
                      value={flow.parentEmail}
                      onChange={(e) => flow.setParentEmail(e.target.value)}
                      placeholder="parent@example.com"
                      autoComplete="email"
                    />
                    <button
                      type="button"
                      className="nv-btn-primary nv2-cta"
                      onClick={flow.sendEmailCode}
                    >
                      Send verification code →
                    </button>
                  </div>
                ) : (
                  <div className="nv2-handoff-body">
                    <p className="nv2-code-meta">
                      We emailed a 6-digit code to <strong>{flow.displayEmail}</strong>.{" "}
                      <button
                        type="button"
                        className="nv2-text-link"
                        onClick={() => flow.setEmailStep("email")}
                      >
                        Edit
                      </button>
                    </p>
                    <label className="nv2-mono-label" htmlFor="nv2-code">
                      ENTER 6-DIGIT CODE
                    </label>
                    <VerificationCodeInput
                      id="nv2-code"
                      value={flow.verifyCode}
                      onChange={flow.setVerifyCode}
                    />
                    <button
                      type="button"
                      className="nv-btn-primary nv2-cta"
                      onClick={() => onNavigate("region-goals")}
                    >
                      Verify and continue →
                    </button>
                  </div>
                )}
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  // region-goals
  return (
    <div className={rootClass}>
      <div className="nv2-thread-page">
        <header className="nv2-header">
          <Wordmark />
          <span className="nv2-header-note">PARENT SETUP</span>
        </header>

        <main className="nv2-center-column">
          <div className="nv2-pencil-rail" aria-hidden="true">
            <span className="nv2-pencil-knot nv2-knot-leaf" />
            <span className="nv2-pencil-line" />
          </div>

          <div className="nv2-column-body">
            <div className="nv-eyebrow">LOCATION &amp; GOALS</div>
            <h1 className="nv2-goals-h1">A few details for {displayName}&apos;s report</h1>

            <section className="nv2-region-bar" data-part="region-picker">
              <div className="nv2-country-toggle" role="radiogroup" aria-label="Country">
                <button
                  type="button"
                  role="radio"
                  aria-checked={flow.country === "CA"}
                  className={`nv2-country-btn ${flow.country === "CA" ? "is-active" : ""}`}
                  onClick={() => flow.handleCountryChange("CA")}
                >
                  Canada
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={flow.country === "US"}
                  className={`nv2-country-btn ${flow.country === "US" ? "is-active" : ""}`}
                  onClick={() => flow.handleCountryChange("US")}
                >
                  United States
                </button>
              </div>
              <div className="nv2-region-select-wrap">
                <label className="nv2-mono-label" htmlFor="nv2-region">
                  {flow.country === "CA" ? "PROVINCE" : "STATE"}
                </label>
                <select
                  id="nv2-region"
                  className="nv2-select"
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
            </section>

            <section className="nv2-goals-list" data-part="goal-questions">
              {GOAL_QUESTIONS.map((q, idx) => (
                <div key={q.id} className="nv2-goal-block">
                  <div className="nv2-goal-head">
                    <span className="nv2-goal-num">0{idx + 1}</span>
                    <h2>{q.question}</h2>
                  </div>
                  <div className="nv2-goal-pills">
                    {q.options.map((opt) => {
                      const active = flow.goals[q.id] === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          aria-pressed={active}
                          className={`nv2-goal-pill ${active ? "is-selected" : ""}`}
                          onClick={() => flow.selectGoal(q.id, opt)}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </section>

            {flow.reportReady ? (
              <div className="nv2-ready-banner" data-part="report-ready-banner" role="status">
                <span className="nv2-ready-dot" aria-hidden="true" />
                <div>
                  <strong>Placement report ready</strong>
                  <p>
                    {displayName} · Grade {grade} · {flow.region}
                  </p>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="nv-btn-primary nv2-cta"
                onClick={() => flow.setReportReady(true)}
              >
                Build placement report →
              </button>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
