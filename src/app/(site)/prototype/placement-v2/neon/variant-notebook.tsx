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

const PAD_DIGITS: readonly PadKey[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

export function NotebookSpreadVariant({
  screen,
  onNavigate,
  viewport,
  childName,
  onChildNameChange,
  grade,
  onGradeChange,
}: PrototypeProps) {
  const flow = usePlacementFlow(screen, onNavigate);
  const rootClass = `nv-root nv1-root ${viewport === "phone" ? "nv-phone" : ""}`.trim();
  const displayName = childName.trim() || "your child";

  if (screen === "start") {
    return (
      <div className={rootClass}>
        <div className="nv1-editorial-shell">
          <header className="nv1-top-minimal">
            <Wordmark />
            <span className="nv1-mono-tag">FREE PLACEMENT CHECK</span>
          </header>

          <div className="nv1-start-grid">
            <section className="nv1-start-form">
              <div className="nv-eyebrow">START HERE</div>
              <h1 className="nv1-h1">
                Find a clear starting <span className="nv1-hl">math level</span>
              </h1>
              <p className="nv1-lead">
                Enter a first name and current school grade to begin. No account is needed to start.
              </p>

              <div className="nv1-field" data-part="child-name-input">
                <label className="nv1-label" htmlFor="nv1-child-name">
                  Child&apos;s first name
                </label>
                <input
                  id="nv1-child-name"
                  type="text"
                  className="nv1-input"
                  value={childName}
                  onChange={(e) => onChildNameChange(e.target.value)}
                  placeholder="First name"
                  autoComplete="given-name"
                />
              </div>

              <div className="nv1-field" data-part="grade-picker">
                <span className="nv1-label">Current grade (3–12)</span>
                <div className="nv1-grade-grid" role="radiogroup" aria-label="Current grade">
                  {GRADES.map((g) => {
                    const active = grade === g;
                    return (
                      <button
                        key={g}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`nv1-grade-tile ${active ? "is-active" : ""}`}
                        onClick={() => onGradeChange(g)}
                      >
                        <span className="nv1-grade-num">{g}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="nv1-start-cta-row">
                <button
                  type="button"
                  className="nv-btn-primary nv1-btn-wide"
                  onClick={() => onNavigate("rules")}
                >
                  Continue for {childName.trim() || "student"} →
                </button>
                <p className="nv1-device-note" data-part="device-note">
                  {REQUIRED_COPY.deviceNote}
                </p>
              </div>
            </section>

            <aside className="nv1-start-art" aria-label="What to expect">
              <div className="nv1-grain-card">
                <div className="nv1-paper-preview">
                  <div className="nv1-preview-head">
                    <span className="nv1-preview-eyebrow">OPEN NOTEBOOK</span>
                    <span className="nv1-preview-grade">Grade {grade}</span>
                  </div>
                  <ol className="nv1-preview-list">
                    <li>
                      <span className="nv1-step-num">01</span>
                      <div>
                        <strong>Calm fact warm-up</strong>
                        <span>Quick arithmetic to settle in</span>
                      </div>
                    </li>
                    <li>
                      <span className="nv1-step-num">02</span>
                      <div>
                        <strong>Questions that adjust</strong>
                        <span>Finds exact strengths and gaps</span>
                      </div>
                    </li>
                    <li>
                      <span className="nv1-step-num">03</span>
                      <div>
                        <strong>Parent placement report</strong>
                        <span>Sent straight to your email</span>
                      </div>
                    </li>
                  </ol>
                </div>
              </div>
            </aside>
          </div>
        </div>
      </div>
    );
  }

  if (screen === "rules") {
    return (
      <div className={rootClass}>
        <div className="nv1-rules-shell">
          <header className="nv1-top-minimal">
            <Wordmark />
            <span className="nv1-mono-tag">
              {childName.trim() ? `${childName.trim()} · Grade ${grade}` : `Grade ${grade}`}
            </span>
          </header>

          <main className="nv1-rules-center">
            <article className="nv1-rules-sheet" data-part="rules-card">
              <div className="nv1-corner-sq" aria-hidden="true" />
              <div className="nv-eyebrow">BEFORE YOU BEGIN</div>
              <h1 className="nv1-rules-title">One quick promise before we start</h1>
              <p className="nv1-rules-main">{REQUIRED_COPY.rulesMain}</p>

              <div className="nv1-scrap-strip" data-part="scrap-paper-note">
                <span className="nv1-scrap-badge" aria-hidden="true">
                  ✎
                </span>
                <p>{REQUIRED_COPY.rulesScrapPaper}</p>
              </div>

              <div className="nv1-rules-actions">
                <button
                  type="button"
                  className="nv-btn-primary nv1-btn-wide"
                  onClick={() => onNavigate("facts")}
                >
                  I&apos;m ready — start warm-up →
                </button>
              </div>
            </article>
          </main>
        </div>
      </div>
    );
  }

  if (screen === "facts") {
    return (
      <div className={rootClass}>
        <div className="nv1-desk-shell">
          <header className="nv1-desk-bar">
            <Wordmark />
            <div className="nv1-facts-bar-mid" data-part="facts-timer">
              <span className="nv1-timer-dot" aria-hidden="true" />
              <span className="nv1-timer-label">Warm-up</span>
              <span className="nv1-timer-clock">{flow.clockLabel}</span>
            </div>
            <button
              type="button"
              className="nv1-quiet-link"
              onClick={() => onNavigate("question-fraction")}
            >
              Continue to questions →
            </button>
          </header>

          <div className="nv1-desk-split">
            <section className="nv1-sheet-zone">
              <div className="nv1-notebook-page" data-part="facts-display">
                <div className="nv1-page-meta">
                  <span className="nv-eyebrow">MATH FACTS WARM-UP</span>
                  <span className="nv1-page-count">
                    {flow.solvedFacts.length} answered
                  </span>
                </div>

                <div className="nv1-fact-center">
                  <p className="nv1-fact-sub">
                    Work steadily at your own pace. Press Enter or tap Submit after each answer.
                  </p>
                  <div className="nv1-fact-equation">
                    <span className="nv1-math-expr">{flow.currentFact.prompt}</span>
                    <span className="nv1-math-eq">=</span>
                    <div
                      className="nv1-answer-box is-focused nv1-answer-wide"
                      aria-live="polite"
                      aria-label="Current answer"
                    >
                      {flow.factAnswer || <span className="nv1-placeholder">?</span>}
                    </div>
                  </div>
                  {flow.factHint && (
                    <p className="nv1-hint-note">Type a number on the pad to submit.</p>
                  )}
                </div>

                <div className="nv1-page-footer">
                  <div className="nv1-solved-strip" aria-label="Recently answered facts">
                    {flow.solvedFacts.length === 0 ? (
                      <span className="nv1-solved-empty">
                        Answers appear quietly here as you go.
                      </span>
                    ) : (
                      flow.solvedFacts.map((item, idx) => (
                        <span key={`${item.prompt}-${idx}`} className="nv1-solved-chip">
                          {item.prompt} = {item.typed}
                        </span>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </section>

            <aside className="nv1-pad-zone" data-part="answer-pad">
              <div className="nv1-pad-card">
                <div className="nv1-pad-header">
                  <span>Answer pad</span>
                  <span className="nv1-pad-key-hint">Keyboard or tap</span>
                </div>
                <div className="nv1-pad-grid">
                  {PAD_DIGITS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      className="nv1-key"
                      onClick={() => flow.handleFactKey(d)}
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="nv1-key nv1-key-muted"
                    onClick={() => flow.handleFactKey("backspace")}
                    aria-label="Backspace"
                  >
                    <BackspaceIcon />
                  </button>
                  <button
                    type="button"
                    className="nv1-key"
                    onClick={() => flow.handleFactKey("0")}
                  >
                    0
                  </button>
                  <button
                    type="button"
                    className="nv1-key nv1-key-submit"
                    onClick={flow.submitFact}
                  >
                    Next →
                  </button>
                </div>
                <button
                  type="button"
                  className="nv1-pad-skip-mobile"
                  onClick={() => onNavigate("question-fraction")}
                >
                  Continue to placement questions →
                </button>
              </div>
            </aside>
          </div>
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
        <div className="nv1-desk-shell">
          <header className="nv1-desk-bar">
            <Wordmark />
            <div className="nv1-progress-ribbon" data-part="progress-bar">
              <div className="nv1-progress-track" role="progressbar" aria-valuenow={progressPercent} aria-valuemin={0} aria-valuemax={100}>
                <div
                  className="nv1-progress-fill"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <span className="nv1-progress-text">{progressLabel}</span>
            </div>
          </header>

          <div className="nv1-desk-split">
            <section className="nv1-sheet-zone">
              <div className="nv1-notebook-page">
                <div className="nv1-page-meta">
                  <span className="nv-eyebrow">
                    {isFraction
                      ? SAMPLE_FRACTION_QUESTION.eyebrow
                      : SAMPLE_REMAINDER_QUESTION.eyebrow}
                  </span>
                </div>

                <div className="nv1-question-body">
                  <h1 className="nv1-q-prompt">
                    {isFraction
                      ? SAMPLE_FRACTION_QUESTION.prompt
                      : SAMPLE_REMAINDER_QUESTION.prompt}
                  </h1>

                  {isFraction ? (
                    <div className="nv1-equation-row">
                      <StackedFraction
                        num={SAMPLE_FRACTION_QUESTION.leftNum}
                        den={SAMPLE_FRACTION_QUESTION.leftDen}
                        className="nv1-big-frac"
                      />
                      <span className="nv1-math-op">{SAMPLE_FRACTION_QUESTION.operator}</span>
                      <StackedFraction
                        num={SAMPLE_FRACTION_QUESTION.rightNum}
                        den={SAMPLE_FRACTION_QUESTION.rightDen}
                        className="nv1-big-frac"
                      />
                      <span className="nv1-math-eq">=</span>

                      <div
                        className="nv1-frac-input"
                        data-part="fraction-input"
                        role="group"
                        aria-label="Fraction answer"
                      >
                        <button
                          type="button"
                          className={`nv1-answer-box nv1-frac-box ${
                            flow.fracFocus === "num" ? "is-focused" : ""
                          }`}
                          aria-label="Numerator"
                          aria-pressed={flow.fracFocus === "num"}
                          onClick={() => flow.setFracFocus("num")}
                        >
                          {flow.fracNum || <span className="nv1-slot-hint">top</span>}
                        </button>
                        <span className="nv1-frac-input-bar" aria-hidden="true" />
                        <button
                          type="button"
                          className={`nv1-answer-box nv1-frac-box ${
                            flow.fracFocus === "den" ? "is-focused" : ""
                          }`}
                          aria-label="Denominator"
                          aria-pressed={flow.fracFocus === "den"}
                          onClick={() => flow.setFracFocus("den")}
                        >
                          {flow.fracDen || <span className="nv1-slot-hint">bottom</span>}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="nv1-equation-row nv1-equation-wrap">
                      <span className="nv1-math-expr">
                        {SAMPLE_REMAINDER_QUESTION.expression}
                      </span>

                      <div
                        className="nv1-rem-input"
                        data-part="remainder-input"
                        role="group"
                        aria-label="Quotient and remainder answer"
                      >
                        <label className="nv1-rem-col">
                          <span className="nv1-rem-caption">Quotient</span>
                          <button
                            type="button"
                            className={`nv1-answer-box nv1-rem-box ${
                              flow.remFocus === "quotient" ? "is-focused" : ""
                            }`}
                            aria-label="Quotient"
                            aria-pressed={flow.remFocus === "quotient"}
                            onClick={() => flow.setRemFocus("quotient")}
                          >
                            {flow.quotient || <span className="nv1-slot-hint">?</span>}
                          </button>
                        </label>
                        <span className="nv1-rem-r" aria-hidden="true">
                          R
                        </span>
                        <label className="nv1-rem-col">
                          <span className="nv1-rem-caption">Remainder</span>
                          <button
                            type="button"
                            className={`nv1-answer-box nv1-rem-box ${
                              flow.remFocus === "remainder" ? "is-focused" : ""
                            }`}
                            aria-label="Remainder"
                            aria-pressed={flow.remFocus === "remainder"}
                            onClick={() => flow.setRemFocus("remainder")}
                          >
                            {flow.remainder || <span className="nv1-slot-hint">?</span>}
                          </button>
                        </label>
                      </div>
                    </div>
                  )}
                </div>

                <div className="nv1-page-footer">
                  <FinishLaterAction
                    sent={flow.finishLaterSent}
                    onTrigger={flow.triggerFinishLater}
                  />
                </div>
              </div>
            </section>

            <aside className="nv1-pad-zone" data-part="answer-pad">
              <div className="nv1-pad-card">
                <div className="nv1-pad-header">
                  <span>
                    {isFraction
                      ? flow.fracFocus === "num"
                        ? "Typing top number"
                        : "Typing bottom number"
                      : flow.remFocus === "quotient"
                        ? "Typing quotient"
                        : "Typing remainder"}
                  </span>
                  <button
                    type="button"
                    className="nv1-switch-pill"
                    onClick={() =>
                      isFraction
                        ? flow.setFracFocus(flow.fracFocus === "num" ? "den" : "num")
                        : flow.setRemFocus(
                            flow.remFocus === "quotient" ? "remainder" : "quotient"
                          )
                    }
                  >
                    Switch box ↕
                  </button>
                </div>

                <div className="nv1-pad-grid">
                  {PAD_DIGITS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      className="nv1-key"
                      onClick={() => handleKey(d)}
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="nv1-key nv1-key-sym"
                    onClick={() => handleKey("-")}
                    aria-label="Negative sign"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="nv1-key"
                    onClick={() => handleKey("0")}
                  >
                    0
                  </button>
                  <button
                    type="button"
                    className="nv1-key nv1-key-sym"
                    onClick={() => handleKey(".")}
                    aria-label="Decimal point"
                  >
                    .
                  </button>
                </div>

                <div className="nv1-pad-actions">
                  <button
                    type="button"
                    className="nv1-key nv1-key-back"
                    onClick={() => handleKey("backspace")}
                    aria-label="Backspace"
                  >
                    <BackspaceIcon />
                    <span>Delete</span>
                  </button>
                  <button
                    type="button"
                    className="nv-btn-primary nv1-submit-btn"
                    onClick={handleSubmit}
                  >
                    Submit →
                  </button>
                </div>
              </div>
            </aside>
          </div>
        </div>
      </div>
    );
  }

  if (screen === "end-email") {
    return (
      <div className={rootClass}>
        <div className="nv1-editorial-shell">
          <header className="nv1-top-minimal">
            <Wordmark />
            <span className="nv1-mono-tag">TEST COMPLETE</span>
          </header>

          <div className="nv1-end-wrap">
            <section className="nv1-end-banner" data-part="end-celebration">
              <div className="nv1-end-badge">Grade {grade} assessment finished</div>
              <h1 className="nv1-end-title">{REQUIRED_COPY.endHeading}</h1>
              <p className="nv1-end-sub">
                Nice steady focus, <strong>{displayName}</strong>. You can hand the screen to a
                parent now to see the placement report.
              </p>
            </section>

            <section className="nv1-email-card" data-part="parent-email-verify">
              <div className="nv-eyebrow">FOR PARENTS</div>
              {flow.emailStep === "email" ? (
                <div className="nv1-email-step">
                  <h2 className="nv1-h2-sm">Where should we send {displayName}&apos;s report?</h2>
                  <p className="nv1-muted">
                    We&apos;ll send a quick 6-digit verification code so your report stays private.
                  </p>
                  <div className="nv1-field">
                    <label className="nv1-label" htmlFor="nv1-parent-email">
                      Parent email
                    </label>
                    <input
                      id="nv1-parent-email"
                      type="email"
                      className="nv1-input"
                      value={flow.parentEmail}
                      onChange={(e) => flow.setParentEmail(e.target.value)}
                      placeholder="parent@example.com"
                      autoComplete="email"
                    />
                  </div>
                  <button
                    type="button"
                    className="nv-btn-primary nv1-btn-wide"
                    onClick={flow.sendEmailCode}
                  >
                    Send 6-digit code →
                  </button>
                </div>
              ) : (
                <div className="nv1-email-step">
                  <h2 className="nv1-h2-sm">Check your inbox</h2>
                  <p className="nv1-muted">
                    Enter the 6-digit code sent to <strong>{flow.displayEmail}</strong>.{" "}
                    <button
                      type="button"
                      className="nv1-inline-edit"
                      onClick={() => flow.setEmailStep("email")}
                    >
                      Change email
                    </button>
                  </p>
                  <div className="nv1-field">
                    <label className="nv1-label" htmlFor="nv1-code">
                      6-digit verification code
                    </label>
                    <VerificationCodeInput
                      id="nv1-code"
                      value={flow.verifyCode}
                      onChange={flow.setVerifyCode}
                    />
                  </div>
                  <button
                    type="button"
                    className="nv-btn-primary nv1-btn-wide"
                    onClick={() => onNavigate("region-goals")}
                  >
                    Verify and continue →
                  </button>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    );
  }

  // region-goals
  return (
    <div className={rootClass}>
      <div className="nv1-editorial-shell">
        <header className="nv1-top-minimal">
          <Wordmark />
          <span className="nv1-mono-tag">FINAL STEP</span>
        </header>

        <div className="nv1-goals-layout">
          <aside className="nv1-region-col" data-part="region-picker">
            <div className="nv-eyebrow">CURRICULUM &amp; GOALS</div>
            <h1 className="nv1-h2">Tailor {displayName}&apos;s report</h1>
            <p className="nv1-muted">
              Choose your province or state so we match school expectations accurately.
            </p>

            <div className="nv1-field">
              <span className="nv1-label">Country</span>
              <div className="nv1-seg" role="radiogroup" aria-label="Country">
                <button
                  type="button"
                  role="radio"
                  aria-checked={flow.country === "CA"}
                  className={`nv1-seg-btn ${flow.country === "CA" ? "is-active" : ""}`}
                  onClick={() => flow.handleCountryChange("CA")}
                >
                  Canada
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={flow.country === "US"}
                  className={`nv1-seg-btn ${flow.country === "US" ? "is-active" : ""}`}
                  onClick={() => flow.handleCountryChange("US")}
                >
                  United States
                </button>
              </div>
            </div>

            <div className="nv1-field">
              <label className="nv1-label" htmlFor="nv1-region">
                {flow.country === "CA" ? "Province" : "State"}
              </label>
              <select
                id="nv1-region"
                className="nv1-select"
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
          </aside>

          <section className="nv1-goals-col" data-part="goal-questions">
            {GOAL_QUESTIONS.map((q, qi) => (
              <fieldset key={q.id} className="nv1-goal-group">
                <legend className="nv1-goal-legend">
                  <span className="nv1-goal-idx">0{qi + 1}</span>
                  <span>{q.question}</span>
                </legend>
                <div className="nv1-goal-options">
                  {q.options.map((opt) => {
                    const selected = flow.goals[q.id] === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        aria-pressed={selected}
                        className={`nv1-goal-opt ${selected ? "is-selected" : ""}`}
                        onClick={() => flow.selectGoal(q.id, opt)}
                      >
                        <span className="nv1-radio-dot" aria-hidden="true" />
                        <span>{opt}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ))}

            {flow.reportReady ? (
              <div className="nv1-ready-banner" data-part="report-ready-banner" role="status">
                <span className="nv1-ready-check" aria-hidden="true">
                  ✓
                </span>
                <div>
                  <strong>Placement report ready</strong>
                  <p>
                    Prepared for {displayName} (Grade {grade} · {flow.region}).
                  </p>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="nv-btn-primary nv1-btn-wide"
                onClick={() => flow.setReportReady(true)}
              >
                Open placement report →
              </button>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
