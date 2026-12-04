"use client";

// UNI-320 Round 2 (Opus): two refined hybrids of the placement test v2 flow.
// r2-1 "Warm Split Studio" = opus-1 Calm Desk + neon-1 Notebook Spread: 56/44 split, hairline band, 3-col pad.
// r2-3 "Quiet Spotlight"   = opus-3 Spotlight + neon-2 Quiet Stage: open white canvas, one-row bottom dock.
// Self-contained (own hooks + .r2o-* CSS). Phone layout = .r2o-phone + @container r2o (max-width: 700px).

import { useCallback, useId, useState, type ReactNode } from "react";
import {
  CANADA_PROVINCES,
  GOAL_QUESTIONS,
  GRADES,
  REQUIRED_COPY,
  SAMPLE_FACTS,
  SAMPLE_FRACTION_QUESTION as FQ,
  SAMPLE_REMAINDER_QUESTION as RQ,
  US_STATES,
  type PrototypeProps,
  type VariantDefinition,
} from "../types";
import "./r2-opus.css";

type Nav = PrototypeProps["onNavigate"];
type Kind = "fraction" | "remainder";
type PadKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "." | "-" | "del";

const PAD_KEYS: readonly PadKey[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", ".", "-", "del"];
const KEY_AREA: Record<string, string> = { ".": "kdot", "-": "kneg", del: "kdel" };
const KEY_LABEL: Record<string, string> = { "-": "−", del: "⌫" };
const KEY_ARIA: Record<string, string> = { ".": "Decimal point", "-": "Minus sign", del: "Delete" };
const FRAC_KEYS = ["num", "den"] as const;
const REM_KEYS = ["q", "r"] as const;
const SLOT_NAME: Record<string, string> = { num: "top number", den: "bottom number", q: "quotient", r: "remainder" };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const showValue = (v: string) => v.replace("-", "−");

/* ---------------- behaviour ---------------- */

function applyKey(value: string, key: PadKey, max = 4): string {
  if (key === "del") return value.slice(0, -1);
  if (key === "-") return value.startsWith("-") ? value.slice(1) : `-${value}`;
  if (key === ".") return value.includes(".") ? value : `${value === "" || value === "-" ? `${value}0` : value}.`;
  return value.replace(/[-.]/g, "").length >= max ? value : value + key;
}

/** Physical keyboard (← → stay with the prototype shell). Acts when focus is inside this screen, or on the page body when only one r2o pad is mounted. */
function useKeys(press: (k: PadKey) => void, submit: () => void, move?: (dir: 1 | -1) => void) {
  return useCallback(
    (node: HTMLElement | null) => {
      if (!node) return;
      const onKey = (e: KeyboardEvent) => {
        const active = document.activeElement;
        const idle = !active || active === document.body;
        if (!(active && node.contains(active)) && !(idle && document.querySelectorAll("[data-r2o-keys]").length === 1)) return;
        const t = e.target as HTMLElement;
        if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
        if (/^[0-9]$/.test(e.key)) press(e.key as PadKey);
        else if (e.key === "." || e.key === ",") press(".");
        else if (e.key === "-") press("-");
        else if (e.key === "Backspace") press("del");
        else if (move && (e.key === "ArrowDown" || e.key === "/")) move(1);
        else if (move && e.key === "ArrowUp") move(-1);
        else if (e.key === "Enter" && (idle || t === node || "r2oSlot" in t.dataset)) submit();
        else return;
        e.preventDefault();
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    },
    [press, submit, move]
  );
}

/** Focus and values live in one state object, so a fast "/" then digit never lands in the old slot. */
function useSlots(keys: readonly string[]) {
  const [st, setSt] = useState<{ focus: string; values: Record<string, string> }>({ focus: keys[0], values: {} });
  const press = useCallback(
    (k: PadKey) => setSt((s) => ({ ...s, values: { ...s.values, [s.focus]: applyKey(s.values[s.focus] ?? "", k) } })),
    []
  );
  const move = useCallback(
    (dir: 1 | -1) => setSt((s) => ({ ...s, focus: keys[(keys.indexOf(s.focus) + dir + keys.length) % keys.length] })),
    [keys]
  );
  const setFocus = useCallback((focus: string) => setSt((s) => (s.focus === focus ? s : { ...s, focus })), []);
  const filled = keys.every((k) => (st.values[k] ?? "").replace("-", "") !== "");
  return { values: st.values, focus: st.focus, setFocus, press, move, filled };
}

/** Gentle 2-minute warm-up clock, shown from 1:42. A ref callback owns the interval (no effect). */
function useCountdown(start = 102) {
  const [left, setLeft] = useState(start);
  const ref = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const id = window.setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(id);
  }, []);
  const clock = { left, fraction: left / 120, label: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` };
  return [clock, ref] as const;
}

function useFacts() {
  const [clock, clockRef] = useCountdown();
  const [index, setIndex] = useState(0);
  const [value, setValue] = useState("");
  const [finished, setFinished] = useState(false);
  const press = useCallback((k: PadKey) => setValue((v) => applyKey(v, k, 3)), []);
  const submit = useCallback(() => {
    if (!value.replace("-", "")) return;
    setValue("");
    if (index + 1 >= SAMPLE_FACTS.length) setFinished(true);
    else setIndex(index + 1);
  }, [index, value]);
  const facts = { clock, fact: SAMPLE_FACTS[index], index, value, press, submit, over: finished || clock.left === 0 };
  return [facts, clockRef] as const;
}

function useQuestion(kind: Kind, onNavigate: Nav) {
  const fraction = kind === "fraction";
  const s = useSlots(fraction ? FRAC_KEYS : REM_KEYS);
  const submit = useCallback(() => {
    if (s.filled) onNavigate(fraction ? "question-remainder" : "end-email");
  }, [s.filled, fraction, onNavigate]);
  const slot = (k: string) => (
    <Slot key={k} name={SLOT_NAME[k]} value={s.values[k] ?? ""} active={s.focus === k} onPick={() => s.setFocus(k)} />
  );
  const expr = fraction ? (
    <>
      <Frac num={FQ.leftNum} den={FQ.leftDen} />
      <span className="r2o-op">{FQ.operator}</span>
      <Frac num={FQ.rightNum} den={FQ.rightDen} />
      <span className="r2o-op">=</span>
      <span className="r2o-frac r2o-frac-in" data-part="fraction-input">
        {slot("num")}
        <i className="r2o-bar" aria-hidden="true" />
        {slot("den")}
      </span>
    </>
  ) : (
    <>
      <span>{RQ.expression}</span>
      <span className="r2o-rem" data-part="remainder-input">
        {slot("q")}
        <span className="r2o-rem-r">R</span>
        {slot("r")}
      </span>
    </>
  );
  return { meta: fraction ? FQ : RQ, expr, hint: SLOT_NAME[s.focus], press: s.press, move: s.move, submit, canSubmit: s.filled };
}

function useEndFlow() {
  const [step, setStep] = useState<"celebrate" | "email" | "code">("celebrate");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  return { step, setStep, email, setEmail, emailOk: EMAIL_RE.test(email.trim()), code, setCode };
}

function useGoals() {
  const [country, setCountryRaw] = useState<"Canada" | "United States">("Canada");
  const [region, setRegion] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);
  const answered = GOAL_QUESTIONS.filter((q) => answers[q.id]).length + (region ? 1 : 0);
  return {
    country,
    setCountry: (c: "Canada" | "United States") => {
      setCountryRaw(c);
      setRegion("");
    },
    regionWord: country === "Canada" ? "Province" : "State",
    regions: (country === "Canada" ? CANADA_PROVINCES : US_STATES) as readonly string[],
    region,
    setRegion,
    answers,
    setAnswer: (id: string, o: string) => setAnswers((a) => ({ ...a, [id]: o })),
    answered,
    complete: answered === GOAL_QUESTIONS.length + 1,
    done,
    setDone,
  };
}

/* ---------------- primitives ---------------- */

const Mark = () => (
  <span className="r2o-mark">
    <b aria-hidden="true" />
    Unica Learning
  </span>
);

const Eyebrow = ({ children }: { children: ReactNode }) => <span className="r2o-eyebrow">{children}</span>;

const Frac = ({ num, den }: { num: string; den: string }) => (
  <span className="r2o-frac" aria-label={`${num} over ${den}`}>
    <span>{num}</span>
    <i className="r2o-bar" aria-hidden="true" />
    <span>{den}</span>
  </span>
);

function Slot({ name, value, active, onPick }: { name: string; value: string; active: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      data-r2o-slot=""
      className={`r2o-slot${active ? " is-on" : ""}`}
      aria-label={`${name}${value ? `: ${showValue(value)}` : ", empty"}`}
      aria-pressed={active}
      onClick={onPick}
      onFocus={onPick}
    >
      {showValue(value)}
      {active && <i className="r2o-caret" aria-hidden="true" />}
    </button>
  );
}

const FactSlot = ({ value }: { value: string }) => (
  <span className="r2o-slot is-on" role="status" aria-label={value ? `Your answer: ${showValue(value)}` : "Answer, empty"}>
    {showValue(value)}
    <i className="r2o-caret" aria-hidden="true" />
  </span>
);

const SlotHint = ({ hint }: { hint: string }) => (
  <p className="r2o-hint" aria-live="polite">
    <i aria-hidden="true" />
    <span>
      Now typing the <b>{hint}</b>
      <span className="r2o-desk-only">. Press ↑ or ↓ to switch boxes.</span>
    </span>
  </p>
);

function Pad({ look, press, submit, canSubmit }: { look: "split" | "dock"; press: (k: PadKey) => void; submit: () => void; canSubmit: boolean }) {
  return (
    <div className={`r2o-pad r2o-pad-${look}`} data-part="answer-pad" role="group" aria-label="Answer pad">
      {PAD_KEYS.map((k) => (
        <button key={k} type="button" data-r2o-key="" className={`r2o-key r2o-${KEY_AREA[k] ?? `k${k}`}`} aria-label={KEY_ARIA[k]} onClick={() => press(k)}>
          {KEY_LABEL[k] ?? k}
        </button>
      ))}
      <button type="button" className="r2o-submit" disabled={!canSubmit} onClick={submit}>
        Submit <span aria-hidden="true">→</span>
      </button>
    </div>
  );
}

function FinishLater() {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  return (
    <div className="r2o-later" data-part="finish-later" onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}>
      <button type="button" className="r2o-link" aria-expanded={open} aria-controls={`${id}-pop`} onClick={() => setOpen((o) => !o)}>
        {REQUIRED_COPY.finishLater}
      </button>
      {open && (
        <div id={`${id}-pop`} className="r2o-pop" role="dialog" aria-label="Finish later">
          {sent ? (
            <p className="r2o-pop-sent" role="status">
              <i aria-hidden="true" />
              Link sent to {email.trim()}. It opens the test where you stopped.
            </p>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (EMAIL_RE.test(email.trim())) setSent(true);
              }}
            >
              <label className="r2o-pop-label" htmlFor={`${id}-email`}>
                We email a parent a link. Every answer so far stays saved.
              </label>
              <div className="r2o-pop-row">
                <input
                  id={`${id}-email`}
                  ref={(n) => n?.focus({ preventScroll: true })}
                  className="r2o-input r2o-input-sm"
                  type="email"
                  placeholder="Parent email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <button type="submit" className="r2o-btn r2o-btn-sm" disabled={!EMAIL_RE.test(email.trim())}>
                  Send link
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

function CodeCells({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="r2o-code" data-part="verify-code">
      <span className="r2o-sr">6-digit code</span>
      <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))} />
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} className={i === value.length ? "is-next" : ""} aria-hidden="true">
          {value[i] ?? ""}
        </span>
      ))}
    </label>
  );
}

const CheckDisc = () => <span className="r2o-check" aria-hidden="true" />;

const ReportReady = ({ childName }: { childName: string }) => (
  <div className="r2o-done" role="status" data-part="report-ready">
    <CheckDisc />
    <div>
      <strong>Placement report ready</strong>
      <span>{childName ? `${childName}'s` : "Your child's"} report is in your inbox.</span>
    </div>
  </div>
);

function EmailStep({ flow, childName, cls }: { flow: ReturnType<typeof useEndFlow>; childName: string; cls: string }) {
  const id = useId();
  return (
    <form
      className={cls}
      data-part="parent-email"
      onSubmit={(e) => {
        e.preventDefault();
        if (flow.emailOk) flow.setStep("code");
      }}
    >
      <Eyebrow>For parents · Step 1 of 2</Eyebrow>
      <label className="r2o-ask" htmlFor={id}>
        Where should we send {childName ? `${childName}'s` : "the"} report?
      </label>
      <input id={id} className="r2o-input r2o-input-line" type="email" value={flow.email} onChange={(e) => flow.setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
      <button type="submit" className="r2o-btn r2o-cta" disabled={!flow.emailOk}>
        Send code <span aria-hidden="true">→</span>
      </button>
    </form>
  );
}

function CodeStep({ flow, onNavigate, cls }: { flow: ReturnType<typeof useEndFlow>; onNavigate: Nav; cls: string }) {
  return (
    <div className={cls} data-part="parent-email">
      <Eyebrow>For parents · Step 2 of 2</Eyebrow>
      <p className="r2o-ask">Enter the 6-digit code.</p>
      <p className="r2o-note">We sent it to {flow.email.trim()}.</p>
      <CodeCells value={flow.code} onChange={flow.setCode} />
      <button type="button" className="r2o-btn r2o-cta" disabled={flow.code.length !== 6} onClick={() => onNavigate("region-goals")}>
        Verify and continue <span aria-hidden="true">→</span>
      </button>
      <button type="button" className="r2o-link" onClick={() => flow.setStep("email")}>
        Use a different email
      </button>
    </div>
  );
}

function WarmupDone({ onNavigate, cls }: { onNavigate: Nav; cls: string }) {
  return (
    <div className={cls} role="status">
      <CheckDisc />
      <p className="r2o-ask">Warm-up done.</p>
      <p className="r2o-note">Next come the placement questions. Take your time with each one.</p>
      <button type="button" className="r2o-btn r2o-cta" onClick={() => onNavigate("question-fraction")}>
        Continue <span aria-hidden="true">→</span>
      </button>
    </div>
  );
}

const Band = ({ pct, tone, label }: { pct: number; tone: "accent" | "sky"; label: string }) => (
  <div className={`r2o-band is-${tone}`} data-part="progress-bar" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
    <i style={{ width: `${pct}%` }} />
  </div>
);

const rootClass = (v: string, p: PrototypeProps) => `r2o-root ${v} ${p.viewport === "phone" ? "r2o-phone" : "r2o-desktop"} r2o-s-${p.screen}`;

/* ================= r2-1 Warm Split Studio ================= */

function WarmSplitStudio(p: PrototypeProps) {
  const { screen, onNavigate, childName } = p;
  return (
    <div className={rootClass("r2o1", p)}>
      {screen === "start" && <S1Start {...p} />}
      {screen === "rules" && <S1Rules {...p} />}
      {screen === "facts" && <S1Facts {...p} />}
      {screen === "question-fraction" && <S1Question key="f" kind="fraction" {...p} />}
      {screen === "question-remainder" && <S1Question key="r" kind="remainder" {...p} />}
      {screen === "end-email" && <S1End childName={childName} onNavigate={onNavigate} />}
      {screen === "region-goals" && <S1Region childName={childName} />}
    </div>
  );
}

function S1Top({ step, right, p }: { step: string; right?: ReactNode; p?: PrototypeProps }) {
  return (
    <header className="r2o1-top">
      <Mark />
      <span className="r2o1-step">{step}</span>
      <span className="r2o1-who">{right ?? (p ? `${p.childName.trim() || "Your child"} · Grade ${p.grade}` : null)}</span>
    </header>
  );
}

function S1Split({ left, right, foot, field }: { left: ReactNode; right: ReactNode; foot?: ReactNode; field?: boolean }) {
  return (
    <main className="r2o1-split">
      <section className={`r2o1-left${field ? " r2o-field" : ""}`}>
        <div className="r2o1-left-body">{left}</div>
        {foot && <div className="r2o1-foot">{foot}</div>}
      </section>
      <section className="r2o1-right">{right}</section>
    </main>
  );
}

function S1Start({ childName, onChildNameChange, grade, onGradeChange, onNavigate }: PrototypeProps) {
  const id = useId();
  return (
    <>
      <S1Top step="Placement test" />
      <S1Split
        field
        left={
          <div className="r2o1-hero">
            <Eyebrow>Placement test</Eyebrow>
            <h1>Let&apos;s find the right place to start.</h1>
            <p>Your child answers math questions on their own. We use the answers to choose their starting level.</p>
            <ol className="r2o1-steps">
              <li><span>01</span>A quick facts warm-up</li>
              <li><span>02</span>Questions that adjust as they go</li>
              <li><span>03</span>A placement report for you</li>
            </ol>
          </div>
        }
        right={
          <form
            className="r2o1-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (childName.trim()) onNavigate("rules");
            }}
          >
            <label className="r2o-field-row" htmlFor={id}>
              <span className="r2o-label">Child&apos;s first name</span>
              <input id={id} className="r2o-input" value={childName} onChange={(e) => onChildNameChange(e.target.value)} placeholder="First name" autoComplete="off" />
            </label>
            <fieldset className="r2o-fieldset" data-part="grade-picker">
              <legend className="r2o-label">Grade this school year</legend>
              <div className="r2o1-grades">
                {GRADES.map((g) => (
                  <button key={g} type="button" className="r2o1-grade" aria-pressed={grade === g} aria-label={`Grade ${g}`} onClick={() => onGradeChange(g)}>
                    {g}
                  </button>
                ))}
              </div>
            </fieldset>
            <p className="r2o-device">
              <svg viewBox="0 0 22 18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <rect x="3.5" y="2" width="15" height="10" rx="1.5" />
                <path d="M1 15.5h20" strokeLinecap="round" />
              </svg>
              {REQUIRED_COPY.deviceNote}
            </p>
            <button type="submit" className="r2o-btn r2o-cta" disabled={!childName.trim()}>
              Start <span aria-hidden="true">→</span>
            </button>
          </form>
        }
      />
    </>
  );
}

