"use client";

// UNI-320 Round 2 (Opus): two refined hybrids of the placement test v2 flow.
// r2-1 "Warm Split Studio" = opus-1 Calm Desk + neon-1 Notebook Spread: 56/44 split, hairline band, 3-col pad.
// r2-3 "Quiet Spotlight"   = opus-3 Spotlight + neon-2 Quiet Stage: open white canvas, one-row bottom dock.
// Self-contained (own hooks + .r4o-* CSS). Phone layout = .r4o-phone + @container r4o (max-width: 700px).

import { useCallback, useId, useRef, useState, type ReactNode } from "react";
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
} from "../types";
import "./r4-spotlight.css";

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

/** Physical keyboard. Any arrow key switches boxes on a two-box question (the shell skips arrows then). Acts when focus is inside this screen, or on the page body when only one r4o pad is mounted. */
function useKeys(press: (k: PadKey) => void, submit: () => void, move?: (dir: 1 | -1) => void) {
  return useCallback(
    (node: HTMLElement | null) => {
      if (!node) return;
      const onKey = (e: KeyboardEvent) => {
        const active = document.activeElement;
        const idle = !active || active === document.body;
        if (!(active && node.contains(active)) && !(idle && document.querySelectorAll("[data-r4o-keys]").length === 1)) return;
        const t = e.target as HTMLElement;
        if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
        if (/^[0-9]$/.test(e.key)) press(e.key as PadKey);
        else if (e.key === "." || e.key === ",") press(".");
        else if (e.key === "-") press("-");
        else if (e.key === "Backspace") press("del");
        else if (move && (e.key === "ArrowDown" || e.key === "ArrowRight" || e.key === "/")) move(1);
        else if (move && (e.key === "ArrowUp" || e.key === "ArrowLeft")) move(-1);
        else if (e.key === "Enter" && (idle || t === node || "r4oSlot" in t.dataset)) submit();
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
  const stopped = useRef(false);
  const ref = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const id = window.setInterval(() => setLeft((s) => (stopped.current ? s : Math.max(0, s - 1))), 1000);
    return () => window.clearInterval(id);
  }, []);
  const stop = useCallback(() => { stopped.current = true; }, []);
  const clock = { left, fraction: left / 120, label: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` };
  return [clock, ref, stop] as const;
}

function useFacts() {
  const [clock, clockRef, stopClock] = useCountdown();
  const [index, setIndex] = useState(0);
  const [value, setValue] = useState("");
  const [finished, setFinished] = useState(false);
  const press = useCallback((k: PadKey) => setValue((v) => applyKey(v, k, 3)), []);
  const submit = useCallback(() => {
    if (!value.replace("-", "")) return;
    setValue("");
    if (index + 1 >= SAMPLE_FACTS.length) {
      stopClock(); // the warm-up is over: the timer stops where it is
      setFinished(true);
    } else setIndex(index + 1);
  }, [index, value, stopClock]);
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
      <span className="r4o-op">{FQ.operator}</span>
      <Frac num={FQ.rightNum} den={FQ.rightDen} />
      <span className="r4o-op">=</span>
      <span className="r4o-frac r4o-frac-in" data-part="fraction-input">
        {slot("num")}
        <i className="r4o-bar" aria-hidden="true" />
        {slot("den")}
      </span>
    </>
  ) : (
    <>
      <span>{RQ.expression}</span>
      <span className="r4o-rem" data-part="remainder-input">
        {slot("q")}
        <span className="r4o-rem-r">R</span>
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
  <span className="r4o-mark">
    <b aria-hidden="true" />
    Unica Learning
  </span>
);

const Eyebrow = ({ children }: { children: ReactNode }) => <span className="r4o-eyebrow">{children}</span>;

const Frac = ({ num, den }: { num: string; den: string }) => (
  <span className="r4o-frac" aria-label={`${num} over ${den}`}>
    <span>{num}</span>
    <i className="r4o-bar" aria-hidden="true" />
    <span>{den}</span>
  </span>
);

function Slot({ name, value, active, onPick }: { name: string; value: string; active: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      data-r4o-slot=""
      className={`r4o-slot${active ? " is-on" : ""}`}
      aria-label={`${name}${value ? `: ${showValue(value)}` : ", empty"}`}
      aria-pressed={active}
      onClick={onPick}
      onFocus={onPick}
    >
      {showValue(value)}
      {active && <i className="r4o-caret" aria-hidden="true" />}
    </button>
  );
}

const FactSlot = ({ value }: { value: string }) => (
  <span className="r4o-slot is-on" role="status" aria-label={value ? `Your answer: ${showValue(value)}` : "Answer, empty"}>
    {showValue(value)}
    <i className="r4o-caret" aria-hidden="true" />
  </span>
);

// The box hint shows on the first few two-box questions only, so later screens stay clean (Cedric, 2026-12-04).
// In the prototype the fraction sample stands for the first two-box question and the remainder sample for a later one.
// Screen readers still hear it on every question.
const BOX_HINT_ON: Readonly<Record<Kind, boolean>> = { fraction: true, remainder: false };

const SlotHint = ({ hint, visible = true }: { hint: string; visible?: boolean }) => (
  <p className={visible ? "r4o-hint" : "r4o-sr"} aria-live="polite">
    <i aria-hidden="true" />
    <span>
      Now typing the <b>{hint}</b>
      <span className="r4o-desk-only">. Press any arrow key to switch boxes.</span>
    </span>
  </p>
);

function Pad({ look, press, submit, canSubmit, leaving = false, onLeft }: { look: "split" | "dock"; press: (k: PadKey) => void; submit: () => void; canSubmit: boolean; leaving?: boolean; onLeft?: () => void }) {
  return (
    <div
      className={`r4o-pad r4o-pad-${look}${leaving ? " is-leaving" : ""}`}
      data-part="answer-pad"
      role="group"
      aria-label="Answer pad"
      inert={leaving}
      onAnimationEnd={(e) => { if (leaving && e.target === e.currentTarget) onLeft?.(); }}
    >
      {PAD_KEYS.map((k) => (
        <button key={k} type="button" data-r4o-key="" className={`r4o-key r4o-${KEY_AREA[k] ?? `k${k}`}`} aria-label={KEY_ARIA[k]} onClick={() => press(k)}>
          {KEY_LABEL[k] ?? k}
        </button>
      ))}
      <button type="button" className="r4o-submit" disabled={!canSubmit} onClick={submit}>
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
    <div className="r4o-later" data-part="finish-later" onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}>
      <button type="button" className="r4o-link" aria-expanded={open} aria-controls={`${id}-pop`} onClick={() => setOpen((o) => !o)}>
        {REQUIRED_COPY.finishLater}
      </button>
      {open && (
        <div id={`${id}-pop`} className="r4o-pop" role="dialog" aria-label="Finish later">
          {sent ? (
            <p className="r4o-pop-sent" role="status">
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
              <label className="r4o-pop-label" htmlFor={`${id}-email`}>
                We email a parent a link. Every answer so far stays saved.
              </label>
              <div className="r4o-pop-row">
                <input
                  id={`${id}-email`}
                  ref={(n) => n?.focus({ preventScroll: true })}
                  className="r4o-input r4o-input-sm"
                  type="email"
                  placeholder="Parent email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <button type="submit" className="r4o-btn r4o-btn-sm" disabled={!EMAIL_RE.test(email.trim())}>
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
    <label className="r4o-code" data-part="verify-code">
      <span className="r4o-sr">6-digit code</span>
      <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))} />
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} className={i === value.length ? "is-next" : ""} aria-hidden="true">
          {value[i] ?? ""}
        </span>
      ))}
    </label>
  );
}

const CheckDisc = () => <span className="r4o-check" aria-hidden="true" />;

const ReportReady = ({ childName }: { childName: string }) => (
  <div className="r4o-done" role="status" data-part="report-ready">
    <CheckDisc />
    <div>
      <strong>Placement report ready</strong>
      <span>{childName ? `${childName}'s` : "Your child's"} report is below. A copy is in your inbox too.</span>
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
      <label className="r4o-ask" htmlFor={id}>
        Where should we send {childName ? `${childName}'s` : "the"} report?
      </label>
      <input id={id} className="r4o-input r4o-input-line" type="email" value={flow.email} onChange={(e) => flow.setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
      <button type="submit" className="r4o-btn r4o-cta" disabled={!flow.emailOk}>
        Send code <span aria-hidden="true">→</span>
      </button>
    </form>
  );
}

function CodeStep({ flow, onNavigate, cls }: { flow: ReturnType<typeof useEndFlow>; onNavigate: Nav; cls: string }) {
  return (
    <div className={cls} data-part="parent-email">
      <Eyebrow>For parents · Step 2 of 2</Eyebrow>
      <p className="r4o-ask">Enter the 6-digit code.</p>
      <p className="r4o-note">We sent it to {flow.email.trim()}.</p>
      <CodeCells value={flow.code} onChange={flow.setCode} />
      <button type="button" className="r4o-btn r4o-cta" disabled={flow.code.length !== 6} onClick={() => onNavigate("region-goals")}>
        Verify and continue <span aria-hidden="true">→</span>
      </button>
      <button type="button" className="r4o-link" onClick={() => flow.setStep("email")}>
        Use a different email
      </button>
    </div>
  );
}

function WarmupDone({ onNavigate, cls }: { onNavigate: Nav; cls: string }) {
  return (
    <div className={cls} role="status">
      <CheckDisc />
      <p className="r4o-ask">Warm-up done.</p>
      <p className="r4o-prompt">Next come the placement questions. Take your time with each one.</p>
      <button type="button" className="r4o-btn r4o-cta" onClick={() => onNavigate("question-fraction")}>
        Continue <span aria-hidden="true">→</span>
      </button>
    </div>
  );
}

const Band = ({ pct, tone, label }: { pct: number; tone: "accent" | "sky"; label: string }) => (
  <div className={`r4o-band is-${tone}`} data-part="progress-bar" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
    <i style={{ width: `${pct}%` }} />
  </div>
);

export const rootClass = (v: string, p: PrototypeProps) => `r4o-root ${v} ${p.viewport === "phone" ? "r4o-phone" : "r4o-desktop"} r4o-s-${p.screen}`;

/* ================= r2-1 Warm Split Studio ================= */

const SEGMENTS = 12;

export type ProgressLook = "a" | "b" | "c" | "d";

function FlagIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 21V4M5 4h11l-2 4 2 4H5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// Four looks for the question progress. "a" is the Round 3 bar (12 segments + pill).
function SegmentedProgress({ percent, label, look = "a" }: { percent: number; label: string; look?: ProgressLook }) {
  const filled = Math.round((percent / 100) * SEGMENTS);
  const aria = { role: "progressbar" as const, "aria-label": label, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": percent };
  const left = label.replace(/^about /, "").replace(/ questions left$/, "");
  if (look === "b") {
    return (
      <div className="r4o-pg r4o-pg-line" data-part="progress-bar">
        <div className="r4o-pg-line-track" {...aria}><i style={{ width: `${percent}%` }} /></div>
        <span className="r4o-pg-text">About {left} to go</span>
      </div>
    );
  }
  if (look === "c") {
    return (
      <div className="r4o-pg r4o-pg-dots" data-part="progress-bar">
        <div className="r4o-pg-dots-row" {...aria}>
          {Array.from({ length: SEGMENTS }, (_, i) => <i key={i} className={i < filled ? "is-done" : i === filled ? "is-current" : ""} />)}
        </div>
        <span className="r4o-pg-count">{left} questions left</span>
      </div>
    );
  }
  if (look === "d") {
    return (
      <div className="r4o-pg r4o-pg-trail" data-part="progress-bar">
        <div className="r4o-pg-trail-track" {...aria}>
          <i className="r4o-pg-trail-done" style={{ width: `${percent}%` }} />
          <span className="r4o-pg-trail-me" style={{ left: `${percent}%` }} />
          <span className="r4o-pg-trail-flag"><FlagIcon /></span>
        </div>
        <span className="r4o-pg-text">{label}</span>
      </div>
    );
  }
  return (
    <div className="r4o-progress-wrap" data-part="progress-bar">
      <div className="r4o-seg-track" {...aria}>
        {Array.from({ length: SEGMENTS }, (_, i) => (
          <span key={i} className={`r4o-seg ${i < filled ? "is-done" : i === filled ? "is-current" : ""}`} />
        ))}
      </div>
      <span className="r4o-seg-pill">{label}</span>
    </div>
  );
}

function QuietSpotlight(p: PrototypeProps) {
  const { screen, onNavigate, childName } = p;
  return (
    <div className={rootClass("r4o3", p)}>
      {screen === "start" && <S3Start {...p} />}
      {screen === "rules" && <S3Rules {...p} />}
      {screen === "facts" && <S3Facts {...p} />}
      {screen === "question-fraction" && <S3Question key="f" kind="fraction" {...p} />}
      {screen === "question-remainder" && <S3Question key="r" kind="remainder" {...p} />}
      {screen === "end-email" && <S3End childName={childName} onNavigate={onNavigate} />}
      {screen === "region-goals" && <S3Region childName={childName} grade={p.grade} />}
    </div>
  );
}

function S3Top({ center, right }: { center?: ReactNode; right?: ReactNode }) {
  return (
    <header className="r4o3-top">
      <Mark />
      <div className="r4o3-center">{center}</div>
      <div className="r4o3-right">{right}</div>
    </header>
  );
}

function S3Start({ childName, onChildNameChange, grade, onGradeChange, onNavigate }: PrototypeProps) {
  const lo = GRADES[0];
  const hi = GRADES[GRADES.length - 1];
  return (
    <>
      <S3Top />
      <main className="r4o3-stage r4o-enter">
        <Eyebrow>Placement test</Eyebrow>
        <p className="r4o3-sentence">
          <input className="r4o3-name" aria-label="Child's first name" value={childName} size={Math.max(childName.length, 6)} onChange={(e) => onChildNameChange(e.target.value)} placeholder="Name" autoComplete="off" />{" "}
          is in{" "}
          <span className="r4o3-stepper" data-part="grade-stepper">
            <button type="button" aria-label="Lower grade" disabled={grade <= lo} onClick={() => onGradeChange(grade - 1)}>−</button>
            <span aria-live="polite">Grade {grade}</span>
            <button type="button" aria-label="Higher grade" disabled={grade >= hi} onClick={() => onGradeChange(grade + 1)}>+</button>
          </span>
          .
        </p>
        <div className="r4o3-ticks" role="group" aria-label="Grade" data-part="grade-picker">
          {GRADES.map((g) => (
            <button key={g} type="button" aria-pressed={g === grade} aria-label={`Grade ${g}`} onClick={() => onGradeChange(g)}>{g}</button>
          ))}
        </div>
        <button type="button" className="r4o-btn r4o-cta r4o3-cta" disabled={!childName.trim()} onClick={() => onNavigate("rules")}>
          Start <span aria-hidden="true">→</span>
        </button>
        <p className="r4o-note">{REQUIRED_COPY.deviceNote}</p>
      </main>
    </>
  );
}

function S3Rules({ onNavigate }: PrototypeProps) {
  return (
    <>
      <S3Top />
      <main className="r4o3-stage r4o-enter">
        <Eyebrow>Before you start</Eyebrow>
        <div className="r4o3-rules" data-part="rules-card">
          <p className="r4o3-rule-main">{REQUIRED_COPY.rulesMain}</p>
          <p className="r4o3-rule-sub"><mark>{REQUIRED_COPY.rulesScrapPaper}</mark></p>
        </div>
        <button type="button" className="r4o-btn r4o-cta r4o3-cta" onClick={() => onNavigate("facts")}>
          I understand <span aria-hidden="true">→</span>
        </button>
      </main>
    </>
  );
}

function Ring({ fraction }: { fraction: number }) {
  const c = 2 * Math.PI * 8;
  return (
    <svg className="r4o3-ring" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
      <circle cx="10" cy="10" r="8" />
      <circle cx="10" cy="10" r="8" className="is-fill" strokeDasharray={c} strokeDashoffset={c * (1 - fraction)} />
    </svg>
  );
}

function S3Under({ children }: { children?: ReactNode }) {
  return (
    <div className="r4o3-under">
      {children}
    </div>
  );
}

export function S3Facts({ onNavigate }: PrototypeProps) {
  const [f, clockRef] = useFacts();
  const keysRef = useKeys(f.press, f.submit);
  const [padGone, setPadGone] = useState(false);
  return (
    <div className="r4o-keys r4o3-frame" ref={f.over ? undefined : keysRef} data-r4o-keys={f.over ? undefined : ""} tabIndex={-1}>
      <Band pct={f.clock.fraction * 100} tone="sky" label={`Warm-up time left ${f.clock.label}`} />
      <S3Top
        center={
          <span ref={clockRef} className="r4o3-pill" data-part="timer">
            <Ring fraction={f.clock.fraction} />
            Warm-up · {f.clock.label}
          </span>
        }
      />
      <main className="r4o3-stage">
        {f.over ? (
          <WarmupDone onNavigate={onNavigate} cls="r4o3-ask" />
        ) : (
          <>
            <Eyebrow>Quick facts</Eyebrow>
            <p className="r4o-prompt">Answer as many as you can. Steady is better than fast.</p>
            <div className="r4o-expr r4o3-expr" key={f.index} data-part="fact-prompt">
              <span>{f.fact.prompt}</span>
              <span className="r4o-op">=</span>
              <FactSlot value={f.value} />
            </div>
            <div className="r4o-dots" aria-label={`Fact ${f.index + 1} of ${SAMPLE_FACTS.length}`}>
              {SAMPLE_FACTS.map((x, i) => <i key={x.prompt} className={i < f.index ? "is-done" : i === f.index ? "is-now" : ""} />)}
            </div>
          </>
        )}
      </main>
      {!padGone && <Pad look="dock" press={f.press} submit={f.submit} canSubmit={f.value.replace("-", "") !== ""} leaving={f.over} onLeft={() => setPadGone(true)} />}
      <S3Under />
    </div>
  );
}

export function S3Question({ kind, onNavigate, look = "a" }: PrototypeProps & { kind: Kind; look?: ProgressLook }) {
  const q = useQuestion(kind, onNavigate);
  const keysRef = useKeys(q.press, q.submit, q.move);
  return (
    <div className="r4o-keys r4o3-frame" ref={keysRef} data-r4o-keys="" data-r4o-boxes="" tabIndex={-1}>
      <S3Top center={<SegmentedProgress percent={q.meta.progressPercent} label={q.meta.progressLabel} look={look} />} />
      <main className="r4o3-stage r4o-q-in">
        <Eyebrow>{q.meta.eyebrow}</Eyebrow>
        <p className="r4o-prompt">{q.meta.prompt}</p>
        <div className="r4o-expr r4o3-expr">{q.expr}</div>
        <SlotHint hint={q.hint} visible={BOX_HINT_ON[kind]} />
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
      <main className="r4o3-stage r4o-enter" key={flow.step}>
        {flow.step === "celebrate" && (
          <div className="r4o3-glow r4o-field" data-part="celebration">
            <CheckDisc />
            <h1>{REQUIRED_COPY.endHeading}</h1>
            <p>Great work, {childName || "friend"}. Every answer is saved.</p>
            <button type="button" className="r4o-btn" onClick={() => flow.setStep("email")}>
              Hand this to a parent <span aria-hidden="true">→</span>
            </button>
          </div>
        )}
        {flow.step === "email" && <EmailStep flow={flow} childName={childName} cls="r4o3-ask" />}
        {flow.step === "code" && <CodeStep flow={flow} onNavigate={onNavigate} cls="r4o3-ask" />}
      </main>
    </>
  );
}

// Sample per-level results for the report bars. offset = levels below school grade.
const CHECKED_LEVELS = [
  { offset: 3, status: "Mastered", ok: true, right: 5, asked: 5 },
  { offset: 2, status: "Checked", ok: true, right: 4, asked: 5 },
  { offset: 1, status: "Not passed", ok: false, right: 2, asked: 5 },
] as const;

// On-screen copy of the parent report (sections follow src/components/report-v2.tsx). Sample data only.
function ReportOnScreen({ childName, grade, region, country }: { childName: string; grade: number; region: string; country: string }) {
  const name = childName.trim() || "Your child";
  return (
    <div className="r4o-report-wrap" data-part="report-on-screen">
      <ReportReady childName={childName.trim()} />
      <article className="r4o-report" aria-label={`Math placement report for ${name}`}>
        <header className="r4o-report-head">
          <div>
            <span className="r4o-report-word">Unica Learning</span>
            <h2>Math placement report</h2>
          </div>
          <dl>
            <div><dt>Child</dt><dd>{name}</dd></div>
            <div><dt>School grade</dt><dd>{grade}</dd></div>
            <div><dt>Region</dt><dd>{region || "British Columbia"}, {country}</dd></div>
          </dl>
        </header>
        <section className="r4o-report-overall">
          <span className="r4o-eyebrow">Overall</span>
          <h3>
            Level {Math.max(1, grade - 1)} looks like the right place for {childName.trim() || "your child"} to start.
          </h3>
          <p>{name} is solid on whole-number work and is ready to build up fractions.</p>
        </section>
        <section className="r4o-report-row">
          <h4>Where to start</h4>
          <div>
            <p className="r4o-report-topic">Level {Math.max(1, grade - 1)}: Adding fractions with unlike denominators</p>
            <p>Book 1 starts on this topic and moves up as {name} is ready.</p>
          </div>
        </section>
        <section className="r4o-report-row">
          <h4>Skills to strengthen first</h4>
          <ul>
            <li><b>Equivalent fractions</b><span>Level {Math.max(1, grade - 1)}</span></li>
            <li><b>Division with remainders</b><span>Level {Math.max(1, grade - 1)}</span></li>
          </ul>
        </section>
        <section className="r4o-report-row">
          <h4>What the test checked</h4>
          <ul className="r4o-report-levels">
            {CHECKED_LEVELS.map((l) => (
              <li key={l.offset}>
                <div className="r4o-report-level-top">
                  <b>Level {Math.max(1, grade - l.offset)}</b>
                  <span className={l.ok ? "is-ok" : "is-work"}>{l.status}</span>
                </div>
                <span className="r4o-report-bar" aria-hidden="true">
                  <i className={l.ok ? "is-ok" : "is-work"} style={{ width: `${(l.right / l.asked) * 100}%` }} />
                </span>
                <small>{l.right} of {l.asked} correct</small>
              </li>
            ))}
          </ul>
        </section>
      </article>
    </div>
  );
}

export function S3Region({ childName, grade }: { childName: string; grade: number }) {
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
          <span className="r4o3-segs" role="img" aria-label={`Question ${Math.min(step + 1, total)} of ${total}`}>
            {Array.from({ length: total }, (_, i) => <i key={i} className={i === step ? "is-now" : i < step ? "is-done" : ""} />)}
          </span>
        }
      />
      <main className="r4o3-stage r4o-enter" key={step}>
        {step === 0 && (
          <div className="r4o3-ask" data-part="region-select">
            <Eyebrow>For parents · Question 1 of {total}</Eyebrow>
            <p className="r4o-ask">Where do you live?</p>
            <div className="r4o-toggle" data-part="country-toggle">
              {(["Canada", "United States"] as const).map((c) => (
                <button key={c} type="button" aria-pressed={g.country === c} onClick={() => g.setCountry(c)}>{c}</button>
              ))}
            </div>
            <label className="r4o3-select" htmlFor={id}>
              <span className="r4o-sr">{g.regionWord}</span>
              <select id={id} className="r4o-input r4o-select" value={g.region} onChange={(e) => g.setRegion(e.target.value)}>
                <option value="">Choose a {g.regionWord.toLowerCase()}</option>
                {g.regions.map((r) => <option key={r}>{r}</option>)}
              </select>
            </label>
            <button type="button" className="r4o-btn r4o-cta r4o3-cta" disabled={!g.region} onClick={() => setStep(1)}>
              Next <span aria-hidden="true">→</span>
            </button>
          </div>
        )}
        {q && (
          <div className="r4o3-ask" data-part="goal-question">
            <Eyebrow>For parents · Question {step + 1} of {total}</Eyebrow>
            <p className="r4o-ask">{q.question}</p>
            <div className="r4o3-cards" role="radiogroup" aria-label={q.question}>
              {q.options.map((o) => (
                <button key={o} type="button" role="radio" aria-checked={g.answers[q.id] === o} onClick={() => pick(q.id, o)}>{o}</button>
              ))}
            </div>
          </div>
        )}
        {step === total && (
          <div className="r4o3-ask" data-part="goals-finish">
            {g.done ? (
              <ReportOnScreen childName={childName} grade={grade} region={g.region} country={g.country} />
            ) : (
              <>
                <Eyebrow>All set</Eyebrow>
                <p className="r4o-ask">Thank you. {childName ? `${childName}'s` : "Your"} placement report is ready.</p>
                <button type="button" className="r4o-btn r4o-cta r4o3-cta" disabled={!g.complete} onClick={() => g.setDone(true)}>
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

export { QuietSpotlight };
