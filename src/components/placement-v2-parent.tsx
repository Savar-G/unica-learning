"use client";

// The parent verifies their email, supplies any missing details and opens the report after the claim succeeds.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import { GOAL_QUESTIONS, type ChildGoals } from "@/lib/child-goals";
import { COUNTRY_LABELS, REGION_SUBDIVISIONS } from "@/lib/assessment-v2-attempt/regions";
import { reportPathOf, reportReadyPath, REQUEST_LIMIT_MS, saveReport, type AttemptRef, type ClaimFields, type ReportAccount } from "@/lib/assessment-v2-attempt/test-client";
import { goalOptionLabel, goalQuestionText, parentEyebrow } from "@/lib/assessment-v2-attempt/test-screen";
import { REGION_COUNTRIES, type RegionCountry } from "@/lib/assessment-v2-attempt/types";
import { ACCOUNT_FULL_LEAD } from "@/lib/assessment-v2-attempt/claim-copy";
import { channelOf, placementFunnel } from "@/lib/assessment-v2-attempt/funnel";
import { DeskTop, EndScreen, Eyebrow, focusOnShow } from "@/components/placement-v2-desk";

import { EmailCodeForm } from "@/components/email-code-form";
import { browserClient } from "@/lib/supabase-browser";
import { normalizePhone } from "@/lib/phone-number";

export const CLAIM_FAILED = "We could not save the report. Try again.";
const ACCOUNT_READ_FAILED = "We could not check your account. Try again.";
const PHONE_INVALID = "Enter a valid Canadian or US phone number.";
const FIRST_NAME_MAX = 40;
// Saved children start their test from Account (2026-12-12): this screen always saves a new child under the typed name.
type ClaimStep =
  | { kind: "retry"; account: ReportAccount; options: SaveOptions }
  | { kind: "account-full" }
  | { kind: "saved-elsewhere"; name: string }
  | { kind: "saved-removed" }
  | { kind: "closed" };

type VerifiedAccount = { account: ReportAccount; needsName: boolean };
type SaveOptions = { parentName?: string };

const CLAIM_STEP = GOAL_QUESTIONS.length + 2;

/** The region select's words for each country. */
const REGION_WORD: Readonly<Record<RegionCountry, string>> = { CA: "Province or territory", US: "State" };
const regionOptions = (country: RegionCountry) =>
  Object.entries(REGION_SUBDIVISIONS[country]).sort(([, a], [, b]) => a.localeCompare(b));

const possessive = (name: string) => `${name}'s`;
/** The parent's own screen after the child's End screen: one card, whose heading takes the focus. */
function ParentScreen({ children }: { children: ReactNode }) {
  return (
    <>
      <DeskTop />
      <main className="pv2-desk-main pv2-end pv2-enter">{children}</main>
    </>
  );
}

/**
 * The End screen and the parent's steps. `name`: the first name this device keeps (undefined while the server renders,
 * so the card waits for it). The region comes before the main goal.
 */