function S1Rules(p: PrototypeProps) {
  return (
    <>
      <S1Top step="Rules" p={p} />
      <S1Split
        left={
          <div className="r2o1-hero">
            <Eyebrow>Before you start</Eyebrow>
            <h1>Two things to know.</h1>
          </div>
        }
        right={
          <div className="r2o1-rules">
            <ol className="r2o1-rules-card" data-part="rules-card">
              <li><span>01</span><p>{REQUIRED_COPY.rulesMain}</p></li>
              <li><span>02</span><p>{REQUIRED_COPY.rulesScrapPaper}</p></li>
            </ol>
            <button type="button" className="r2o-btn r2o-cta" onClick={() => p.onNavigate("facts")}>
              I understand <span aria-hidden="true">→</span>
            </button>
          </div>
        }
      />
    </>
  );
}

function S1PadCol({ children }: { children: ReactNode }) {
  return (
    <div className="r2o1-padcol">
      <div className="r2o1-padhead">
        <span>Answer pad</span>
        <span>Keyboard works too</span>
      </div>
      {children}
    </div>
  );
}

function S1Facts({ onNavigate }: PrototypeProps) {
  const [f, clockRef] = useFacts();
  const keysRef = useKeys(f.press, f.submit);
  return (
    <div className="r2o-keys" ref={f.over ? undefined : keysRef} data-r2o-keys={f.over ? undefined : ""} tabIndex={-1}>
      <S1Top step="Warm-up" right={<span ref={clockRef} className="r2o-clock" data-part="timer">{f.clock.label}</span>} />
      <Band pct={f.clock.fraction * 100} tone="sky" label={`Warm-up time left ${f.clock.label}`} />
      {f.over ? (
        <S1Split left={<WarmupDone onNavigate={onNavigate} cls="r2o1-q r2o1-done" />} right={null} />
      ) : (
        <S1Split
          left={
            <div className="r2o1-q">
              <Eyebrow>Quick facts</Eyebrow>
              <p className="r2o-prompt">Answer as many as you can. Steady is better than fast.</p>
              <div className="r2o-expr r2o1-expr r2o-fact" key={f.index} data-part="fact-prompt">
                <span>{f.fact.prompt}</span>
                <span className="r2o-op">=</span>
                <FactSlot value={f.value} />
              </div>
              <div className="r2o-dots" aria-label={`Fact ${f.index + 1} of ${SAMPLE_FACTS.length}`}>
                {SAMPLE_FACTS.map((x, i) => <i key={x.prompt} className={i < f.index ? "is-done" : i === f.index ? "is-now" : ""} />)}
              </div>
            </div>
          }
          right={<S1PadCol><Pad look="split" press={f.press} submit={f.submit} canSubmit={f.value.replace("-", "") !== ""} /></S1PadCol>}
        />
      )}
    </div>
  );
}

