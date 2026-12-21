"use client";

import { interestPickerOpen } from "@/lib/learning-style";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { CURRICULA, EMAIL, type CurriculumId } from "@/lib/signup";
import type { StartState } from "@/lib/assessment";
import { InterestPicker } from "@/components/interest-picker";
import { gradeLabel, gradeShort } from "@/lib/assessment/grades";
import { normalizePhone } from "@/lib/phone-number";
import { goalsPath } from "@/lib/child-goals";
import { PUBLIC_GRADES, PASSWORD_MAX, PASSWORD_MIN, signInFailure, validPassword, type AccountError, type SignInFailure, type AccountResult, type ChildInput } from "@/lib/account";
import { activeSignupPromoCode } from "@/lib/signup-promo";
import { SIGNUP_PAUSE_PATH } from "@/lib/signup-pause-path";
import { EmailCodeForm, codeNoteText, sendEmailCode, verifyEmailCode, type CodeNote } from "./email-code-form";
import { browserClient } from "@/lib/supabase-browser";
import type { PinFormResult } from "@/lib/parent-pin-server";
import { track } from "@/lib/track";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { markAdStep } from "@/lib/ad-visit-steps";
import { SOURCE_STORAGE_KEY, VISIT_STORAGE_KEY, visitSource } from "@/lib/visit-source";
import { mayActAsParent } from "@/components/desk-guard";
import type { RetryTime } from "@/lib/family-time";
import { FamilyTime as When } from "@/components/family-time";
import { DESK_HOME } from "@/lib/desk-guard";

function collectSource() {
  let stored: string | null = null;
  let visitId: string | null = null;
  try {
    stored = sessionStorage.getItem(SOURCE_STORAGE_KEY);
    visitId = sessionStorage.getItem(VISIT_STORAGE_KEY);
  } catch { }
  return visitSource({ search: window.location.search, referrer: document.referrer, stored, visitId });
}

export async function post(url: string, body: unknown): Promise<AccountResult> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.status === 423) window.location.replace(DESK_HOME);
    return (await res.json()) as AccountResult;
  } catch {
    return { ok: false, error: "store_failed" };
  }
}

export function errorText(error: AccountError | undefined): ReactNode {
  switch (error) {
    case "weak_password":
      return `Choose a different password. Use at least ${PASSWORD_MIN} characters.`;
    case "invalid":
      return "Correct the marked fields to continue.";
    case "too_many":
      return "This account has the most children we allow. Email us to add more.";
    case "busy":
      return <>Many people are signing up right now. Try again in a few minutes, or email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</>;
    case "signed_out":
      return <>Your session ended. <Link href="/sign-in">Sign in</Link> again.</>;
    case "password_change_blocked":
      return <>We cannot set your password right now. Email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a> and we will help you finish your account.</>;
    case "unavailable":
      return <>We cannot set up this account right now. Email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a> and we will help.</>;
    case "unproved":
      return <>For your safety, confirm your email before you finish. <Link href="/sign-in/reset">Get a link by email</Link>, open it, then finish your account.</>;
    default:
      return <>We could not save your details. Try again in a moment. If this keeps happening, email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</>;
  }
}

