"use client";

// Code-first (D-350): the parent verifies an email on the End screen card, gives the region and goals, then sees the
// report on this device. The preview request carries no name; the device adds the first name it keeps (D-348).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { GOAL_QUESTIONS, type ChildGoals, type GoalKey } from "@/lib/child-goals";
import { COUNTRY_LABELS, REGION_SUBDIVISIONS } from "@/lib/assessment-v2-attempt/regions";
import { previewReport, reportPathOf, reportReadyPath, saveReport, type AttemptRef, type ClaimFields, type ReportAccount, type ReportChildSelection } from "@/lib/assessment-v2-attempt/test-client";
import { v2ReportView, type V2ReportView } from "@/lib/assessment-v2-report/view";
import { goalOptionLabel, goalQuestionText, parentEyebrow } from "@/lib/assessment-v2-attempt/test-screen";
import { REGION_COUNTRIES, type ClaimChildChoice, type RegionCountry } from "@/lib/assessment-v2-attempt/types";
import { channelOf, placementFunnel } from "@/lib/assessment-v2-attempt/funnel";
import { DeskTop, EndScreen, Eyebrow, focusOnShow } from "@/components/placement-v2-desk";
import { ReportCardLayout } from "@/components/report-v2-card-layout";
import { reportPreviewCard, type ReportCardView } from "@/lib/assessment-v2-report/card-view";
import { V2ReportCard, V2ReportReady } from "@/components/report-v2";

import { EmailCodeForm } from "@/components/email-code-form";
import { MAX_CHILDREN } from "@/lib/account";
import { gradeLabel } from "@/lib/assessment/grades";

export const CLAIM_FAILED = "We could not save the report. Try again.";
export const REPORT_READ_FAILED = "The report did not open here. Try again.";
const FIRST_NAME_MAX = 40;
type SaveStep =
  | { kind: "sign-in" }
  | { kind: "sign-in-again" }
  | { kind: "parent-name"; account: ReportAccount }
  | { kind: "choose-child"; account: ReportAccount; children: ClaimChildChoice[]; selected: string; full?: boolean }
  | { kind: "retry"; account: ReportAccount; options: SaveOptions; children: ClaimChildChoice[] }
  | { kind: "saved-elsewhere"; name: string }
  | { kind: "saved-removed" }
  | { kind: "family-only" };

type SaveOptions = { parentName?: string; child?: ReportChildSelection };

type Draft = { [K in GoalKey]: ChildGoals[K] | null };
const NO_GOALS: Draft = { goal: null, feeling: null, help: null };

/** The region select's words for each country. */
const REGION_WORD: Readonly<Record<RegionCountry, string>> = { CA: "Province or territory", US: "State" };
const regionOptions = (country: RegionCountry) =>
  Object.entries(REGION_SUBDIVISIONS[country]).sort(([, a], [, b]) => a.localeCompare(b));

const possessive = (name: string) => `${name}'s`;
const comparableName = (name: string) => name.trim().toLowerCase();
const dateAdded = new Intl.DateTimeFormat("en-CA", { dateStyle: "long" });
const timeAdded = new Intl.DateTimeFormat("en-CA", { timeStyle: "short" });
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

/**
 * The child to preselect: the only child whose trimmed name matches the test's, ignoring case, when that child is
 * available. A same-name child queued for deletion still counts, so the parent then chooses. Never a guess.
 */
export function preselectedChild(choices: ClaimChildChoice[], firstName: string): string {
  const matches = choices.filter((child) => comparableName(child.firstName) === comparableName(firstName));
  if (matches.length === 1 && !matches[0].unavailable) return matches[0].id;
  return choices.length === 0 ? "new" : "";
}

/**
 * The End screen and the parent's steps. `name`: the first name this device keeps (undefined while the server renders,
 * so the card waits for it). The region comes before the three goal questions.
 */