function S1Question({ kind, onNavigate }: PrototypeProps & { kind: Kind }) {
  const q = useQuestion(kind, onNavigate);
  const keysRef = useKeys(q.press, q.submit, q.move);
  return (
    <div className="r2o-keys" ref={keysRef} data-r2o-keys="" tabIndex={-1}>
      <S1Top step="Questions" right={<span className="r2o-left-label">{q.meta.progressLabel}</span>} />
      <Band pct={q.meta.progressPercent} tone="accent" label={q.meta.progressLabel} />
      <S1Split
        left={
          <div className="r2o1-q">
            <Eyebrow>{q.meta.eyebrow}</Eyebrow>
            <p className="r2o-prompt">{q.meta.prompt}</p>
            <div className="r2o-expr r2o1-expr">{q.expr}</div>
            <SlotHint hint={q.hint} />
          </div>
        }
        foot={<FinishLater />}
        right={<S1PadCol><Pad look="split" press={q.press} submit={q.submit} canSubmit={q.canSubmit} /></S1PadCol>}
      />
    </div>
  );
}

function S1End({ childName, onNavigate }: { childName: string; onNavigate: Nav }) {
  const flow = useEndFlow();
  return (
    <>
      <S1Top step="Finish" right={childName ? `${childName} · All answers saved` : "All answers saved"} />
      <S1Split
        field
        left={
          <div className="r2o1-hero r2o1-cheer" data-part="celebration">
            <CheckDisc />
            <h1>{REQUIRED_COPY.endHeading}</h1>
            <p>Great work, {childName || "friend"}. Every answer is saved.</p>
          </div>
        }
        right={
          <div className="r2o1-form r2o-enter" key={flow.step}>
            {flow.step === "celebrate" && (
              <div className="r2o1-form" data-part="parent-email">
                <Eyebrow>Next</Eyebrow>
                <p className="r2o-ask">Ask a parent to finish the last two steps.</p>
                <button type="button" className="r2o-btn r2o-cta" onClick={() => flow.setStep("email")}>
                  I&apos;m the parent <span aria-hidden="true">→</span>
                </button>
              </div>
            )}
            {flow.step === "email" && <EmailStep flow={flow} childName={childName} cls="r2o1-form" />}
            {flow.step === "code" && <CodeStep flow={flow} onNavigate={onNavigate} cls="r2o1-form" />}
          </div>
        }
      />
    </>
  );
}