function Field({ id, label, bad, error, hint, children }: { id: string; label: string; bad?: boolean; error?: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className={`fld${bad ? " bad" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <span className="hint" id={`h-${id}`}>{hint}</span>}
      {error && <span className="err" id={`e-${id}`}>{error}</span>}
    </div>
  );
}

const described = (id: string, bad: boolean | undefined, hint = false) =>
  [hint && `h-${id}`, bad && `e-${id}`].filter(Boolean).join(" ") || undefined;

const PROMO_CODE_ERROR = "That promo code is not valid. You can still sign up.";

function PromoCodeField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const [touched, setTouched] = useState(false);
  const invalid = touched && value.trim() !== "" && !activeSignupPromoCode(value);
  return (
    <Field id={id} label="Promo code (optional)" bad={invalid} error={invalid ? PROMO_CODE_ERROR : undefined}>
      <input id={id} name="promoCode" autoComplete="off" autoCapitalize="characters" spellCheck={false}
        maxLength={40} value={value} onChange={(e) => onChange(e.target.value)} onBlur={() => setTouched(true)}
        aria-invalid={invalid} aria-describedby={described(id, invalid)} />
    </Field>
  );
}

const FIRST_CHILD: ChildInput = { firstName: "", grade: 4, province: "" as CurriculumId };

export function ChildFields({ prefix, value, onChange, bad, badProvince, region }: { prefix: string; value: ChildInput; onChange: (c: ChildInput) => void; bad?: boolean; badProvince?: boolean; region?: ReactNode }) {
  return (
    <>
      <Field id={`${prefix}-first`} label="Child's first name" bad={bad} error="Enter your child's first name.">
        <input id={`${prefix}-first`} autoComplete="off" value={value.firstName} maxLength={60} onChange={(e) => onChange({ ...value, firstName: e.target.value })} aria-invalid={!!bad} aria-describedby={described(`${prefix}-first`, bad)} />
      </Field>
      <div className="fld">
        <span className="lbl" id={`${prefix}-grade`}>School grade</span>
        <div className="seg" role="radiogroup" aria-labelledby={`${prefix}-grade`}>
          {PUBLIC_GRADES.map((g) => (
            <label key={g} title={gradeLabel(g)}><input type="radio" name={`${prefix}-grade`} checked={value.grade === g} onChange={() => onChange({ ...value, grade: g })} aria-label={gradeLabel(g)} />{gradeShort(g)}</label>
          ))}
        </div>
      </div>
      {region ?? <Field id={`${prefix}-province`} label="School location" bad={badProvince} error="Choose a location." hint="For a child learning at home, choose where you live.">
        <select
          id={`${prefix}-province`}
          value={value.province}
          onChange={(e) => onChange({ ...value, province: e.target.value as CurriculumId })}
          aria-invalid={!!badProvince}
          aria-describedby={described(`${prefix}-province`, badProvince, true)}
        >
          {!value.province && <option value="" disabled>Choose a location</option>}
          {(Object.keys(CURRICULA) as CurriculumId[]).map((k) => <option key={k} value={k}>{k === "other" ? "United States, other or unsure" : CURRICULA[k]}</option>)}
        </select>
      </Field>}
      {interestPickerOpen() && <InterestPicker selected={value.interests ?? []} onChange={(interests) => onChange({ ...value, interests })} />}
    </>
  );
}

export function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button className="btn" type="submit" disabled={busy} aria-busy={busy}>
      {busy ? <span className="spin" aria-label="Saving" /> : children}
    </button>
  );
}

type SignupErrors = Partial<Record<"name" | "email" | "telephone" | "password" | "child" | "province", boolean>>;

export function AccountSignup({ phone = false }: { phone?: boolean }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [telephone, setTelephone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [child, setChild] = useState<ChildInput>(FIRST_CHILD);
  const [website, setWebsite] = useState("");
  const [promoCode, setPromoCode] = useState("");
  const [errors, setErrors] = useState<SignupErrors>({});
  const [failure, setFailure] = useState<AccountError | null>(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<"form" | "code">("form");
  const [code, setCode] = useState("");
  const [note, setNote] = useState<CodeNote>(null);
  const [resending, setResending] = useState(false);
  const [sentNow, setSentNow] = useState(false);
  const [proved, setProved] = useState<string | null>(null);
  const started = useRef(false);
  const cleanEmail = email.trim().toLowerCase();

  useEffect(() => {
    if (step === "code") codeInput.current?.focus();
    else if (proved) form.current?.querySelector<HTMLInputElement>("#a-password")?.focus();
  }, [step, proved]);

  const onStart = () => {
    if (started.current) return;
    started.current = true;
    track("account_form_start");
    markAdStep("form_start");
  };

  const finish = async () => {
    setBusy(true);
    const res = await post("/api/account/finish", {
      name: name.trim(), phone: telephone, child: { ...child, firstName: child.firstName.trim() }, source: collectSource(),
      ...(phone ? {} : { password }),
      ...(promoCode.trim() && { promoCode }),
    });
    if (!res.ok) {
      track("account_signup_failed", { code: res.error ?? "unknown" });
      setBusy(false);
      if (res.error === "signed_out") {
        setProved(null);
        setCode("");
        setNote(null);
        setSentNow(false);
        setErrors({});
        setStep("form");
        setFailure("signed_out");
        return;
      }
      if (res.error === "weak_password" || res.error === "invalid") {
        setFailure(res.error);
        setErrors(res.error === "weak_password" ? { password: true } : {});
        setStep("form");
        return;
      }
      setFailure(res.error ?? "store_failed");
      return;
    }
    if (res.existing) {
      track("sign_in", { channel: "code" });
      router.replace(res.paused === true ? SIGNUP_PAUSE_PATH : "/account?existing=1");
    } else {
      track("account_created", { curriculum: child.province });
      router.replace(res.paused === true ? SIGNUP_PAUSE_PATH : goalsPath(res.linkSent ? "/account?sent=1" : "/account"));
    }
    router.refresh();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const next: SignupErrors = {
      name: name.trim().length < 2,
      telephone: !normalizePhone(telephone),
      email: !EMAIL.test(email.trim()),
      password: !phone && !validPassword(password),
      child: !child.firstName.trim(),
      province: !child.province,
    };
    setErrors(next);
    setFailure(null);
    const firstBad = (["name", "email", "telephone", "password", "child", "province"] as const).find((k) => next[k]);
    if (firstBad) {
      const at = firstBad === "child" ? "c-first" : firstBad === "province" ? "c-province" : firstBad;
      form.current?.querySelector<HTMLElement>(`#a-${at}`)?.focus();
      return;
    }
    if (proved === cleanEmail) {
      await finish();
      return;
    }
    setCode("");
    if (website) {
      setStep("code");
      return;
    }
    setBusy(true);
    const sent = await sendEmailCode(cleanEmail, true);
    setBusy(false);
    if (sent === "failed") {
      track("account_code_failed", { code: "send" });
      setFailure("send_failed");
      return;
    }
    track("account_code_sent", { status: sent });
    markAdStep("code_sent");
    setNote(sent === "wait" ? "wait" : null);
    setSentNow(sent === "sent");
    setStep("code");
  };

  const confirm = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setFailure(null);
    if (proved === cleanEmail) {
      await finish();
      return;
    }
    const token = code.replace(/\s/g, "");
    if (!/^\d{6,10}$/.test(token)) {
      setNote("bad");
      codeInput.current?.focus();
      return;
    }
    setBusy(true);
    setNote(null);
    const { error } = await verifyEmailCode(cleanEmail, token);
    if (error) {
      setBusy(false);
      const why: CodeNote = error.status === 429 ? "too_many" : error.code === "otp_expired" || error.status === 403 ? "expired" : "check_failed";
      track("account_code_failed", { code: why });
      setNote(why);
      codeInput.current?.focus();
      return;
    }
    setProved(cleanEmail);
    await finish();
  };

  const resend = async () => {
    if (resending || busy) return;
    setResending(true);
    const sent = website ? "sent" : await sendEmailCode(cleanEmail, true);
    setResending(false);
    track(sent === "failed" ? "account_code_failed" : "account_code_sent", sent === "failed" ? { code: "send" } : { status: sent === "sent" ? "again" : "wait" });
    setNote(sent === "sent" ? "sent_again" : sent === "wait" ? "wait" : "send_failed");
    if (sent === "sent") setSentNow(true);
  };

  if (step === "code") {
    const bad = note === "bad" || note === "expired";
    return (
      <form className="acct-form" onSubmit={confirm} noValidate>
        <p role="status" className="acct-alert">
          {sentNow
            ? <>We sent a code to <b>{cleanEmail}</b>. Enter it here to confirm your email.</>
            : <>To confirm <b>{cleanEmail}</b>, enter the code from our email here.</>}{" "}
          If this email already has an account, the code signs you in.
        </p>
        {failure && <p role="alert" className="acct-alert">{errorText(failure)}</p>}
        {promoCode.trim() !== "" && !activeSignupPromoCode(promoCode) && <p role="status" className="small">{PROMO_CODE_ERROR}</p>}
        {proved !== cleanEmail && (
          <Field id="a-code" label="Code from the email" bad={bad}>
            <input
              ref={codeInput}
              id="a-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={12}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              aria-invalid={bad}
              aria-describedby={note ? "a-code-note" : undefined}
            />
          </Field>
        )}
        {note && <p id="a-code-note" role={note === "sent_again" ? "status" : "alert"} className="acct-alert">{codeNoteText(note)}</p>}
        <Submit busy={busy}>{proved === cleanEmail ? "Try again" : "Confirm email"} <span className="arr">→</span></Submit>
        {proved !== cleanEmail && (
          <p className="small">
            No email? Check your spam folder, or{" "}
            <button className="acct-link" type="button" onClick={resend} disabled={resending} aria-busy={resending}>send a new code</button>.
          </p>
        )}
        <p className="small">
          <button className="acct-link" type="button" disabled={busy} onClick={() => { setStep("form"); setNote(null); setFailure(null); }}>Change your details</button>
        </p>
      </form>
    );
  }

  return (
    <form ref={form} className="acct-form" onSubmit={submit} onFocus={onStart} noValidate>
      <GoogleButton />
      {failure && (
        <p role="alert" className="acct-alert">
          {failure === "send_failed" ? codeNoteText("send_failed")
            : failure === "signed_out" ? "Your session ended before we saved your account. Your details are still here. Select Create account, and we will email you a new code."
            : errorText(failure)}
        </p>
      )}
      {!failure && Object.values(errors).some(Boolean) && <p role="alert" className="acct-alert">{errorText("invalid")}</p>}
      <fieldset>
        <legend>About you</legend>
        <Field id="a-name" label="Your name" bad={errors.name} error="Enter your name.">
          <input id="a-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!errors.name} aria-describedby={described("a-name", errors.name)} />
        </Field>
        <Field id="a-email" label="Email" bad={errors.email} error="Enter a valid email." hint={phone ? "We email you a code to confirm it, then the link for the laptop or tablet." : "We email you a code to confirm it."}>
          <input id="a-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!errors.email} aria-describedby={described("a-email", errors.email, true)} />
        </Field>
        <Field id="a-telephone" label="Phone number" bad={errors.telephone} error="Enter a valid Canadian or US phone number.">
          <input id="a-telephone" type="tel" autoComplete="tel" required value={telephone} onChange={(e) => setTelephone(e.target.value)} aria-invalid={!!errors.telephone} aria-describedby={described("a-telephone", errors.telephone)} />
        </Field>
        {!phone && <>
          <Field id="a-password" label="Password" bad={errors.password} error={failure === "weak_password" ? "Choose a different password." : `Use ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`} hint={`At least ${PASSWORD_MIN} characters.`}>
            <span className="pw">
              <input id="a-password" type={showPassword ? "text" : "password"} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!errors.password} aria-describedby={described("a-password", errors.password, true)} />
              <button type="button" onClick={() => setShowPassword((s) => !s)} aria-controls="a-password" aria-pressed={showPassword}>{showPassword ? "Hide" : "Show"}</button>
            </span>
          </Field>
        </>}
      </fieldset>
      <fieldset>
        <legend>Your child</legend>
        <ChildFields prefix="a-c" value={child} onChange={setChild} bad={errors.child} badProvince={errors.province} />
      </fieldset>
      <PromoCodeField id="a-promo-code" value={promoCode} onChange={setPromoCode} />
      <input className="hp" type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={website} onChange={(e) => setWebsite(e.target.value)} />
      <Submit busy={busy}>Create account <span className="arr">→</span></Submit>
      <p className="small">Already have an account? <Link href="/sign-in">Sign in</Link></p>
      <p className="small">We use your details to run your child&apos;s assessment and to contact you. Read our <Link href="/privacy">privacy policy</Link> and <Link href="/terms">terms</Link>.</p>
    </form>
  );
}

