"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { Field, Submit, described, errorText, post } from "@/components/account";
import { ChildFields } from "@/components/account-child-fields";
import { codeNoteText, sendEmailCode, verifyEmailCode, type CodeNote } from "@/components/email-code-form";
import { GoogleButton } from "@/components/google-button";
import { useSignupFocus } from "@/hooks/use-signup-focus";
import { PASSWORD_MAX, PASSWORD_MIN, validPassword, type AccountError, type ChildInput } from "@/lib/account";
import { markAdStep } from "@/lib/ad-visit-steps";
import { goalsPath } from "@/lib/child-goals";
import { normalizePhone } from "@/lib/phone-number";
import { EMAIL, type CurriculumId } from "@/lib/signup";
import { SIGNUP_PAUSE_PATH } from "@/lib/signup-pause-path";
import { activeSignupPromoCode } from "@/lib/signup-promo";
import { track } from "@/lib/track";
import { SOURCE_STORAGE_KEY, VISIT_STORAGE_KEY, visitSource } from "@/lib/visit-source";

function collectSource() {
  let stored: string | null = null;
  let visitId: string | null = null;
  try {
    stored = sessionStorage.getItem(SOURCE_STORAGE_KEY);
    visitId = sessionStorage.getItem(VISIT_STORAGE_KEY);
  } catch { }
  return visitSource({ search: window.location.search, referrer: document.referrer, stored, visitId });
}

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

type SignupErrors = Partial<Record<"name" | "email" | "telephone" | "password" | "child" | "province", boolean>>;

export function AccountSignup({ phone = false }: { phone?: boolean }) {
  const router = useRouter();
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

  const { form, codeInput } = useSignupFocus(step, proved);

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
