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

const BOARD_DIGITS: readonly PadKey[] = [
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

const BLOCK_TOTAL = 10;

export function TactileBoardVariant({
  screen,
  onNavigate,
  viewport,
  childName,
  onChildNameChange,
  grade,
  onGradeChange,
}: PrototypeProps) {
  const flow = usePlacementFlow(screen, onNavigate);
  const rootClass = `nv-root nv4-root ${viewport === "phone" ? "nv-phone" : ""}`.trim();
  const displayName = childName.trim() || "your child";

  if (screen === "start") {
    return (
      <div className={rootClass}>
        <div className="nv4-shell">
          <header className="nv4-hud">
            <Wordmark />
            <span className="nv4-hud-chip">GRADES 3–12</span>
          </header>

          <main className="nv4-start-split">
            <section className="nv4-hero-tile">
              <div className="nv4-corner nv4-corner-sun" aria-hidden="true" />
              <div className="nv-eyebrow">FREE PLACEMENT CHECK</div>
              <h1 className="nv4-hero-h1">Start at the exact level that fits.</h1>
              <p className="nv4-hero-copy">
                Adaptive questions map what&apos;s solid and what&apos;s next — no account needed
                to begin.
              </p>
              <div className="nv4-device-pill" data-part="device-note">
                <span className="nv4-device-sq" aria-hidden="true" />
                <span>{REQUIRED_COPY.deviceNote}</span>
              </div>
            </section>

            <section className="nv4-form-tile">
              <div className="nv4-field" data-part="child-name-input">
                <label className="nv4-mono-label" htmlFor="nv4-name">
                  CHILD&apos;S FIRST NAME
                </label>
                <input
                  id="nv4-name"
                  type="text"
                  className="nv4-input"
                  value={childName}
                  onChange={(e) => onChildNameChange(e.target.value)}
                  placeholder="First name"
                  autoComplete="given-name"
                />
              </div>

              <div className="nv4-field" data-part="grade-picker">
                <span className="nv4-mono-label">SELECT CURRENT GRADE</span>
                <div className="nv4-grade-matrix" role="radiogroup" aria-label="Grade">
                  {GRADES.map((g) => {
                    const active = grade === g;
                    return (
                      <button
                        key={g}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`nv4-grade-cell ${active ? "is-active" : ""}`}
                        onClick={() => onGradeChange(g)}
                      >
                        <span className="nv4-grade-kicker">GR</span>
                        <span className="nv4-grade-val">{g}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                className="nv-btn-primary nv4-btn-full"
                onClick={() => onNavigate("rules")}
              >
                Continue →
              </button>
            </section>
          </main>
        </div>
      </div>
    );
  }

  if (screen === "rules") {
    return (
      <div className={rootClass}>
        <div className="nv4-shell">
          <header className="nv4-hud">
            <Wordmark />
            <span className="nv4-hud-chip">
              {childName.trim() ? `${childName.trim()} · GR ${grade}` : `GR ${grade}`}
            </span>
          </header>

          <main className="nv4-rules-split">
            <div className="nv4-rules-art" aria-hidden="true">
              <div className="nv4-art-card">
                <div className="nv4-art-sheet">
                  <span className="nv4-art-line nv4-art-w60" />
                  <span className="nv4-art-line nv4-art-w85" />
                  <span className="nv4-art-line nv4-art-w45" />
                  <div className="nv4-art-eq">3/4 + 1/8</div>
                </div>
              </div>
            </div>

            <section className="nv4-rules-stack">
              <div className="nv-eyebrow">BEFORE YOU START</div>
              <h1 className="nv4-rules-h1">Two ground rules</h1>

              <article className="nv4-rule-block nv4-rule-main" data-part="rules-card">
                <span className="nv4-rule-num">01</span>
                <p>{REQUIRED_COPY.rulesMain}</p>
              </article>

              <article className="nv4-rule-block nv4-rule-scrap" data-part="scrap-paper-note">
                <span className="nv4-rule-num">02</span>
                <p>{REQUIRED_COPY.rulesScrapPaper}</p>
              </article>

              <button
                type="button"
                className="nv-btn-primary nv4-btn-full"
                onClick={() => onNavigate("facts")}
              >
                Start warm-up →
              </button>
            </section>
          </main>
        </div>
      </div>
    );
  }

  if (screen === "facts") {
    return (
      <div className={rootClass}>
        <div className="nv4-board-shell">
          <header className="nv4-hud">
            <Wordmark />
            <div className="nv4-timer-strip" data-part="facts-timer">
              <span className="nv4-timer-sq" aria-hidden="true" />
              <span className="nv4-timer-text">Warm-up</span>
              <strong className="nv4-timer-num">{flow.clockLabel}</strong>
            </div>
            <button
              type="button"
              className="nv4-ghost-pill"
              onClick={() => onNavigate("question-fraction")}
            >
              Placement questions →
            </button>
          </header>

          <section className="nv4-showcase" data-part="facts-display">
            <div className="nv4-corner nv4-corner-sky" aria-hidden="true" />
            <div className="nv4-showcase-left">
              <div className="nv-eyebrow">MATH FACTS · 2-MINUTE WARM-UP</div>
              <div className="nv4-big-math">{flow.currentFact.prompt} =</div>
              <div className="nv4-facts-ticker" aria-label="Completed facts">
                {flow.solvedFacts.length === 0 ? (
                  <span className="nv4-ticker-muted">
                    Tap digits below or type on your keyboard.
                  </span>
                ) : (
                  flow.solvedFacts.map((f, i) => (
                    <span key={`${f.prompt}-${i}`} className="nv4-ticker-chip">
                      {f.prompt} = {f.typed}
                    </span>
                  ))
                )}
              </div>
            </div>

            <div className="nv4-showcase-right">
              <span className="nv4-answer-label">YOUR ANSWER</span>
              <div
                className="nv4-slot nv4-slot-fact is-focused"
                aria-live="polite"
                aria-label="Current answer"
              >
                {flow.factAnswer || <span className="nv4-slot-ph">—</span>}
              </div>
              {flow.factHint && (
                <span className="nv4-hint-inline">Type a number first</span>
              )}
            </div>
          </section>

          <section className="nv4-keypad-deck" data-part="answer-pad">
            <div className="nv4-digit-grid">
              {BOARD_DIGITS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className="nv4-key"
                  onClick={() => flow.handleFactKey(d)}
                >
                  {d}
                </button>
              ))}
            </div>
            <div className="nv4-action-cluster nv4-cluster-facts">
              <button
                type="button"
                className="nv4-key nv4-key-del"
                onClick={() => flow.handleFactKey("backspace")}
                aria-label="Backspace"
              >
                <BackspaceIcon />
                <span>Delete</span>
              </button>
              <button
                type="button"
                className="nv4-key-submit"
                onClick={flow.submitFact}
              >
                Submit →
              </button>
            </div>
          </section>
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
    const filledBlocks = Math.max(1, Math.round((progressPercent / 100) * BLOCK_TOTAL));

    const handleKey = (k: PadKey) =>
      isFraction ? flow.handleFractionKey(k) : flow.handleRemainderKey(k);
    const handleSubmit = () =>
      onNavigate(isFraction ? "question-remainder" : "end-email");

    return (
      <div className={rootClass}>
        <div className="nv4-board-shell">
          <header className="nv4-hud">
            <Wordmark />
            <div
              className="nv4-block-meter"
              data-part="progress-bar"
              role="progressbar"
              aria-valuenow={progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={progressLabel}
            >
              <div className="nv4-blocks" aria-hidden="true">
                {Array.from({ length: BLOCK_TOTAL }, (_, idx) => (
                  <span
                    key={idx}
                    className={`nv4-block ${
                      idx < filledBlocks
                        ? idx === filledBlocks - 1
                          ? "is-current"
                          : "is-done"
                        : ""
                    }`}
                  />
                ))}
              </div>
              <span className="nv4-meter-label">{progressLabel}</span>
            </div>
            <FinishLaterAction
              sent={flow.finishLaterSent}
              onTrigger={flow.triggerFinishLater}
              className="nv4-hud-finish"
            />
          </header>

          <section className="nv4-showcase">
            <div
              className={`nv4-corner ${isFraction ? "nv4-corner-sun" : "nv4-corner-mint"}`}
              aria-hidden="true"
            />
            <div className="nv4-showcase-left">
              <div className="nv-eyebrow">
                {isFraction
                  ? SAMPLE_FRACTION_QUESTION.eyebrow
                  : SAMPLE_REMAINDER_QUESTION.eyebrow}
              </div>
              <h1 className="nv4-q-prompt">
                {isFraction
                  ? SAMPLE_FRACTION_QUESTION.prompt
                  : SAMPLE_REMAINDER_QUESTION.prompt}
              </h1>

              {isFraction ? (
                <div className="nv4-expr-row">
                  <StackedFraction
                    num={SAMPLE_FRACTION_QUESTION.leftNum}
                    den={SAMPLE_FRACTION_QUESTION.leftDen}
                    className="nv4-frac-lg"
                  />
                  <span className="nv4-op">{SAMPLE_FRACTION_QUESTION.operator}</span>
                  <StackedFraction
                    num={SAMPLE_FRACTION_QUESTION.rightNum}
                    den={SAMPLE_FRACTION_QUESTION.rightDen}
                    className="nv4-frac-lg"
                  />
                  <span className="nv4-op">=</span>
                </div>
              ) : (
                <div className="nv4-big-math">{SAMPLE_REMAINDER_QUESTION.expression}</div>
              )}
            </div>

            <div className="nv4-showcase-right">
              <span className="nv4-answer-label">
                {isFraction
                  ? flow.fracFocus === "num"
                    ? "ACTIVE: TOP NUMBER"
                    : "ACTIVE: BOTTOM NUMBER"
                  : flow.remFocus === "quotient"
                    ? "ACTIVE: QUOTIENT"
                    : "ACTIVE: REMAINDER"}
              </span>

              {isFraction ? (
                <div
                  className="nv4-frac-tile"
                  data-part="fraction-input"
                  role="group"
                  aria-label="Fraction answer"
                >
                  <button
                    type="button"
                    className={`nv4-slot nv4-slot-frac ${
                      flow.fracFocus === "num" ? "is-focused" : ""
                    }`}
                    aria-label="Numerator"
                    aria-pressed={flow.fracFocus === "num"}
                    onClick={() => flow.setFracFocus("num")}
                  >
                    {flow.fracNum || <span className="nv4-slot-ph">top</span>}
                  </button>
                  <span className="nv4-frac-bar" aria-hidden="true" />
                  <button
                    type="button"
                    className={`nv4-slot nv4-slot-frac ${
                      flow.fracFocus === "den" ? "is-focused" : ""
                    }`}
                    aria-label="Denominator"
                    aria-pressed={flow.fracFocus === "den"}
                    onClick={() => flow.setFracFocus("den")}
                  >
                    {flow.fracDen || <span className="nv4-slot-ph">bottom</span>}
                  </button>
                </div>
              ) : (
                <div
                  className="nv4-rem-tile"
                  data-part="remainder-input"
                  role="group"
                  aria-label="Quotient and remainder"
                >
                  <button
                    type="button"
                    className={`nv4-slot nv4-slot-rem ${
                      flow.remFocus === "quotient" ? "is-focused" : ""
                    }`}
                    aria-label="Quotient"
                    aria-pressed={flow.remFocus === "quotient"}
                    onClick={() => flow.setRemFocus("quotient")}
                  >
                    {flow.quotient || <span className="nv4-slot-ph">Q</span>}
                  </button>
                  <span className="nv4-rem-sep" aria-hidden="true">
                    R
                  </span>
                  <button
                    type="button"
                    className={`nv4-slot nv4-slot-rem ${
                      flow.remFocus === "remainder" ? "is-focused" : ""
                    }`}
                    aria-label="Remainder"
                    aria-pressed={flow.remFocus === "remainder"}
                    onClick={() => flow.setRemFocus("remainder")}
                  >
                    {flow.remainder || <span className="nv4-slot-ph">R</span>}
                  </button>
                </div>
              )}
            </div>
          </section>

          <section className="nv4-keypad-deck" data-part="answer-pad">
            <div className="nv4-digit-grid">
              {BOARD_DIGITS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className="nv4-key"
                  onClick={() => handleKey(d)}
                >
                  {d}
                </button>
              ))}
            </div>

            <div className="nv4-action-cluster">
              <div className="nv4-sym-row">
                <button
                  type="button"
                  className="nv4-key nv4-key-sym"
                  onClick={() => handleKey("-")}
                  aria-label="Negative sign"
                >
                  −
                </button>
                <button
                  type="button"
                  className="nv4-key nv4-key-sym"
                  onClick={() => handleKey(".")}
                  aria-label="Decimal point"
                >
                  .
                </button>
                <button
                  type="button"
                  className="nv4-key nv4-key-del"
                  onClick={() => handleKey("backspace")}
                  aria-label="Backspace"
                >
                  <BackspaceIcon />
                </button>
              </div>
              <button
                type="button"
                className="nv4-key-submit"
                onClick={handleSubmit}
              >
                Submit answer →
              </button>
            </div>
          </section>
        </div>
      </div>
    );
  }

  if (screen === "end-email") {
    return (
      <div className={rootClass}>
        <div className="nv4-shell">
          <header className="nv4-hud">
            <Wordmark />
            <span className="nv4-hud-chip">ASSESSMENT COMPLETE</span>
          </header>

          <main className="nv4-end-split">
            <section className="nv4-end-hero" data-part="end-celebration">
              <span className="nv4-name-tag">{displayName} · Grade {grade}</span>
              <h1 className="nv4-end-h1">{REQUIRED_COPY.endHeading}</h1>
              <p className="nv4-end-copy">
                Every question is saved. Hand the screen to a parent to unlock the detailed
                placement breakdown.
              </p>
            </section>

            <section className="nv4-form-tile" data-part="parent-email-verify">
              <div className="nv-eyebrow">PARENT VERIFICATION</div>
              {flow.emailStep === "email" ? (
                <div className="nv4-verify-body">
                  <h2 className="nv4-tile-h2">Send {displayName}&apos;s placement report</h2>
                  <p className="nv4-tile-muted">
                    Enter your email to receive a one-time 6-digit verification code.
                  </p>
                  <div className="nv4-field">
                    <label className="nv4-mono-label" htmlFor="nv4-email">
                      PARENT EMAIL
                    </label>
                    <input
                      id="nv4-email"
                      type="email"
                      className="nv4-input"
                      value={flow.parentEmail}
                      onChange={(e) => flow.setParentEmail(e.target.value)}
                      placeholder="parent@example.com"
                      autoComplete="email"
                    />
                  </div>
                  <button
                    type="button"
                    className="nv-btn-primary nv4-btn-full"
                    onClick={flow.sendEmailCode}
                  >
                    Send 6-digit code →
                  </button>
                </div>
              ) : (
                <div className="nv4-verify-body">
                  <h2 className="nv4-tile-h2">Enter your 6-digit code</h2>
                  <p className="nv4-tile-muted">
                    Sent to <strong>{flow.displayEmail}</strong>.{" "}
                    <button
                      type="button"
                      className="nv4-inline-link"
                      onClick={() => flow.setEmailStep("email")}
                    >
                      Change email
                    </button>
                  </p>
                  <VerificationCodeInput
                    id="nv4-code"
                    value={flow.verifyCode}
                    onChange={flow.setVerifyCode}
                  />
                  <button
                    type="button"
                    className="nv-btn-primary nv4-btn-full"
                    onClick={() => onNavigate("region-goals")}
                  >
                    Verify and continue →
                  </button>
                </div>
              )}
            </section>
          </main>
        </div>
      </div>
    );
  }

  // region-goals
  return (
    <div className={rootClass}>
      <div className="nv4-shell">
        <header className="nv4-hud">
          <Wordmark />
          <span className="nv4-hud-chip">LAST STEP</span>
        </header>

        <section className="nv4-region-tile" data-part="region-picker">
          <div className="nv4-corner nv4-corner-sun" aria-hidden="true" />
          <div className="nv4-region-copy">
            <div className="nv-eyebrow">CURRICULUM &amp; GOALS</div>
            <h1 className="nv4-goals-h1">Match {displayName}&apos;s local curriculum</h1>
          </div>
          <div className="nv4-region-controls">
            <div className="nv4-seg" role="radiogroup" aria-label="Country">
              <button
                type="button"
                role="radio"
                aria-checked={flow.country === "CA"}
                className={`nv4-seg-btn ${flow.country === "CA" ? "is-active" : ""}`}
                onClick={() => flow.handleCountryChange("CA")}
              >
                Canada
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={flow.country === "US"}
                className={`nv4-seg-btn ${flow.country === "US" ? "is-active" : ""}`}
                onClick={() => flow.handleCountryChange("US")}
              >
                United States
              </button>
            </div>
            <select
              aria-label={flow.country === "CA" ? "Province" : "State"}
              className="nv4-select"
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

        <section className="nv4-goals-matrix" data-part="goal-questions">
          {GOAL_QUESTIONS.map((q, idx) => (
            <div key={q.id} className="nv4-goal-tile">
              <span className="nv4-goal-num">0{idx + 1}</span>
              <h2 className="nv4-goal-title">{q.question}</h2>
              <div className="nv4-goal-list">
                {q.options.map((opt) => {
                  const selected = flow.goals[q.id] === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      aria-pressed={selected}
                      className={`nv4-goal-item ${selected ? "is-selected" : ""}`}
                      onClick={() => flow.selectGoal(q.id, opt)}
                    >
                      <span className="nv4-check-sq" aria-hidden="true">
                        {selected ? "✓" : ""}
                      </span>
                      <span>{opt}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </section>

        <footer className="nv4-goals-footer">
          {flow.reportReady ? (
            <div className="nv4-ready-banner" data-part="report-ready-banner" role="status">
              <span className="nv4-ready-sq" aria-hidden="true">
                ✓
              </span>
              <div>
                <strong>Placement report ready</strong>
                <p>
                  {displayName} · Grade {grade} · {flow.region} ({flow.country === "CA" ? "Canada" : "United States"})
                </p>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="nv-btn-primary nv4-btn-submit-goals"
              onClick={() => flow.setReportReady(true)}
            >
              See placement report →
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