// External (Supabase Auth): returns the same error for an unknown email and a wrong password to prevent account enumeration.
function signInFailureText(failure: SignInFailure): ReactNode {
  switch (failure) {
    case "too_many":
      return "Too many tries. Wait a few minutes, then try again.";
    case "unavailable":
      return <>We could not sign you in right now. Try again in a moment. If this keeps happening, email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</>;
    case "no_match":
      return <>This email and password do not match an account. If you made your account with Google, use Continue with Google. If you made it on a phone, or forgot your password, use a sign-in code from your email instead. If you are new, <Link href="/start">create an account</Link>.</>;
  }
}

export function SignIn({ googleFailed, next = "/account" }: { googleFailed: boolean; next?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [failed, setFailed] = useState<SignInFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const cleanEmail = email.trim().toLowerCase();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailed(null);
    const { error } = await browserClient().auth.signInWithPassword({ email: cleanEmail, password });
    if (error) {
      track("sign_in_failed", { code: error.code ?? "unknown" });
      setFailed(signInFailure(error));
      setBusy(false);
      return;
    }
    track("sign_in");
    router.replace(next);
  };

  if (showCode) {
    return (
      <EmailCodeForm
        email={email}
        onEmail={setEmail}
        before={<GoogleButton next={next === "/account" ? undefined : next} />}
        onPassword={() => setShowCode(false)}
        onVerified={() => { router.replace(next); router.refresh(); }}
      />
    );
  }

  return (
    <form className="acct-form" onSubmit={submit}>
      {/* External (Supabase Auth): OAuth redirectTo must match the configured redirect allowlist, so default /account omits query parameters. */}
      <GoogleButton next={next === "/account" ? undefined : next} />
      {googleFailed && !failed && <p role="alert" className="acct-alert">We could not sign you in with Google. Try again, or use your email and password.</p>}
      {failed && <p role="alert" className="acct-alert">{signInFailureText(failed)}</p>}
      <Field id="s-email" label="Email">
        <input id="s-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field id="s-password" label="Password">
        <input id="s-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Submit busy={busy}>Sign in <span className="arr">→</span></Submit>
      <button className="btn ghost" type="button" onClick={() => { setFailed(null); setShowCode(true); }}>Email me a sign-in code instead</button>
      <p className="small">No password, or made your account on a phone? Use a sign-in code. <Link href="/sign-in/reset">Forgot your password?</Link></p>
      <p className="small">New here? <Link href="/start">Create an account</Link></p>
    </form>
  );
}

