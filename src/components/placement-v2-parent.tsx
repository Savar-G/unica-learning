"use client";

// The parent gives the child's region and goals, then sees the report on this device.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { GOAL_QUESTIONS, type ChildGoals, type GoalKey } from "@/lib/child-goals";
import { COUNTRY_LABELS, REGION_SUBDIVISIONS } from "@/lib/assessment-v2-attempt/regions";
import { previewReport, reportPathOf, reportReadyPath, saveReport, type AttemptRef, type ClaimFields, type ReportAccount, type ReportChildSelection } from "@/lib/assessment-v2-attempt/test-client";
import type { V2ReportView } from "@/lib/assessment-v2-report/view";
import { goalQuestionText, parentEyebrow } from "@/lib/assessment-v2-attempt/test-screen";
import { REGION_COUNTRIES, type RegionCountry } from "@/lib/assessment-v2-attempt/types";
import { DeskTop, EndScreen, Eyebrow, focusOnShow } from "@/components/placement-v2-desk";
import { V2ReportCard, V2ReportReady } from "@/components/report-v2";

import { EmailCodeForm } from "@/components/email-code-form";
import { gradeLabel } from "@/lib/assessment/grades";
import type { ClaimChildChoice } from "@/lib/assessment-v2-attempt/claim-store";

export const CLAIM_FAILED = "We could not save the report. Try again.";
export const REPORT_READ_FAILED = "The report did not open here. Try again.";
const FIRST_NAME_MAX = 40;
type SaveStep =
  | { kind: "sign-in" }
  | { kind: "parent-name"; account: ReportAccount }
  | { kind: "choose-child"; account: ReportAccount; children: ClaimChildChoice[] }
  | { kind: "retry"; account: ReportAccount; options: SaveOptions }
  | { kind: "family-only" };

type SaveOptions = { parentName?: string; child?: ReportChildSelection };

type Draft = { [K in GoalKey]: ChildGoals[K] | null };
const NO_GOALS: Draft = { goal: null, feeling: null, help: null };

/** The region select's words for each country. */
const REGION_WORD: Readonly<Record<RegionCountry, string>> = { CA: "Province or territory", US: "State" };
const regionOptions = (country: RegionCountry) =>
  Object.entries(REGION_SUBDIVISIONS[country]).sort(([, a], [, b]) => a.localeCompare(b));

const possessive = (name: string) => `${name}'s`;

/**
 * The End screen and the parent's steps. `name`: the first name this device keeps (undefined while the server renders,
 * so the card waits for it). The region comes before the three goal questions.
 */