export function ParentFinish({ attempt, name, account = null, phone = false }: { attempt: AttemptRef | null; name: string | null | undefined; account?: ReportAccount | null; phone?: boolean }) {
  const router = useRouter();
  const id = useId();
  const [step, setStep] = useState(0);
  // The child hands the screen over once. Every later return to the card, such as after an error, stays with the parent.
  const [handedOver, setHandedOver] = useState(false);
  const [email, setEmail] = useState("");
  const [typedName, setTypedName] = useState("");
  const [country, setCountry] = useState<RegionCountry>("CA");
  const [subdivision, setSubdivision] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const [claimFields, setClaimFields] = useState<ClaimFields | null>(null);
  const [claimStep, setClaimStep] = useState<ClaimStep | null>(null);
  const [parentName, setParentName] = useState("");
  const [typedPhone, setTypedPhone] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const [verified, setVerified] = useState<VerifiedAccount | null>(null);
  const [emailAccount, setEmailAccount] = useState(account);

  const kept = name?.trim() || null;
  const childName = kept ?? typedName.trim();
  const current = verified?.account ?? emailAccount;
  const nameReady = !verified?.needsName || parentName.trim().length >= 2;
  /** The number in its saved form, or null while the field is empty or not a Canadian or US number. */
  const phoneNumber = normalizePhone(typedPhone);
  // The automatic continue after the account check runs after an await: it reads the number typed most recently, not the one when the check began.
  const latestPhone = useRef(phoneNumber);
  // Once the account is verified the card stays for what is still missing, so the number field takes the focus as it switches to this ref.
  const focusPhone = useCallback((node: HTMLInputElement | null) => { phoneInput.current = node; node?.focus({ preventScroll: true }); }, []);
  if (!attempt || name === undefined) return <EndScreen name={kept} />;
  if (!handedOver) return <EndScreen name={kept} onParent={() => { window.scrollTo(0, 0); setHandedOver(true); }} />;
  if (!attempt.token) return <ParentScreen><OwnerCard attemptId={attempt.attemptId} name={kept} /></ParentScreen>;
  /** The parent gave an email here (UNI-332): once per test, never the address. */
  const emailEntered = (src: "code" | "account") => placementFunnel.emailEntered(attempt.attemptId, channelOf(phone), src);

  const returnToEmail = () => {
    setEmailAccount(null);
    setVerified(null);
    setParentName("");
    setClaimStep(null);
    setStep(0);
  };

  const claim = async (fields: ClaimFields, confirmed: ReportAccount, options: SaveOptions = {}) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    const done = await saveReport(attempt, fields, confirmed, options);
    if (done.ok) {
      router.push(reportReadyPath(done.body.attemptId));
      return;
    }
    inFlight.current = false;
    setSaving(false);
    if (done.error === "parent_name_required") {
      setVerified({ account: confirmed, needsName: true });
      setClaimStep(null);
      setStep(0);
    } else if (done.error === "saved_for_other_child") {
      setClaimStep({ kind: "saved-elsewhere", name: done.savedChildName ?? "another child" });
    } else if (done.error === "too_many_children") {
      setClaimStep({ kind: "account-full" });
    } else if (done.error === "saved_child_unavailable") {
      setClaimStep({ kind: "saved-removed" });
      setError(done.message);
    } else if (done.error === "family_only" || done.error === "already_claimed" || done.error === "expired" || done.error === "not_found") {
      setClaimStep({ kind: "closed" });
      setError(done.message ?? CLAIM_FAILED);
    } else if (done.error === "session_changed" || done.error === "signed_out" || done.error === "unconfirmed") {
      returnToEmail();
      setError(done.message);
    } else {
      setClaimStep({ kind: "retry", account: confirmed, options });
      // choose_child answers only an older client: never a list of children here, only a plain error.
      setError(done.error === "choose_child" ? CLAIM_FAILED : done.message ?? CLAIM_FAILED);
    }
  };

  const continueWithAccount = (confirmed: VerifiedAccount) => {
    const phone = latestPhone.current;
    if (!childName || !phone || (confirmed.needsName && parentName.trim().length < 2)) return;
    if (claimFields) {
      const options = confirmed.needsName ? { parentName: parentName.trim() } : {};
      // Keep the refreshed name and phone, so a child choice or a retry after this claim sends the corrected values.
      const refreshed = { ...claimFields, firstName: childName, phone };
      setClaimFields(refreshed);
      setStep(CLAIM_STEP);
      void claim(refreshed, confirmed.account, options);
    } else setStep(1);
  };

  const checkAccount = async (confirmed: ReportAccount) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    setEmailAccount(confirmed);
    // This browser check recovers from a stale tab. RLS and the verified claim enforce ownership on the server.
    const stillSignedIn = async () => {
      const { data, error } = await browserClient().auth.getSession();
      if (error && error.status !== 401 && error.code !== "session_not_found" && error.name !== "AuthSessionMissingError") throw error;
      return data.session?.user.id === confirmed.parentId;
    };
    let checked: VerifiedAccount | null = null;
    try {
      if (!await stillSignedIn()) {
        returnToEmail();
        return;
      }
      const { data, error: readError } = await browserClient().from("parents").select("id").eq("id", confirmed.parentId)
        .abortSignal(AbortSignal.timeout(REQUEST_LIMIT_MS)).maybeSingle();
      if (readError) throw readError;
      checked = { account: confirmed, needsName: data === null };
      setVerified(checked);
    } catch {
      if (await stillSignedIn().catch(() => true)) setError(ACCOUNT_READ_FAILED);
      else returnToEmail();
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
    // A parent who just verified a code has not given a number yet, so the card stays until they do.
    if (checked && !checked.needsName && latestPhone.current) continueWithAccount(checked);
  };

  if (step === CLAIM_STEP && claimFields) {
    return (
      <>
        <DeskTop />
        <main className="pv2-desk-main pv2-ask-main pv2-enter">
          <div className="pv2-ask" data-part="claim-details">
            <Eyebrow>For parents</Eyebrow>
            <h1 className="pv2-ask-h" tabIndex={-1} ref={focusOnShow}>Opening the report</h1>
            {error && <p className="pv2-error" role="alert">{error}</p>}
            {saving ? <p role="status">Opening the report…</p> : claimStep?.kind === "account-full" ? (
              <p className="pv2-error" role="alert">{ACCOUNT_FULL_LEAD} <Link href="/account">Account</Link>.</p>
            ) : claimStep?.kind === "saved-elsewhere" ? (
              <div className="pv2-parent-form" role="status">
                <p>This report was already saved for {claimStep.name}.</p>
                <Link className="pv2-btn" href={reportPathOf(attempt.attemptId)}>Open {possessive(claimStep.name)} report →</Link>
              </div>
            ) : claimStep?.kind === "saved-removed" ? (
              <Link className="pv2-btn" href="/account">Go to your account →</Link>
            ) : claimStep?.kind === "retry" ? (
              <button className="pv2-btn" type="button" onClick={() => void claim(claimFields, claimStep.account, claimStep.options)}>Try again →</button>
            ) : null}
          </div>
        </main>
      </>
    );
  }

  if (step === 0) {
    return (
      <ParentScreen>
        <section className="pv2-parent-card" data-part="parent-details" aria-labelledby={`${id}-send`}>
          <Eyebrow>For parents</Eyebrow>
          <h1 id={`${id}-send`} className="pv2-parent-h2" tabIndex={-1} ref={focusOnShow}>Where should we send {kept ? possessive(kept) : "your child's"} placement report?</h1>
          {!kept && (
            <div className="pv2-field">
              <label className="pv2-label" htmlFor={`${id}-name`}>Child&apos;s first name</label>
              <input id={`${id}-name`} className="pv2-input" type="text" value={typedName} maxLength={FIRST_NAME_MAX} onChange={(e) => setTypedName(e.target.value)} placeholder="First name" autoComplete="off" />
            </div>
          )}
          {error && <p className="pv2-error" role="alert">{error}</p>}
          {current ? (
            <form className="pv2-parent-form" noValidate onSubmit={(e) => {
              e.preventDefault();
              if (!childName || !nameReady || inFlight.current) return;
              if (!phoneNumber) {
                setPhoneError(PHONE_INVALID);
                phoneInput.current?.focus();
                return;
              }
              if (verified) continueWithAccount(verified);
              else {
                if (account === current) emailEntered("account");
                void checkAccount(current);
              }
            }}>
              <div className="pv2-field">
                <label className="pv2-label" htmlFor={`${id}-email`}>Parent email</label>
                <input id={`${id}-email`} className="pv2-input" type="email" value={current.email} readOnly aria-describedby={`${id}-account`} />
                <p id={`${id}-account`} className="pv2-account-note">We send a copy of the report to this email.</p>
              </div>
              <div className="pv2-field">
                <label className="pv2-label" htmlFor={`${id}-phone`}>Phone number</label>
                <input id={`${id}-phone`} className="pv2-input" ref={verified ? focusPhone : phoneInput} type="tel" inputMode="tel" autoComplete="tel" required
                  value={typedPhone} aria-invalid={phoneError ? true : undefined} aria-describedby={`${id}-phone-hint${phoneError ? ` ${id}-phone-error` : ""}`}
                  onChange={(e) => { setTypedPhone(e.target.value); latestPhone.current = normalizePhone(e.target.value); setPhoneError(null); }} />
                {phoneError && <p id={`${id}-phone-error`} className="pv2-error" role="alert">{phoneError}</p>}
                <p id={`${id}-phone-hint`} className="pv2-account-note">For updates about {childName ? possessive(childName) : "your child's"} workbooks.</p>
              </div>
              {verified?.needsName && (
                <div className="pv2-field">
                  <label className="pv2-label" htmlFor={`${id}-parent`}>Parent name</label>
                  <input id={`${id}-parent`} className="pv2-input" autoComplete="name" required value={parentName} maxLength={120} onChange={(e) => setParentName(e.target.value)} />
                </div>
              )}
              <button type="submit" className="pv2-btn pv2-btn-full" disabled={!childName || !nameReady || saving}>
                {saving ? "Checking your account…" : error === ACCOUNT_READ_FAILED ? "Try again →" : "Continue →"}
              </button>
            </form>
          ) : (
            <EmailCodeForm email={email} onEmail={setEmail} allowNewAccount requireValidEmail onVerified={(confirmed) => void checkAccount(confirmed)}
              focusOnShow={false} onCodeRequested={() => emailEntered("code")}
              intro="Enter your email. We will send you a code. Then answer two questions to see the report." />
          )}
        </section>
      </ParentScreen>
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

  const [question] = GOAL_QUESTIONS;
  const pick = (goal: ChildGoals["goal"]) => {
    if (inFlight.current || !verified) return;
    const fields = { firstName: childName, region: { country, subdivision }, goals: { goal }, phone: phoneNumber ?? undefined };
    setClaimFields(fields);
    setStep(CLAIM_STEP);
    void claim(fields, verified.account, verified.needsName ? { parentName: parentName.trim() } : {});
  };
  return (
    <>
      <DeskTop right={back} />
      <main key={question.key} className="pv2-desk-main pv2-ask-main pv2-enter">
        <div className="pv2-ask" data-part="goal-question">
          <Eyebrow>{parentEyebrow(step)}</Eyebrow>
          <h1 id={`${id}-q`} className="pv2-ask-h" tabIndex={-1} ref={focusOnShow}>{goalQuestionText(question.question, childName)}</h1>
          <div className="pv2-cards" role="group" aria-labelledby={`${id}-q`}>
            {question.options.map((o) => (
              <button key={o.id} type="button" aria-pressed={claimFields?.goals.goal === o.id} disabled={saving} onClick={() => pick(o.id)}>{goalOptionLabel(o)}</button>
            ))}
          </div>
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
      <h1 className="pv2-parent-h2" tabIndex={-1} ref={focusOnShow}>{name ? possessive(name) : "Your child's"} placement report is ready.</h1>
      <Link className="pv2-btn pv2-btn-full" href={reportPathOf(attemptId)}>See the report →</Link>
    </section>
  );
}