function startView(state: Exclude<StartState, { kind: "wait" }>, name: string, when: string): { label: string; note: ReactNode; status: string } {
  switch (state.kind) {
    case "resume":
      return { label: "Continue test", note: <>The answers are saved. {name} can continue until <When at={state.resumeUntil} text={when} />.</>, status: "in_progress" };
    case "finish":
      return { label: "Finish test", note: <>All of {name}&apos;s answers are in, but the test was not sent. Open it to finish. The report then comes by email.</>, status: "finish" };
    case "expired":
      return { label: "Start again", note: "The last test closed before a report could be made. The new test has new questions.", status: "expired" };
    case "start":
      return state.retake
        ? { label: "Start test", note: "The next test is open. It has new questions.", status: "retake" }
        : { label: "Start test", note: null, status: "new" };
  }
}

export function StartTest({ childId, name, state, report, when, late = false, lateShown = false }: { childId: string; name: string; state: StartState; report?: string; when: string; late?: boolean; lateShown?: boolean }) {
  const noteId = useId();
  if (state.kind === "wait") {
    if (!report) {
      return (
        <span className="small acct-done">
          {lateShown
            ? <>Test done.</>
            : late
              ? <>Test done. {name}&apos;s new result is taking longer than it should. Please email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a> and we will look into it.</>
              : <>Test done. The report comes by email.</>}
          {" "}The next test opens at <When at={state.opensAt} text={when} />.
        </span>
      );
    }
    return (
      <span className="acct-start">
        <Link className="btn ghost" href={report}>See the report <span className="sr-only">for {name}</span> <span className="arr">→</span></Link>
        <span className="small">The next test opens at <When at={state.opensAt} text={when} />.</span>
      </span>
    );
  }
  const { label, note, status } = startView(state, name, when);
  return (
    <span className="acct-start">
      <Link className="btn" href={`/account/test/${childId}`} aria-describedby={note ? noteId : undefined} onClick={() => track("test_start_click", { status })}>
        {label} <span className="sr-only">for {name}</span> <span className="arr">→</span>
      </Link>
      {note && <span id={noteId} className="small">{note}</span>}
      {report && <Link className="small" href={report}>See the last report<span className="sr-only"> for {name}</span></Link>}
    </span>
  );
}

