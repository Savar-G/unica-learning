"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { Field, Submit, described, errorText } from "@/components/account";
import { mayActAsParent } from "@/components/desk-guard";
import { EmailCodeForm } from "@/components/email-code-form";
import { GoogleButton } from "@/components/google-button";
import { PASSWORD_MIN, signInFailure, type SignInFailure } from "@/lib/account";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { EMAIL } from "@/lib/signup";
import { browserClient } from "@/lib/supabase-browser";
import { track } from "@/lib/track";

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