export function ParentFinish({ attempt, name, account = null }: { attempt: AttemptRef | null; name: string | null | undefined; account?: ReportAccount | null }) {
  const router = useRouter();
  const id = useId();
  const [step, setStep] = useState(0);
  const [email, setEmail] = useState("");
  const [typedName, setTypedName] = useState("");
  const [country, setCountry] = useState<RegionCountry>("CA");
  const [subdivision, setSubdivision] = useState("");
  const [goals, setGoals] = useState<Draft>(NO_GOALS);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reportSaved, setReportSaved] = useState(false);
  const [report, setReport] = useState<{ view: V2ReportView; fields: ClaimFields } | null>(null);
  const [saveStep, setSaveStep] = useState<SaveStep>({ kind: "sign-in" });
  const [parentName, setParentName] = useState("");

  const kept = name?.trim() || null;
  const childName = kept ?? typedName.trim();
  if (!attempt || name === undefined) return <EndScreen name={kept} />;
  if (!attempt.token) return <EndScreen name={kept}><OwnerCard attemptId={attempt.attemptId} name={kept} /></EndScreen>;

  const claim = async (fields: ClaimFields, confirmed: ReportAccount, options: SaveOptions = {}) => {
    setSaving(true);
    setError(null);
    const done = await saveReport(attempt, fields, confirmed, options);
    if (done.ok) {
      router.push(reportReadyPath(done.body.attemptId));
      return;
    }
    setSaving(false);
    if (done.error === "parent_name_required") {
      setSaveStep({ kind: "parent-name", account: confirmed });
    } else if (done.error === "choose_child" && done.children?.length) {
      setSaveStep({ kind: "choose-child", account: confirmed, children: done.children });
    } else if (done.error === "family_only") {
      setSaveStep({ kind: "family-only" });
      setError(done.message);
    } else if (done.error === "session_changed" || done.error === "signed_out" || done.error === "unconfirmed") {
      setSaveStep({ kind: "sign-in" });
      setError(done.message);
    } else {
      setSaveStep({ kind: "retry", account: confirmed, options });
      setError(done.message ?? CLAIM_FAILED);
    }
  };

  const show = async (all: ChildGoals) => {
    if (saving) return;
    setSaving(true);
    setReportSaved(false);
    setError(null);
    const fields = { firstName: childName, region: { country, subdivision }, goals: all };
    const result = await previewReport(attempt, fields);
    if (!result.ok) {
      setSaving(false);
      if (result.error === "already_claimed" && account) {
        await claim(fields, account);
        return;
      }
      setReportSaved(result.error === "already_claimed");
      setError(result.message ?? REPORT_READ_FAILED);
      return;
    }
    setReport({ view: result.body.view, fields });
    if (account) await claim(fields, account);
    else setSaving(false);
  };

  if (report) {
    return (
      <>
        <DeskTop />
        <main className="pv2-desk-main pv2-report-main">
          <V2ReportReady childName={report.view.childName} />
          <section className="pv2-parent-card" aria-labelledby={`${id}-save`}>
            <h2 id={`${id}-save`} className="pv2-parent-h2">Save this report</h2>
            {error && <p className="pv2-error" role="alert">{error}</p>}
            {saving ? <p role="status">Saving the report…</p> : (
              saveStep.kind === "sign-in" ? (
                <EmailCodeForm email={email} onEmail={setEmail} allowNewAccount
                  intro="Enter your email. We will send you a code to save this report."
                  onVerified={(confirmed) => void claim(report.fields, confirmed)} />
              ) : saveStep.kind === "parent-name" ? (
                <form className="pv2-parent-form" onSubmit={(e) => { e.preventDefault(); void claim(report.fields, saveStep.account, { parentName }); }}>
                  <div className="pv2-field">
                    <label className="pv2-label" htmlFor={`${id}-parent`}>Your name</label>
                    <input id={`${id}-parent`} className="pv2-input" autoComplete="name" value={parentName} maxLength={120} onChange={(e) => setParentName(e.target.value)} />
                  </div>
                  <button className="pv2-btn" disabled={parentName.trim().length < 2}>Save the report →</button>
                </form>
              ) : saveStep.kind === "choose-child" ? (
                <div className="pv2-parent-form">
                  <p>Which child is this report for?</p>
                  {saveStep.children.map((child, i, children) => (
                    <button key={child.id} className="pv2-btn" type="button" onClick={() => void claim(report.fields, saveStep.account, { child: { existingChildId: child.id } })}>
                      {childName}, {gradeLabel(child.grade)}{children.some((other) => other.id !== child.id && other.grade === child.grade) && ` (child ${i + 1})`}
                    </button>
                  ))}
                  <button className="pv2-btn" type="button" onClick={() => void claim(report.fields, saveStep.account, { child: { createNewChild: true } })}>Add a new child</button>
                </div>
              ) : saveStep.kind === "retry" ? (
                <button className="pv2-btn" type="button" onClick={() => void claim(report.fields, saveStep.account, saveStep.options)}>Try again →</button>
              ) : null
            )}
          </section>
          <V2ReportCard view={report.view} />
        </main>
      </>
    );
  }

  if (step === 0) {
    const ready = childName.length > 0;
    return (
      <EndScreen name={kept}>
        <section className="pv2-parent-card" data-part="parent-details">
          <Eyebrow>For parents</Eyebrow>
          <form className="pv2-parent-form" onSubmit={(e) => { e.preventDefault(); if (ready) setStep(1); }}>
            <h2 className="pv2-parent-h2">See {kept ? possessive(kept) : "the"} placement report</h2>
            {!kept && (
              <div className="pv2-field">
                <label className="pv2-label" htmlFor={`${id}-name`}>Child&apos;s first name</label>
                <input id={`${id}-name`} className="pv2-input" type="text" value={typedName} maxLength={FIRST_NAME_MAX} onChange={(e) => setTypedName(e.target.value)} placeholder="First name" autoComplete="off" />
              </div>
            )}
            {account && (
              <div className="pv2-field">
                <label className="pv2-label" htmlFor={`${id}-email`}>Parent email</label>
                <input id={`${id}-email`} className="pv2-input" type="email" value={account.email} readOnly aria-describedby={`${id}-account`} />
                <p id={`${id}-account`} className="pv2-account-note">We send a copy to your account&apos;s email after saving.</p>
              </div>
            )}
            <button type="submit" className="pv2-btn pv2-btn-full" disabled={!ready}>Continue →</button>
          </form>
        </section>
      </EndScreen>
    );
  }

  const back = <button type="button" className="pv2-quiet" disabled={saving} onClick={() => { setError(null); setStep(step - 1); }}>← Back</button>;

  if (step === 1) {
    const word = REGION_WORD[country];
    return (
      <>
        <DeskTop right={back} />
        <main key="region" className="pv2-desk-main pv2-ask-main pv2-enter">
          <div className="pv2-ask" data-part="region-select">
            <Eyebrow>{parentEyebrow(1)}</Eyebrow>
            <h1 className="pv2-ask-h" tabIndex={-1} ref={focusOnShow}>Where do you live?</h1>
            <div className="pv2-toggle" role="group" aria-label="Country">
              {REGION_COUNTRIES.map((c) => (
                <button key={c} type="button" aria-pressed={country === c} onClick={() => { setCountry(c); if (c !== country) setSubdivision(""); }}>{COUNTRY_LABELS[c]}</button>
              ))}
            </div>
            <label className="pv2-sr" htmlFor={`${id}-region`}>{word}</label>
            <select id={`${id}-region`} className="pv2-input pv2-select" value={subdivision} onChange={(e) => setSubdivision(e.target.value)}>
              <option value="">Choose a {word.toLowerCase()}</option>
              {regionOptions(country).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
            </select>
            <button type="button" className="pv2-btn" disabled={!subdivision} onClick={() => setStep(2)}>Next →</button>
          </div>
        </main>
      </>
    );
  }

  const index = step - 2;
  const question = GOAL_QUESTIONS[index];
  const last = index === GOAL_QUESTIONS.length - 1;
  const pick = (value: string) => {
    if (saving) return;
    const next = { ...goals, [question.key]: value } as Draft;
    setGoals(next);
    if (!last) return setStep(step + 1);
    const { goal, feeling, help } = next;
    if (goal && feeling && help) void show({ goal, feeling, help });
  };
  const chosen = goals[question.key];
  return (
    <>
      <DeskTop right={back} />
      <main key={question.key} className="pv2-desk-main pv2-ask-main pv2-enter">
        <div className="pv2-ask" data-part="goal-question">
          <Eyebrow>{parentEyebrow(step)}</Eyebrow>
          <h1 id={`${id}-q`} className="pv2-ask-h" tabIndex={-1} ref={focusOnShow}>{goalQuestionText(question.question, childName)}</h1>
          <div className="pv2-cards" role="group" aria-labelledby={`${id}-q`}>
            {question.options.map((o) => (
              <button key={o.id} type="button" aria-pressed={chosen === o.id} disabled={saving} onClick={() => pick(o.id)}>{o.label}</button>
            ))}
          </div>
          {error && (
            <>
              <p className="pv2-error" role="alert">{error}</p>
              {reportSaved ? (
                <Link className="pv2-btn" href={`/sign-in?next=${encodeURIComponent(reportPathOf(attempt.attemptId))}`}>Sign in to see the report →</Link>
              ) : chosen && <button type="button" className="pv2-btn" disabled={saving} onClick={() => pick(chosen)}>Try again →</button>}
            </>
          )}
        </div>
      </main>
    </>
  );
}

/** A signed-in parent's own attempt (D11): already saved to the child, so the card only opens the report. */
function OwnerCard({ attemptId, name }: { attemptId: string; name: string | null }) {
  return (
    <section className="pv2-parent-card" data-part="parent-report">
      <Eyebrow>For parents</Eyebrow>
      <h2 className="pv2-parent-h2">{name ? possessive(name) : "Your child's"} placement report is ready.</h2>
      <Link className="pv2-btn pv2-btn-full" href={reportPathOf(attemptId)}>See the report →</Link>
    </section>
  );
}