export function SignOut() {
  const router = useRouter();
  return (
    <button className="acct-link" type="button" onClick={async () => {
      if (!(await mayActAsParent())) return;
      await browserClient().auth.signOut();
      router.replace("/sign-in");
    }}>
      Sign out
    </button>
  );
}

export function TrackOnce({ event, props }: { event: string; props?: Record<string, string> }) {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    track(event, props);
  }, [event, props]);
  return null;
}

const GOOGLE_G = (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);

export function GoogleButton({ next }: { next?: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const go = async () => {
    setBusy(true);
    setFailed(false);
    track("google_start");
    if (window.location.pathname === "/start") markAdStep("google_start");
    const callback = `${window.location.origin}/auth/callback${next ? `?next=${encodeURIComponent(next)}` : ""}`;
    const { error } = await browserClient().auth.signInWithOAuth({ provider: "google", options: { redirectTo: callback } });
    if (error) {
      track("google_failed", { code: error.code ?? "unknown" });
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <div className="acct-google">
      <button className="btn ghost" type="button" onClick={go} disabled={busy} aria-busy={busy}>{GOOGLE_G} Continue with Google</button>
      {failed && <p role="alert" className="acct-alert">We could not open Google sign-in. Try again, or use your email.</p>}
      <p className="acct-or"><span>or use your email</span></p>
    </div>
  );
}

export function FinishAccount({ name: googleName, email, needsPassword }: { name: string; email: string; needsPassword: boolean }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(googleName);
  const [telephone, setTelephone] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [child, setChild] = useState<ChildInput>(FIRST_CHILD);
  const [errors, setErrors] = useState<SignupErrors>({});
  const [failure, setFailure] = useState<AccountError | null>(null);
  const [busy, setBusy] = useState(false);
  const channel = needsPassword ? "email" : "google";
  const [promoCode, setPromoCode] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const next: SignupErrors = {
      name: name.trim().length < 2,
      telephone: !normalizePhone(telephone),
      password: needsPassword && !validPassword(password),
      child: !child.firstName.trim(),
      province: !child.province,
    };
    setErrors(next);
    setFailure(null);
    const firstBad = (["name", "telephone", "password", "child", "province"] as const).find((k) => next[k]);
    if (firstBad) {
      const at = firstBad === "child" ? "c-first" : firstBad === "province" ? "c-province" : firstBad;
      form.current?.querySelector<HTMLElement>(`#f-${at}`)?.focus();
      return;
    }
    setBusy(true);
    const res = await post("/api/account/finish", {
      name: name.trim(), phone: telephone, child: { ...child, firstName: child.firstName.trim() }, source: collectSource(),
      ...(needsPassword ? { password } : {}),
      ...(promoCode.trim() && { promoCode }),
    });
    if (!res.ok) {
      track("account_signup_failed", { code: res.error ?? "unknown", channel });
      setFailure(res.error ?? "store_failed");
      if (res.error === "weak_password") {
        setErrors({ password: true });
        form.current?.querySelector<HTMLInputElement>("#f-password")?.focus();
      }
      setBusy(false);
      return;
    }
    if (!res.existing) track("account_created", { curriculum: child.province, channel });
    router.replace(res.paused === true ? SIGNUP_PAUSE_PATH : goalsPath(res.linkSent ? "/account?sent=1" : "/account"));
    router.refresh();
  };

  return (
    <form ref={form} className="acct-form" onSubmit={submit} noValidate>
      {failure && <p role="alert" className="acct-alert">{errorText(failure)}</p>}
      {!failure && Object.values(errors).some(Boolean) && <p role="alert" className="acct-alert">{errorText("invalid")}</p>}
      <fieldset>
        <legend>About you</legend>
        <p className="small">Signed in as <b>{email}</b>.</p>
        <Field id="f-name" label="Your name" bad={errors.name} error="Enter your name.">
          <input id="f-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!errors.name} aria-describedby={described("f-name", errors.name)} />
        </Field>
        <Field id="f-telephone" label="Phone number" bad={errors.telephone} error="Enter a valid Canadian or US phone number.">
          <input id="f-telephone" type="tel" autoComplete="tel" required value={telephone} onChange={(e) => setTelephone(e.target.value)} aria-invalid={!!errors.telephone} aria-describedby={described("f-telephone", errors.telephone)} />
        </Field>
        {needsPassword && (
          <Field id="f-password" label="Choose a password" bad={errors.password} error={failure === "weak_password" ? "Choose a different password." : `Use ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`} hint={`At least ${PASSWORD_MIN} characters. You sign in with it next time.`}>
            <span className="pw">
              <input id="f-password" type={showPassword ? "text" : "password"} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!errors.password} aria-describedby={described("f-password", errors.password, true)} />
              <button type="button" onClick={() => setShowPassword((s) => !s)} aria-controls="f-password" aria-pressed={showPassword}>{showPassword ? "Hide" : "Show"}</button>
            </span>
          </Field>
        )}
      </fieldset>
      <fieldset>
        <legend>Your child</legend>
        <ChildFields prefix="f-c" value={child} onChange={setChild} bad={errors.child} badProvince={errors.province} />
      </fieldset>
      <PromoCodeField id="f-promo-code" value={promoCode} onChange={setPromoCode} />
      <Submit busy={busy}>Finish <span className="arr">→</span></Submit>
      <p className="small">We use your details to run your child&apos;s assessment and to contact you. Read our <Link href="/privacy">privacy policy</Link> and <Link href="/terms">terms</Link>.</p>
    </form>
  );
}

