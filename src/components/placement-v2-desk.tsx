"use client";

// The White Desk screens of the v2 test (UNI-321, design UNI-320 "r4-final"): Start, Rules and End on a white page with
// the content in the middle. No pills in the top bars (D2). The question screens are in placement-v2-question.tsx.
import Link from "next/link";
import { useId, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { MAX_CHILDREN } from "@/lib/account";
import { gradeLabel } from "@/lib/assessment/grades";
import { V2_MAX_GRADE, V2_MIN_GRADE, type ClaimChildChoice } from "@/lib/assessment-v2-attempt/types";
import { endHeading } from "@/lib/assessment-v2-attempt/test-screen";

/** Focus moves to a screen's main text when it shows, so a keyboard or screen reader user lands on it (D12). */
export const focusOnShow = (node: HTMLElement | null) => node?.focus({ preventScroll: true });
import "@/components/placement-v2.css";

const GRADES = Array.from({ length: V2_MAX_GRADE - V2_MIN_GRADE + 1 }, (_, i) => V2_MIN_GRADE + i);
const GRADE_STEP: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** The grade buttons are one radio group: arrow keys move the choice (and focus) around, Home and End go to the ends. */
function onGradeKey(e: KeyboardEvent<HTMLDivElement>, grade: number | null, onGrade: (grade: number) => void) {
  const step = GRADE_STEP[e.key];
  const at = grade === null ? -1 : GRADES.indexOf(grade);
  let next: number | null = null;
  if (e.key === "Home") next = 0;
  else if (e.key === "End") next = GRADES.length - 1;
  else if (step !== undefined) next = at === -1 ? (step > 0 ? 0 : GRADES.length - 1) : (at + step + GRADES.length) % GRADES.length;
  if (next === null) return;
  e.preventDefault();
  onGrade(GRADES[next]);
  (e.currentTarget.children[next] as HTMLElement | undefined)?.focus();
}

export const DEVICE_NOTE = "Best on a computer or tablet.";
export const RULES = [
  "Do this on your own, with no help and no outside tools (AI or a calculator). If you do not take this test properly, you will be placed at the wrong level.",
  "Use scrap paper or work it out in your head.",
] as const;
/** Rules row 03: only where a keyboard is likely, so never on a phone (D4). */
export const KEYBOARD_RULE = "You can also type your answers on a keyboard.";

/** The page around every screen of the v2 test: the warm look, white. */
export function PlacementFrame({ children, ref }: { children: ReactNode; ref?: Ref<HTMLDivElement> }) {
  return (
    <div className="look-root pv2-root" data-look="warm" ref={ref}>
      {children}
    </div>
  );
}

const SampleFraction = ({ num, den }: { num: string; den: string }) => (
  <span className="pv2-sample-frac"><span>{num}</span><i /><span>{den}</span></span>
);

export function Wordmark() {
  return (
    <span className="pv2-mark">
      <b aria-hidden="true" />
      Unica Learning
    </span>
  );
}

export function DeskTop({ meta, right }: { meta?: string; right?: ReactNode }) {
  return (
    <header className="pv2-top">
      <span className="pv2-top-left">
        <Wordmark />
        {meta && <span className="pv2-top-meta">{meta}</span>}
      </span>
      {right}
    </header>
  );
}

export const Eyebrow = ({ children }: { children: ReactNode }) => <span className="pv2-eyebrow">{children}</span>;

function DeviceNote() {
  return (
    <p className="pv2-device-note">
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <rect x="2.5" y="4" width="15" height="10" rx="1.8" stroke="currentColor" strokeWidth="1.5" />
        <path d="M1 16H19" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      {DEVICE_NOTE}
    </p>
  );
}

const continueLabel = (name: string) => (name.trim() ? `Continue for ${name.trim()} →` : "Continue →");

// Use the same time zone in the server-rendered start form and the browser.
const dateAdded = new Intl.DateTimeFormat("en-CA", { dateStyle: "long", timeZone: "UTC" });
const timeAdded = new Intl.DateTimeFormat("en-CA", { timeStyle: "short", timeZone: "UTC" });
const childLabel = (child: ClaimChildChoice) => `${child.firstName.trim()}, ${gradeLabel(child.grade)}, added ${dateAdded.format(new Date(child.createdAt))}`;

/**
 * Each chooser line. Children whose lines read the same, ignoring case (name, grade and day), also show the time added,
 * then their order of creation when that is the same too (the list comes oldest first). Never an id.
 */
export function childChoiceLabels(choices: ClaimChildChoice[]): string[] {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const twins = (labels: string[], i: number) => labels.filter((label) => same(label, labels[i])).length > 1;
  const base = choices.map(childLabel);
  const timed = base.map((label, i) => twins(base, i) ? `${label} at ${timeAdded.format(new Date(choices[i].createdAt))}` : label);
  return timed.map((label, i) => twins(timed, i) ? `${label} (#${timed.slice(0, i + 1).filter((other) => same(other, label)).length})` : label);
}

type ChildChoiceFieldsProps = {
  choices: ClaimChildChoice[];
  selected: string;
  full?: boolean;
  onSelect: (selected: string) => void;
};

export function ChildChoiceFields({ choices, selected, full = false, onSelect }: ChildChoiceFieldsProps) {
  const id = useId();
  const labels = childChoiceLabels(choices);
  // A child being removed still counts toward the cap.
  const atCap = full || choices.length >= MAX_CHILDREN;
  return (
    <div className="pv2-field pv2-child-choices" role="radiogroup" aria-label="Choose a child">
      {choices.map((child, i) => (
        <label key={child.id}>
          <input type="radio" name={id} checked={selected === child.id} disabled={child.unavailable} onChange={() => onSelect(child.id)} />{" "}
          <span>{labels[i]}{child.unavailable && " (being removed)"}</span>
        </label>
      ))}
      <label>
        <input type="radio" name={id} checked={selected === "new"} disabled={atCap} onChange={() => onSelect("new")} />{" "}
        <span>Add a new child{atCap && " (your account is full)"}</span>
      </label>
    </div>
  );
}

/** Start: the child's first name and school grade (they stay in this browser until Rules starts the test), and what comes next (D3). */
export function StartScreen({ name, onName, grade, onGrade, onContinue, waitlist, childChoice }: { childChoice?: ChildChoiceFieldsProps; name: string; onName: (name: string) => void; grade: number | null; onGrade: (grade: number) => void; onContinue: () => void; waitlist?: boolean }) {
  const needsName = !childChoice || childChoice.selected === "new";
  const ready = grade !== null && (waitlist || (name.trim().length > 0 && (!childChoice || childChoice.selected !== "")));
  return (
    <>
      <DeskTop />
      <main className="pv2-desk-main pv2-start pv2-enter">
        <form className="pv2-start-form" onSubmit={(e) => { e.preventDefault(); if (ready) onContinue(); }}>
          <Eyebrow>Start here</Eyebrow>
          <h1 className="pv2-h1">Find a clear starting <span className="pv2-hl">math level.</span></h1>
          {!childChoice && <p className="pv2-lead">Enter a first name and current school grade to begin. No account is needed to start.</p>}
          {childChoice && <ChildChoiceFields {...childChoice} />}
          {needsName && <div className="pv2-field">
            <label className="pv2-label" htmlFor="pv2-child-name">Child&apos;s first name</label>
            <input id="pv2-child-name" className="pv2-input" type="text" value={name} maxLength={40} onChange={(e) => onName(e.target.value)} placeholder="First name" autoComplete="off" />
          </div>}
          <fieldset className="pv2-grades">
            <legend className="pv2-label">Current grade ({V2_MIN_GRADE}–{V2_MAX_GRADE})</legend>
            <div className="pv2-grade-grid" role="radiogroup" aria-label="Current grade" onKeyDown={(e) => onGradeKey(e, grade, onGrade)}>
              {GRADES.map((g) => (
                <button key={g} type="button" role="radio" aria-checked={grade === g} tabIndex={grade === g || (grade === null && g === GRADES[0]) ? 0 : -1}
                  className="pv2-grade" onClick={() => onGrade(g)}>{g}</button>
              ))}
            </div>
          </fieldset>
          <div className="pv2-start-actions">
            <button type="submit" className="pv2-btn pv2-btn-full" disabled={!ready}>{continueLabel(name)}</button>
            <DeviceNote />
          </div>
        </form>
        <aside className="pv2-expect pv2-grain" aria-label="What to expect">
          <div className="pv2-expect-sheet">
            <div className="pv2-expect-top">
              <Eyebrow>What to expect</Eyebrow>
              {grade !== null && <span className="pv2-expect-grade">Grade {grade}</span>}
            </div>
            <div className="pv2-expect-eq" aria-hidden="true">
              <SampleFraction num="3" den="4" /><span>+</span><SampleFraction num="1" den="8" /><span>=</span><span className="pv2-expect-box">?</span>
            </div>
            <ol className="pv2-steps">
              <li><span className="pv2-num">01</span><div><strong>2-minute warm-up</strong><span>Quick facts like 7 × 8 to get started</span></div></li>
              <li><span className="pv2-num">02</span><div><strong>Adaptive math questions</strong></div></li>
              <li><span className="pv2-num">03</span><div><strong>Parent placement report</strong></div></li>
            </ol>
          </div>
        </aside>
      </main>
    </>
  );
}

/** A resume link opened on another device: the first name is asked again, as it is never stored on the server (D-348). */
export function NameScreen({ name, onName, onContinue }: { name: string; onName: (name: string) => void; onContinue: () => void }) {
  const ready = name.trim().length > 0;
  return (
    <>
      <DeskTop />
      <main className="pv2-desk-main pv2-solo pv2-enter">
        <form className="pv2-start-form" onSubmit={(e) => { e.preventDefault(); if (ready) onContinue(); }}>
          <Eyebrow>Welcome back</Eyebrow>
          <h1 className="pv2-h1">Pick up where you stopped.</h1>
          <div className="pv2-field">
            <label className="pv2-label" htmlFor="pv2-child-name">Child&apos;s first name</label>
            <input id="pv2-child-name" className="pv2-input" type="text" value={name} maxLength={40} onChange={(e) => onName(e.target.value)} placeholder="First name" autoComplete="off" />
          </div>
          <button type="submit" className="pv2-btn pv2-btn-full" disabled={!ready}>{continueLabel(name)}</button>
        </form>
      </main>
    </>
  );
}

/** Rules: one numbered card; row 03 (the keyboard) never on a phone (D4). */
export function RulesScreen({ name, grade, phone, busy, error, onBack, onStart }: { name: string; grade: number; phone: boolean; busy: boolean; error: string | null; onBack: () => void; onStart: () => void }) {
  const rows: readonly string[] = phone ? RULES : [...RULES, KEYBOARD_RULE];
  return (
    <>
      <DeskTop meta={`${name} · Grade ${grade}`} right={<button type="button" className="pv2-quiet" onClick={onBack} disabled={busy}>← Back</button>} />
      <main className="pv2-desk-main pv2-rules pv2-enter">
        <div className="pv2-rules-intro">
          <Eyebrow>Before you start</Eyebrow>
          <h1 className="pv2-h1">Your own work, at your own pace.</h1>
          <p className="pv2-lead">Ready, {name}? Read these quick notes before the warm-up begins.</p>
        </div>
        <section className="pv2-rules-card" data-part="rules-card">
          <ol className="pv2-rules-list">
            {rows.map((text, i) => (
              <li key={text} className={`pv2-rules-row${text === KEYBOARD_RULE ? " pv2-rules-kbd" : ""}`}>
                <span className="pv2-num">{String(i + 1).padStart(2, "0")}</span>
                <p>{text}</p>
              </li>
            ))}
          </ol>
          {error && <p className="pv2-error" role="alert">{error}</p>}
          <button type="button" className="pv2-btn pv2-btn-full" disabled={busy} onClick={onStart}>I understand. Start the warm-up →</button>
        </section>
      </main>
    </>
  );
}

export function CheckDisc() {
  return (
    <span className="pv2-check" aria-hidden="true">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
        <path d="M5 12.5L9.5 17L19 7.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/** End: a celebration only (D9). The parent's card below it comes through `children` (placement-v2-parent.tsx, UNI-345). */
export function EndScreen({ name, children }: { name: string | null; children?: ReactNode }) {
  return (
    <>
      <DeskTop />
      <main className="pv2-desk-main pv2-end">
        <section className="pv2-end-card pv2-grain" data-part="end-celebration">
          <CheckDisc />
          <h1 className="pv2-end-title" tabIndex={-1} ref={focusOnShow}>{endHeading(name)}</h1>
          <p className="pv2-end-copy">Hand the screen back to your parent now.</p>
        </section>
        {children}
      </main>
    </>
  );
}

const NOTICES = {
  expired: { title: "This test has expired.", text: "A test can be finished up to 24 hours after its last answer. You can start a new one." },
  missing: { title: "This link does not open a test.", text: "Check that the whole link was copied, or start a new test." },
} as const;

/** A test that cannot go on: past its 24 hours, or a link that opens no test. */
/** The test could not be opened (the request failed): one button tries again, nothing is retried by itself. */
export function OpenFailedScreen({ message, busy, onRetry }: { message: string; busy: boolean; onRetry: () => void }) {
  return (
    <>
      <DeskTop />
      <main className="pv2-desk-main pv2-solo pv2-enter">
        <div className="pv2-start-form">
          <p className="pv2-lead" role="alert">{message}</p>
          <button type="button" className="pv2-btn" disabled={busy} onClick={onRetry}>Try again →</button>
        </div>
      </main>
    </>
  );
}

export function NoticeScreen({ kind }: { kind: keyof typeof NOTICES }) {
  return (
    <>
      <DeskTop />
      <main className="pv2-desk-main pv2-solo pv2-enter">
        <div className="pv2-start-form" role="status">
          <h1 className="pv2-h1" tabIndex={-1} ref={focusOnShow}>{NOTICES[kind].title}</h1>
          <p className="pv2-lead">{NOTICES[kind].text}</p>
          <Link className="pv2-btn" href="/start/test">Start a new test →</Link>
        </div>
      </main>
    </>
  );
}