function S1Region({ childName }: { childName: string }) {
  const g = useGoals();
  const id = useId();
  return (
    <>
      <S1Top step="For parents" right={`${g.answered} of 4 answered`} />
      <S1Split
        left={
          <div className="r2o1-hero r2o1-region">
            <Eyebrow>Almost done</Eyebrow>
            <h1>A few questions about {childName || "your child"}.</h1>
            <p>Your answers set the pace of the plan.</p>
            <div className="r2o-field-row" data-part="country-toggle">
              <span className="r2o-label">Country</span>
              <div className="r2o-toggle">
                {(["Canada", "United States"] as const).map((c) => (
                  <button key={c} type="button" aria-pressed={g.country === c} onClick={() => g.setCountry(c)}>{c}</button>
                ))}
              </div>
            </div>
            <label className="r2o-field-row" htmlFor={id} data-part="region-select">
              <span className="r2o-label">{g.regionWord}</span>
              <select id={id} className="r2o-input r2o-select" value={g.region} onChange={(e) => g.setRegion(e.target.value)}>
                <option value="">Choose a {g.regionWord.toLowerCase()}</option>
                {g.regions.map((r) => <option key={r}>{r}</option>)}
              </select>
            </label>
          </div>
        }
        right={
          <div className="r2o1-goals" data-part="goal-questions">
            {GOAL_QUESTIONS.map((q, qi) => (
              <fieldset key={q.id} className="r2o1-goal">
                <legend><span>{String(qi + 1).padStart(2, "0")}</span>{q.question}</legend>
                <div className="r2o1-opts">
                  {q.options.map((o) => (
                    <label key={o} className="r2o1-opt">
                      <input type="radio" name={`${id}-${q.id}`} checked={g.answers[q.id] === o} onChange={() => g.setAnswer(q.id, o)} />
                      <span>{o}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            {g.done ? (
              <ReportReady childName={childName} />
            ) : (
              <button type="button" className="r2o-btn r2o-cta" disabled={!g.complete} onClick={() => g.setDone(true)}>
                See placement report <span aria-hidden="true">→</span>
              </button>
            )}
          </div>
        }
      />
    </>
  );
}

/* ================= r2-3 Quiet Spotlight ================= */

function QuietSpotlight(p: PrototypeProps) {
  const { screen, onNavigate, childName } = p;
  return (
    <div className={rootClass("r2o3", p)}>
      {screen === "start" && <S3Start {...p} />}
      {screen === "rules" && <S3Rules {...p} />}
      {screen === "facts" && <S3Facts {...p} />}
      {screen === "question-fraction" && <S3Question key="f" kind="fraction" {...p} />}
      {screen === "question-remainder" && <S3Question key="r" kind="remainder" {...p} />}
      {screen === "end-email" && <S3End childName={childName} onNavigate={onNavigate} />}
      {screen === "region-goals" && <S3Region childName={childName} />}
    </div>
  );
}

function S3Top({ center, right }: { center?: ReactNode; right?: ReactNode }) {
  return (
    <header className="r2o3-top">
      <Mark />
      <div className="r2o3-center">{center}</div>
      <div className="r2o3-right">{right}</div>
    </header>
  );
}

function S3Start({ childName, onChildNameChange, grade, onGradeChange, onNavigate }: PrototypeProps) {
  const lo = GRADES[0];
  const hi = GRADES[GRADES.length - 1];
  return (
    <>
      <S3Top />
      <main className="r2o3-stage r2o-enter">
        <Eyebrow>Placement test</Eyebrow>
        <p className="r2o3-sentence">
          <input className="r2o3-name" aria-label="Child's first name" value={childName} size={Math.max(childName.length, 6)} onChange={(e) => onChildNameChange(e.target.value)} placeholder="Name" autoComplete="off" />{" "}
          is in{" "}
          <span className="r2o3-stepper" data-part="grade-stepper">
            <button type="button" aria-label="Lower grade" disabled={grade <= lo} onClick={() => onGradeChange(grade - 1)}>−</button>
            <span aria-live="polite">Grade {grade}</span>
            <button type="button" aria-label="Higher grade" disabled={grade >= hi} onClick={() => onGradeChange(grade + 1)}>+</button>
          </span>
          .
        </p>
        <div className="r2o3-ticks" role="group" aria-label="Grade" data-part="grade-picker">
          {GRADES.map((g) => (
            <button key={g} type="button" aria-pressed={g === grade} aria-label={`Grade ${g}`} onClick={() => onGradeChange(g)}>{g}</button>
          ))}
        </div>
        <button type="button" className="r2o-btn r2o-cta r2o3-cta" disabled={!childName.trim()} onClick={() => onNavigate("rules")}>
          Start <span aria-hidden="true">→</span>
        </button>
        <p className="r2o-note">{REQUIRED_COPY.deviceNote}</p>
      </main>
    </>
  );
}

function S3Rules({ onNavigate }: PrototypeProps) {
  return (
    <>
      <S3Top />
      <main className="r2o3-stage r2o-enter">
        <Eyebrow>Before you start</Eyebrow>
        <div className="r2o3-rules" data-part="rules-card">
          <p className="r2o3-rule-main">{REQUIRED_COPY.rulesMain}</p>
          <p className="r2o3-rule-sub"><mark>{REQUIRED_COPY.rulesScrapPaper}</mark></p>
        </div>
        <button type="button" className="r2o-btn r2o-cta r2o3-cta" onClick={() => onNavigate("facts")}>
          I understand <span aria-hidden="true">→</span>
        </button>
      </main>
    </>
  );
}

function Ring({ fraction }: { fraction: number }) {
  const c = 2 * Math.PI * 8;
  return (
    <svg className="r2o3-ring" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
      <circle cx="10" cy="10" r="8" />
      <circle cx="10" cy="10" r="8" className="is-fill" strokeDasharray={c} strokeDashoffset={c * (1 - fraction)} />
    </svg>
  );
}

function S3Under({ children }: { children?: ReactNode }) {
  return (
    <div className="r2o3-under">
      {children}
      <span className="r2o-kbd r2o-desk-only">You can type on a keyboard too.</span>
    </div>
  );
}

function S3Facts({ onNavigate }: PrototypeProps) {
  const [f, clockRef] = useFacts();
  const keysRef = useKeys(f.press, f.submit);
  return (
    <div className="r2o-keys r2o3-frame" ref={f.over ? undefined : keysRef} data-r2o-keys={f.over ? undefined : ""} tabIndex={-1}>
      <Band pct={f.clock.fraction * 100} tone="sky" label={`Warm-up time left ${f.clock.label}`} />
      <S3Top
        center={
          <span ref={clockRef} className="r2o3-pill" data-part="timer">
            <Ring fraction={f.clock.fraction} />
            Warm-up · {f.clock.label}
          </span>
        }
      />
      <main className="r2o3-stage">
        {f.over ? (
          <WarmupDone onNavigate={onNavigate} cls="r2o3-ask" />
        ) : (
          <>
            <Eyebrow>Quick facts</Eyebrow>
            <p className="r2o-prompt">Answer as many as you can. Steady is better than fast.</p>
            <div className="r2o-expr r2o3-expr r2o-fact" key={f.index} data-part="fact-prompt">
              <span>{f.fact.prompt}</span>
              <span className="r2o-op">=</span>
              <FactSlot value={f.value} />
            </div>
            <div className="r2o-dots" aria-label={`Fact ${f.index + 1} of ${SAMPLE_FACTS.length}`}>
              {SAMPLE_FACTS.map((x, i) => <i key={x.prompt} className={i < f.index ? "is-done" : i === f.index ? "is-now" : ""} />)}
            </div>
          </>
        )}
      </main>
      {!f.over && <Pad look="dock" press={f.press} submit={f.submit} canSubmit={f.value.replace("-", "") !== ""} />}
      <S3Under />
    </div>
  );
}

function S3Question({ kind, onNavigate }: PrototypeProps & { kind: Kind }) {
  const q = useQuestion(kind, onNavigate);
  const keysRef = useKeys(q.press, q.submit, q.move);
  return (
    <div className="r2o-keys r2o3-frame" ref={keysRef} data-r2o-keys="" tabIndex={-1}>
      <Band pct={q.meta.progressPercent} tone="accent" label={q.meta.progressLabel} />
      <S3Top center={<span className="r2o3-pill"><i className="r2o3-pill-dot" aria-hidden="true" />{q.meta.progressLabel}</span>} />
      <main className="r2o3-stage">
        <Eyebrow>{q.meta.eyebrow}</Eyebrow>
        <p className="r2o-prompt">{q.meta.prompt}</p>
        <div className="r2o-expr r2o3-expr">{q.expr}</div>
        <SlotHint hint={q.hint} />
      </main>
      <Pad look="dock" press={q.press} submit={q.submit} canSubmit={q.canSubmit} />
      <S3Under>
        <FinishLater />
      </S3Under>
    </div>
  );
}

function S3End({ childName, onNavigate }: { childName: string; onNavigate: Nav }) {
  const flow = useEndFlow();
  return (
    <>
      <S3Top />
      <main className="r2o3-stage r2o-enter" key={flow.step}>
        {flow.step === "celebrate" && (
          <div className="r2o3-glow r2o-field" data-part="celebration">
            <CheckDisc />
            <h1>{REQUIRED_COPY.endHeading}</h1>
            <p>Great work, {childName || "friend"}. Every answer is saved.</p>
            <button type="button" className="r2o-btn" onClick={() => flow.setStep("email")}>
              Hand this to a parent <span aria-hidden="true">→</span>
            </button>
          </div>
        )}
        {flow.step === "email" && <EmailStep flow={flow} childName={childName} cls="r2o3-ask" />}
        {flow.step === "code" && <CodeStep flow={flow} onNavigate={onNavigate} cls="r2o3-ask" />}
      </main>
    </>
  );
}

function S3Region({ childName }: { childName: string }) {
  const g = useGoals();
  const id = useId();
  const [step, setStep] = useState(0);
  const total = GOAL_QUESTIONS.length + 1;
  const q = step > 0 && step < total ? GOAL_QUESTIONS[step - 1] : null;
  const pick = (qid: string, o: string) => {
    g.setAnswer(qid, o);
    window.setTimeout(() => setStep((s) => Math.min(s + 1, total)), 280);
  };
  return (
    <>
      <S3Top
        center={
          <span className="r2o3-segs" role="img" aria-label={`Question ${Math.min(step + 1, total)} of ${total}`}>
            {Array.from({ length: total }, (_, i) => <i key={i} className={i === step ? "is-now" : i < step ? "is-done" : ""} />)}
          </span>
        }
      />
      <main className="r2o3-stage r2o-enter" key={step}>
        {step === 0 && (
          <div className="r2o3-ask" data-part="region-select">
            <Eyebrow>For parents · 1 of {total}</Eyebrow>
            <p className="r2o-ask">Where do you live?</p>
            <div className="r2o-toggle" data-part="country-toggle">
              {(["Canada", "United States"] as const).map((c) => (
                <button key={c} type="button" aria-pressed={g.country === c} onClick={() => g.setCountry(c)}>{c}</button>
              ))}
            </div>
            <label className="r2o3-select" htmlFor={id}>
              <span className="r2o-sr">{g.regionWord}</span>
              <select id={id} className="r2o-input r2o-select" value={g.region} onChange={(e) => g.setRegion(e.target.value)}>
                <option value="">Choose a {g.regionWord.toLowerCase()}</option>
                {g.regions.map((r) => <option key={r}>{r}</option>)}
              </select>
            </label>
            <button type="button" className="r2o-btn r2o-cta r2o3-cta" disabled={!g.region} onClick={() => setStep(1)}>
              Next <span aria-hidden="true">→</span>
            </button>
          </div>
        )}
        {q && (
          <div className="r2o3-ask" data-part="goal-question">
            <Eyebrow>For parents · {step + 1} of {total}</Eyebrow>
            <p className="r2o-ask">{q.question}</p>
            <div className="r2o3-cards" role="radiogroup" aria-label={q.question}>
              {q.options.map((o) => (
                <button key={o} type="button" role="radio" aria-checked={g.answers[q.id] === o} onClick={() => pick(q.id, o)}>{o}</button>
              ))}
            </div>
          </div>
        )}
        {step === total && (
          <div className="r2o3-ask" data-part="goals-finish">
            {g.done ? (
              <ReportReady childName={childName} />
            ) : (
              <>
                <Eyebrow>All set</Eyebrow>
                <p className="r2o-ask">Thank you. {childName ? `${childName}'s` : "Your"} placement report is ready.</p>
                <button type="button" className="r2o-btn r2o-cta r2o3-cta" disabled={!g.complete} onClick={() => g.setDone(true)}>
                  See placement report <span aria-hidden="true">→</span>
                </button>
              </>
            )}
          </div>
        )}
      </main>
    </>
  );
}

export const R2_OPUS_VARIANTS: readonly VariantDefinition[] = [
  {
    id: "r2-1",
    model: "Opus 5.5 High",
    shortLabel: "R2 · 1",
    name: "Warm Split Studio",
    summary:
      "56/44 desk: calm math on a warm left pane, a 3-column phone-order pad on crisp white, a hairline tangerine band with a mono count. Start and End sit on a contained grainy field. Phone docks a 4-column pad.",
    Component: WarmSplitStudio,
  },
  {
    id: "r2-3",
    model: "Opus 5.5 High",
    shortLabel: "R2 · 3",
    name: "Quiet Spotlight",
    summary:
      "One open white canvas: huge centred math, a top hairline with a centred mono pill, and a one-row 1–0 dock with Submit. Sentence Start, one-statement Rules, ring warm-up clock, parent questions one at a time.",
    Component: QuietSpotlight,
  },
];