type LinkSend = "idle" | "busy" | "sent" | AccountError;

function linkSendText(state: LinkSend): ReactNode {
  if (state === "sent") return "Sent. Open the email on the laptop or tablet.";
  if (state === "too_many") return "You asked for many links in the last hour. Use the newest email, or try again in an hour.";
  if (state === "signed_out") return errorText("signed_out");
  if (state === "invalid") return <>We cannot send a new link from this one. <Link href="/sign-in">Sign in</Link> with your email and password, or with Google.</>;
  return <>We could not send the email. Try again in a moment. If this keeps happening, email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</>;
}

function useLinkSend(body: { childId: string } | { token: string }) {
  const [state, setState] = useState<LinkSend>("idle");
  const send = async () => {
    if (state === "busy") return;
    setState("busy");
    const res = await post("/api/account/sign-in-link", body);
    if (res.ok) {
      track("sign_in_link_sent", { src: "childId" in body ? "phone" : "old_link" });
      setState("sent");
    } else {
      track("sign_in_link_failed", { code: res.error ?? "unknown" });
      setState(res.error ?? "send_failed");
    }
  };
  return [state, send] as const;
}

export function SendLink({ childId, name, sent }: { childId: string; name: string; sent?: boolean }) {
  const [state, send] = useLinkSend({ childId });
  const shown = state === "idle" && sent ? "sent" : state;
  return (
    <span className="acct-start">
      <button className="btn ghost" type="button" onClick={send} disabled={shown === "busy"} aria-busy={shown === "busy"}>
        {shown === "sent" ? "Send the link again" : "Email me the link"} <span className="sr-only">for {name}</span>
      </button>
      {shown !== "idle" && shown !== "busy" && <span className="small" role="status">{linkSendText(shown)}</span>}
    </span>
  );
}