export function ParentFinish({ attempt, name, account = null, phone = false }: { attempt: AttemptRef | null; name: string | null | undefined; account?: ReportAccount | null; phone?: boolean }) {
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
  const [report, setReport] = useState<{ view: V2ReportView | null; card?: ReportCardView | null; fields: ClaimFields } | null>(null);
  const [saveStep, setSaveStep] = useState<SaveStep>({ kind: "sign-in" });
  const [parentName, setParentName] = useState("");
  const [verified, setVerified] = useState<ReportAccount | null>(null);

  const kept = name?.trim() || null;
  const childName = kept ?? typedName.trim();
  const current = verified ?? account;
  if (!attempt || name === undefined) return <EndScreen name={kept} />;
  if (!attempt.token) return <EndScreen name={kept}><OwnerCard attemptId={attempt.attemptId} name={kept} /></EndScreen>;
  /** The parent gave an email here (UNI-332): once per test, never the address. */
  const emailEntered = (src: "code" | "account") => placementFunnel.emailEntered(attempt.attemptId, channelOf(phone), src);

  const claim = async (fields: ClaimFields, confirmed: ReportAccount, options: SaveOptions = {}) => {
    setSaving(true);
    setError(null);
    const done = await saveReport(attempt, fields, confirmed, options);
    if (done.ok) {
      router.push(reportReadyPath(done.body.attemptId));
      return;
    }
    setSaving(false);
    const previousChildren = saveStep.kind === "choose-child" || saveStep.kind === "retry" ? saveStep.children : [];
    if (done.error === "parent_name_required") {
      setSaveStep({ kind: "parent-name", account: confirmed });
    } else if (done.error === "choose_child" && done.children) {
      setSaveStep({ kind: "choose-child", account: confirmed, children: done.children, selected: preselectedChild(done.children, fields.firstName) });
    } else if (done.error === "saved_for_other_child") {
      setSaveStep({ kind: "saved-elsewhere", name: done.savedChildName ?? "another child" });
    } else if (done.error === "too_many_children" && done.children) {
      // The account is full: the chooser stays open with Add a new child turned off, so an existing child can be picked.
      setSaveStep({ kind: "choose-child", account: confirmed, children: done.children, selected: "", full: true });
      setError(done.message);
    } else if (done.error === "saved_child_unavailable") {
      // The report and the banner name the child being removed: neither stays on screen, only the account link.
      setReport((shown) => shown && { ...shown, view: null, card: null });
      setSaveStep({ kind: "saved-removed" });
      setError(done.message);
    } else if (done.error === "child_not_found" || done.error === "child_unavailable") {
      const failedChild = options.child && "existingChildId" in options.child ? options.child.existingChildId : null;
      // A child being removed still counts toward the cap, so it stays listed (turned off); a missing one is gone.
      const children = done.children ?? (done.error === "child_unavailable"
        ? previousChildren.map((child) => child.id === failedChild ? { ...child, unavailable: true } : child)
        : previousChildren.filter((child) => child.id !== failedChild));
      const wasFull = saveStep.kind === "choose-child" && saveStep.full === true;
      setSaveStep({ kind: "choose-child", account: confirmed, children, selected: "", full: wasFull && done.error === "child_unavailable" });
      setError(done.message);
    } else if (done.error === "family_only") {
      setSaveStep({ kind: "family-only" });
      setError(done.message);
    } else if (done.error === "session_changed" || done.error === "signed_out" || done.error === "unconfirmed") {
      setSaveStep({ kind: "sign-in-again" });
      setError(done.message);
    } else {
      setSaveStep({ kind: "retry", account: confirmed, options, children: previousChildren });
      setError(done.message ?? CLAIM_FAILED);
    }
  };

  const show = async (all: ChildGoals) => {
    if (saving) return;
    setSaving(true);
    setReportSaved(false);
    setError(null);
    const fields = { firstName: childName, region: { country, subdivision }, goals: all };
    const result = await previewReport(attempt, fields.region);
    if (!result.ok) {
      setSaving(false);
      if (result.error === "already_claimed" && current) {
        setReport({ view: null, fields });
        await claim(fields, current);
        return;
      }
      setReportSaved(result.error === "already_claimed");
      setError(result.message ?? REPORT_READ_FAILED);
      return;
    }
    const input = { ...result.body.input, childName };
    const view = v2ReportView(input);
    const card = result.body.evidence ? reportPreviewCard(input, view, result.body.evidence, subdivision) : null;
    setReport({ view, card, fields });
    if (current) await claim(fields, current);
    else setSaving(false);
  };

  if (report) {
    const claimControls = (
      <div className="pv2-report-claim">
        {error && <p className="pv2-error" role="alert">{error}</p>}
        {saving ? <p role="status">Saving the report…</p> : (
          saveStep.kind === "sign-in" ? (
            <EmailCodeForm email={email} onEmail={setEmail} allowNewAccount requireValidEmail onCodeRequested={() => emailEntered("code")}
              intro="Enter your email. We will send you a code to save this report."
              onVerified={(confirmed) => { setVerified(confirmed); void claim(report.fields, confirmed); }} />
          ) : saveStep.kind === "sign-in-again" ? (
            <button className="pv2-btn" type="button" onClick={() => { setError(null); setSaveStep({ kind: "sign-in" }); }}>Sign in</button>
          ) : saveStep.kind === "parent-name" ? (
            <form className="pv2-parent-form" onSubmit={(e) => { e.preventDefault(); void claim(report.fields, saveStep.account, { parentName }); }}>
              <div className="pv2-field">
                <label className="pv2-label" htmlFor={`${id}-parent`}>Your name</label>
                <input id={`${id}-parent`} className="pv2-input" ref={focusOnShow} autoComplete="name" value={parentName} maxLength={120} onChange={(e) => setParentName(e.target.value)} />
              </div>
              <button className="pv2-btn" disabled={parentName.trim().length < 2}>Save the report →</button>
            </form>
          ) : saveStep.kind === "choose-child" ? (
            <ChildChoiceForm id={id} choices={saveStep.children} selected={saveStep.selected} full={saveStep.full}
              onSelect={(selected) => setSaveStep({ ...saveStep, selected })}
              onSave={(child) => void claim(report.fields, saveStep.account, { child })} />
          ) : saveStep.kind === "saved-elsewhere" ? (
            <div className="pv2-parent-form" role="status">
              <p>This report was already saved for {saveStep.name}.</p>
              <Link className="pv2-btn" href={reportPathOf(attempt.attemptId)}>Open {possessive(saveStep.name)} report →</Link>
            </div>
          ) : saveStep.kind === "saved-removed" ? (
            <Link className="pv2-btn" href="/account">Go to your account →</Link>
          ) : saveStep.kind === "retry" ? (
            <button className="pv2-btn" type="button" onClick={() => void claim(report.fields, saveStep.account, saveStep.options)}>Try again →</button>
          ) : null
        )}
      </div>
    );
    return (
      <>
        <DeskTop />
        <main className="pv2-desk-main pv2-report-main">
          {report.view && <V2ReportReady childName={report.view.childName} />}
          {report.card ? <ReportCardLayout view={report.card} placementAction={claimControls} />
            : <>{report.view && <V2ReportCard view={report.view} />}{claimControls}</>}
        </main>
      </>
    );
  }

  if (step === 0) {
    const ready = childName.length > 0;
    const verify = (confirmed: ReportAccount) => {
      setVerified(confirmed);
      if (ready) setStep(1);
    };
    return (
      <EndScreen name={kept}>
        <section className="pv2-parent-card" data-part="parent-details" aria-labelledby={`${id}-send`}>
          <Eyebrow>For parents</Eyebrow>
          <h2 id={`${id}-send`} className="pv2-parent-h2">Where should we send {kept ? possessive(kept) : "your child's"} placement report?</h2>
          {!kept && (
            <div className="pv2-field">
              <label className="pv2-label" htmlFor={`${id}-name`}>Child&apos;s first name</label>
              <input id={`${id}-name`} className="pv2-input" type="text" value={typedName} maxLength={FIRST_NAME_MAX} onChange={(e) => setTypedName(e.target.value)} placeholder="First name" autoComplete="off" />
            </div>
          )}
          {current ? (
            <form className="pv2-parent-form" onSubmit={(e) => { e.preventDefault(); if (!ready) return; emailEntered("account"); setStep(1); }}>
              <div className="pv2-field">
                <label className="pv2-label" htmlFor={`${id}-email`}>Parent email</label>
                <input id={`${id}-email`} className="pv2-input" type="email" value={current.email} readOnly aria-describedby={`${id}-account`} />
                <p id={`${id}-account`} className="pv2-account-note">We send a copy to your account&apos;s email after saving.</p>
              </div>
              <button type="submit" className="pv2-btn pv2-btn-full" disabled={!ready}>Continue →</button>
            </form>
          ) : (
            <EmailCodeForm email={email} onEmail={setEmail} allowNewAccount requireValidEmail onVerified={verify} focusOnShow={false} onCodeRequested={() => emailEntered("code")}
              intro="Enter your email. We will send you a code. Then answer four questions to see the report." />
          )}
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
              <button key={o.id} type="button" aria-pressed={chosen === o.id} disabled={saving} onClick={() => pick(o.id)}>{goalOptionLabel(o)}</button>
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

function ChildChoiceForm({ id, choices, selected, full = false, onSelect, onSave }: {
  id: string; choices: ClaimChildChoice[]; selected: string; full?: boolean;
  onSelect: (selected: string) => void; onSave: (child: ReportChildSelection) => void;
}) {
  const labels = childChoiceLabels(choices);
  const options = choices.map((child, i) => ({ ...child, label: labels[i] }));
  // The server's cap counts every child, one being removed too: at the cap Add a new child stays off.
  const atCap = full || choices.length >= MAX_CHILDREN;
  return (
    <form className="pv2-parent-form" onSubmit={(e) => {
      e.preventDefault();
      if (selected) onSave(selected === "new" ? { createNewChild: true } : { existingChildId: selected });
    }}>
      <div className="pv2-field" role="radiogroup" aria-labelledby={`${id}-child-choice`}>
        <p id={`${id}-child-choice`}>Which child is this report for?</p>
        {options.map((child) => (
          <label key={child.id}>
            <input type="radio" name={`${id}-child`} checked={selected === child.id} disabled={child.unavailable} onChange={() => onSelect(child.id)} />{" "}
            {child.label}
            {child.unavailable && " (being removed)"}
          </label>
        ))}
        <label><input type="radio" name={`${id}-child`} checked={selected === "new"} disabled={atCap} onChange={() => onSelect("new")} /> Add a new child{atCap && " (your account is full)"}</label>
      </div>
      <button className="pv2-btn" disabled={!selected}>Save the report →</button>
    </form>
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
