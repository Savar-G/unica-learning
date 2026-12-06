"use client";

// The parent's part of the v2 test (UNI-345, design UNI-320 "r4-final"). After the child's End screen, the parent
// finishes on the same device: a card under the celebration asks where to send the report (one email field, no code; a
// signed-in parent with a confirmed email sees the account's address instead), then the region and the three goal
// questions come one per screen, and one request sends the report (docs/assessment-v2-claim.md). A signed-in parent's
// test is saved at once and the account's report page opens under the "Placement report ready" banner; anyone else sees
// the report here, under the same banner (the send answers it, built from what this send recorded), and saves it from
// the emailed link; the report shows whatever happened to the email, with a way to send the email again. The send names
// the destination the card showed (the account, or the typed address); when another tab signed in or out meanwhile the
// server refuses it and the screen asks for a reload. A signed-in parent's own attempt (D11) already belongs to the
// child, so it gets no card, only the way to its report. Every request has a time limit and is never sent again by
// itself: a failure waits for the parent's next press.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { GOAL_QUESTIONS, type ChildGoals, type GoalKey } from "@/lib/child-goals";
import { COUNTRY_LABELS, REGION_SUBDIVISIONS } from "@/lib/assessment-v2-attempt/regions";
import { readTokenReport, reportPathOf, reportReadyPath, sendReport, type AttemptRef, type ReportAccount, type ReportEmailState } from "@/lib/assessment-v2-attempt/test-client";
import type { V2ReportView } from "@/lib/assessment-v2-report/view";
import { emailAddress, goalQuestionText, parentEyebrow } from "@/lib/assessment-v2-attempt/test-screen";
import { REGION_COUNTRIES, type RegionCountry } from "@/lib/assessment-v2-attempt/types";
import { DeskTop, EndScreen, Eyebrow, focusOnShow } from "@/components/placement-v2-desk";
import { V2ReportCard, V2ReportReady } from "@/components/report-v2";

export const CLAIM_FAILED = "Something went wrong, and the report is not sent yet. Press the button to try again.";
export const REPORT_READ_FAILED = "The report did not open here. Try again.";
const FIRST_NAME_MAX = 40;
/** Email outcomes after which the report screen offers to send the email again. */
const EMAIL_RETRY: ReadonlySet<ReportEmailState> = new Set(["sending", "failed", "rate_limited", "refused"]);

type ReportDisplay =
  | { kind: "ready"; view: V2ReportView }
  | { kind: "saved" | "needs_send" | "retry" };

type Draft = { [K in GoalKey]: ChildGoals[K] | null };
const NO_GOALS: Draft = { goal: null, feeling: null, help: null };

/** The region select's words for each country. */
const REGION_WORD: Readonly<Record<RegionCountry, string>> = { CA: "Province or territory", US: "State" };
const regionOptions = (country: RegionCountry) =>
  Object.entries(REGION_SUBDIVISIONS[country]).sort(([, a], [, b]) => a.localeCompare(b));

const possessive = (name: string) => `${name}'s`;