export function ResendLink({ token }: { token: string }) {
  const [state, send] = useLinkSend({ token });
  if (state === "sent") return <p role="status" className="acct-alert">We sent a new link to your email. Open it on the laptop or tablet your child will use.</p>;
  return (
    <div className="acct-form">
      {state !== "idle" && state !== "busy" && <p role="alert" className="acct-alert">{linkSendText(state)}</p>}
      <button className="btn" type="button" onClick={send} disabled={state === "busy"} aria-busy={state === "busy"}>
        {state === "busy" ? <span className="spin" aria-label="Sending" /> : <>Send a new link <span className="arr">→</span></>}
      </button>
    </div>
  );
}

export function ResetRequest({ expired }: { expired: boolean }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "sent" | "wait" | "bad">("idle");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (state === "busy") return;
    if (!EMAIL.test(email.trim())) {
      setState("bad");
      return;
    }
    setState("busy");
    const { error } = await browserClient().auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: `${window.location.origin}/auth/confirm?next=/account/password`,
    });
    // External (Supabase Auth): rate-limits password reset emails to one per minute per email address.
    if (error?.status === 429) {
      setState("wait");
      return;
    }
    if (error) console.error("[account] reset failed", error.code);
    track("password_reset_request");
    setState("sent");
  };

  if (state === "sent") {
    return (
      <div className="acct-form">
        <p role="status" className="acct-alert">If an account uses <b>{email.trim()}</b>, we sent it a link to choose a new password. Check your email.</p>
        <p className="small"><Link href="/sign-in">Back to sign in</Link></p>
      </div>
    );
  }
  return (
    <form className="acct-form" onSubmit={submit} noValidate>
      {expired && state === "idle" && <p role="alert" className="acct-alert">That link has expired or was already used. Send a new one.</p>}
      {state === "wait" && <p role="alert" className="acct-alert">We just sent an email. Wait a minute, then try again.</p>}
      <Field id="r-email" label="Email" bad={state === "bad"} error="Enter a valid email.">
        <input id="r-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={state === "bad"} aria-describedby={described("r-email", state === "bad")} />
      </Field>
      <Submit busy={state === "busy"}>Email me a link <span className="arr">→</span></Submit>
      <p className="small"><Link href="/sign-in">Back to sign in</Link></p>
    </form>
  );
}