/**
 * The End screen and the parent's steps. `name`: the first name this device keeps (undefined while the server renders,
 * so the card waits for it). Steps: 0 is the email card, 1 the region, then each goal question.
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
  /** The live session no longer matches the card (another tab signed in or out): only a reload helps. */
  const [stale, setStale] = useState(false);
  /** The goal answers of the last send, for "Send the email again". */
  const [sentGoals, setSentGoals] = useState<ChildGoals | null>(null);
  /** After the link path's send: the email's outcome, and the report once the token view read it. */
  const [sent, setSent] = useState<{ email: ReportEmailState; report: ReportDisplay } | null>(null);

  const kept = name?.trim() || null;
  const childName = kept ?? typedName.trim();
  if (!attempt || name === undefined) return <EndScreen name={kept} />;
  if (!attempt.token) return <EndScreen name={kept}><OwnerCard attemptId={attempt.attemptId} name={kept} /></EndScreen>;
  const token = attempt.token;

  /** The token view of the report, read once per press. */
  const show = async (email: ReportEmailState) => {
    const read = await readTokenReport({ attemptId: attempt.attemptId, token });
    setSaving(false);
    if (read.ok) {
      const reply = read.body;
      if (reply.status === "found") return setSent({ email, report: { kind: "ready", view: reply.view } });
      if (reply.status === "saved" || reply.status === "needs_send") {
        setSent({ email, report: { kind: reply.status } });
        setError(reply.message);
        return;
      }
    }
    setSent({ email, report: { kind: "retry" } });
    setError((read.ok ? null : read.message) ?? REPORT_READ_FAILED);
  };

  /** The one send: the first name, the region and the answers, and the destination the card showed. */
  const save = async (all: ChildGoals) => {
    if (saving) return;
    setSaving(true);
    setError(null);
    setSentGoals(all);
    const done = await sendReport({ attemptId: attempt.attemptId, token }, { firstName: childName, region: { country, subdivision }, goals: all }, account ? { account } : { email });
    if (done.ok) {
      const reply = done.body;
      if (reply.path === "account") return router.push(reportReadyPath(attempt.attemptId));
      if (!reply.view) return show(reply.email);
      setSaving(false);
      return setSent({ email: reply.email, report: { kind: "ready", view: reply.view } });
    }
    setSaving(false);
    setStale(done.error === "session_changed");
    setError(done.message ?? CLAIM_FAILED);
  };
  const reload = <button type="button" className="pv2-btn" onClick={() => window.location.reload()}>Reload the page →</button>;

  if (sent) {
    const { report, email } = sent;
    const resend = sentGoals && (stale ? reload : (
      <button type="button" className="pv2-btn" disabled={saving} onClick={() => void save(sentGoals)}>Send the email again →</button>
    ));
    return (
      <>
        <DeskTop />
        <main className="pv2-desk-main pv2-report-main">
          {report.kind === "ready" ? (
            <>
              <V2ReportReady childName={report.view.childName} inbox={email} />
              {(error || EMAIL_RETRY.has(email)) && resend && (
                <div className="pv2-ask pv2-resend">
                  {error && <p className="pv2-error" role="alert">{error}</p>}
                  {resend}
                </div>
              )}
              <V2ReportCard view={report.view} />
            </>
          ) : (
            <div className="pv2-ask">
              {error && <p className="pv2-error" role="alert">{error}</p>}
              {report.kind === "saved" ? (
                <Link className="pv2-btn" href={`/sign-in?next=${encodeURIComponent(reportPathOf(attempt.attemptId))}`}>Sign in →</Link>
              ) : (
                <>
                  {report.kind === "retry" && !stale && (
                    <button type="button" className="pv2-btn" disabled={saving} onClick={() => { setSaving(true); setError(null); void show(email); }}>Show the report →</button>
                  )}
                  {resend}
                </>
              )}
            </div>
          )}
        </main>
      </>
    );
  }

  if (step === 0) {
    const ready = (account !== null || emailAddress(email) !== null) && childName.length > 0;
    return (
      <EndScreen name={kept}>
        <section className="pv2-parent-card" data-part="parent-email">
          <Eyebrow>For parents</Eyebrow>
          <form className="pv2-parent-form" onSubmit={(e) => { e.preventDefault(); if (ready) setStep(1); }}>
            <h2 className="pv2-parent-h2">Where should we send {kept ? possessive(kept) : "the"} placement report?</h2>
            {!kept && (
              <div className="pv2-field">
                <label className="pv2-label" htmlFor={`${id}-name`}>Child&apos;s first name</label>
                <input id={`${id}-name`} className="pv2-input" type="text" value={typedName} maxLength={FIRST_NAME_MAX} onChange={(e) => setTypedName(e.target.value)} placeholder="First name" autoComplete="off" />
              </div>
            )}
            <div className="pv2-field">
              <label className="pv2-label" htmlFor={`${id}-email`}>Parent email</label>
              {account !== null
                ? <input id={`${id}-email`} className="pv2-input" type="email" value={account.email} readOnly aria-describedby={`${id}-account`} />
                : <input id={`${id}-email`} className="pv2-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="parent@example.com" autoComplete="email" />}
              {account !== null && <p id={`${id}-account`} className="pv2-account-note">We send it to your account&apos;s email.</p>}
            </div>
            <button type="submit" className="pv2-btn pv2-btn-full" disabled={!ready}>Send the report →</button>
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
    if (goal && feeling && help) void save({ goal, feeling, help });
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
              {stale ? reload : chosen && <button type="button" className="pv2-btn" disabled={saving} onClick={() => pick(chosen)}>Try again →</button>}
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