export function NewPassword() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (password.length < PASSWORD_MIN) {
      setError(`Use at least ${PASSWORD_MIN} characters.`);
      return;
    }
    setBusy(true);
    setError(null);
    if (!(await mayActAsParent())) return;
    const { error: updateError } = await browserClient().auth.updateUser({ password });
    if (updateError) {
      track("password_change_failed", { code: updateError.code ?? "unknown" });
      setError(updateError.code === "same_password" ? "This is your current password. Choose a different one."
        : updateError.code === "weak_password" ? errorText("weak_password")
        : updateError.status === 401 || updateError.code === "reauthentication_needed" ? errorText("signed_out")
        : updateError.code === "current_password_required" ? errorText("password_change_blocked")
        : errorText("store_failed"));
      setBusy(false);
      return;
    }
    track("password_changed");
    router.replace("/account?password=1");
    router.refresh();
  };

  return (
    <form className="acct-form" onSubmit={submit} noValidate>
      {error && <p role="alert" className="acct-alert">{error}</p>}
      <Field id="n-password" label="New password" hint={`At least ${PASSWORD_MIN} characters.`}>
        <span className="pw">
          <input id="n-password" type={show ? "text" : "password"} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="h-n-password" />
          <button type="button" onClick={() => setShow((s) => !s)} aria-controls="n-password" aria-pressed={show}>{show ? "Hide" : "Show"}</button>
        </span>
      </Field>
      <Submit busy={busy}>Save password <span className="arr">→</span></Submit>
    </form>
  );
}

export function PinForm({ isSet, next = "/account?pin=1" }: { isSet: boolean; next?: string }) {
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);
  const digits = (value: string) => value.replace(/\D/g, "").slice(0, 4);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!/^\d{4}$/.test(pin) || (isSet && !/^\d{4}$/.test(current))) {
      setError("Use exactly 4 digits.");
      return;
    }
    setBusy(true);
    setError(null);
    let answer: PinFormResult & RetryTime;
    try {
      const res = await fetch("/api/account/pin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(isSet ? { pin, current } : { pin }) });
      if (res.status === 423) window.location.replace(DESK_HOME);
      answer = (await res.json()) as PinFormResult & RetryTime;
    } catch {
      answer = { ok: false, error: "unavailable" };
    }
    if (answer.ok) {
      track(isSet ? "pin_changed" : "pin_set");
      router.replace(next);
      router.refresh();
      return;
    }
    setBusy(false);
    switch (answer.error) {
      case "wrong":
        setError(`That is not your current PIN. You have ${answer.attemptsLeft} ${answer.attemptsLeft === 1 ? "try" : "tries"} left.`);
        break;
      case "locked":
        setError(<>Too many wrong tries. Try again after <When at={answer.retryAt} text={answer.retryWhen ?? "a few minutes"} />.</>);
        break;
      case "invalid":
        setError("Use exactly 4 digits.");
        break;
      case "current_required":
        setError("Enter your current PIN first.");
        break;
      case "signed_out":
        setError(errorText("signed_out"));
        break;
      default:
        setError(errorText("store_failed"));
    }
  };

  return (
    <form className="acct-form" onSubmit={submit} noValidate>
      {error && <p role="alert" className="acct-alert">{error}</p>}
      {isSet && (
        <Field id="p-current" label="Current PIN">
          <input id="p-current" type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={current} onChange={(e) => setCurrent(digits(e.target.value))} />
        </Field>
      )}
      <Field id="p-new" label={isSet ? "New PIN" : "PIN"} hint="4 digits. Do not share it with your child.">
        <input id="p-new" type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={pin} onChange={(e) => setPin(digits(e.target.value))} aria-describedby="h-p-new" />
      </Field>
      <Submit busy={busy}>{isSet ? "Change PIN" : "Save PIN"} <span className="arr">→</span></Submit>
    </form>
  );
}

export function SaveTimeZone() {
  useEffect(() => {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!timeZone) return;
    void fetch("/api/account/time-zone", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ timeZone }) }).catch(() => {});
  }, []);
  return null;
}
