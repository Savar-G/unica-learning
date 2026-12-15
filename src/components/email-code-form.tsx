"use client";

import { useCallback, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { isValidEmail } from "@/lib/input-validation";
import { browserClient } from "@/lib/supabase-browser";
import { track } from "@/lib/track";

/** Whether "Email me a code" may send to this trimmed, lowercased address. */
export const isSendableEmail = (email: string) => isValidEmail(email);

export type CodeNote = null | "sent_again" | "wait" | "bad" | "expired" | "too_many" | "check_failed" | "send_failed";

export function codeNoteText(note: Exclude<CodeNote, null>): ReactNode {
  switch (note) {
    case "sent_again":
      return "We sent a new code. Use the code in the newest email.";
    case "wait":
      // Supabase gives the same answer for its one-email-a-minute rule and for the project's hourly email limit, so
      // this text does not say that a code was sent.
      return "We cannot send a new code right now. If an email from us already has a code, enter it here. If not, wait a few minutes, then send a new code.";
    case "bad":
      return "Enter the code from the email. It has only numbers.";
    case "expired":
      return "This code is not correct, or it has expired. Check that you used the newest email, or send a new code.";
    case "too_many":
      return "Too many tries. Wait a few minutes, then send a new code.";
    case "check_failed":
      return <>We could not check the code. Try again in a moment. If this keeps happening, email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</>;
    case "send_failed":
      return <>We could not send the email. Check the email address and try again. If this keeps happening, email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</>;
  }
}

export async function sendEmailCode(email: string, allowNewAccount: boolean): Promise<"sent" | "no_account" | "wait" | "failed"> {
  const { error } = await browserClient().auth.signInWithOtp({ email, options: { shouldCreateUser: allowNewAccount } });
  if (!error) return "sent";
  if (error.status === 429) return "wait";
  if (!allowNewAccount && (error.code === "otp_disabled" || error.code === "signup_disabled" || error.code === "user_not_found")) return "no_account";
  console.error("[account] sign-in code send failed", error.code);
  return "failed";
}

export const verifyEmailCode = (email: string, token: string) =>
  browserClient().auth.verifyOtp({ email, token, type: "email" });

interface EmailCodeProps {
  email: string;
  onEmail: (email: string) => void;
  onVerified: (account: { parentId: string; email: string }) => void;
  allowNewAccount?: boolean;
  intro?: string;
  before?: ReactNode;
  onPassword?: () => void;
  /** False where the screen's heading keeps focus (the placement End screen, D12). */
  focusOnShow?: boolean;
  /** "Email me a code" stays disabled until the email is valid (the placement parent steps, P2). */
  requireValidEmail?: boolean;
  /** The server sent a code to the email, first or again (the placement funnel, UNI-332). Never given the address. */
  onCodeRequested?: () => void;
}

/** Shared by normal sign-in and report save. The code is verified on the device that requested it. */
export function EmailCodeForm({ email, onEmail, onVerified, allowNewAccount = false, intro, before, onPassword, focusOnShow = true, requireValidEmail = false, onCodeRequested }: EmailCodeProps) {
  const instanceId = useId();
  const id = allowNewAccount ? instanceId : "s";
  const hint = intro ?? "We email you a code. Enter it here to sign in. No password needed.";
  const [enter, setEnter] = useState(false);
  const [code, setCode] = useState("");
  const [note, setNote] = useState<CodeNote>(null);
  const [emailBad, setEmailBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const lastSent = useRef(0);
  const cleanEmail = email.trim().toLowerCase();
  const canSend = !busy && (!requireValidEmail || isSendableEmail(cleanEmail));
  const codeInput = useRef<HTMLInputElement>(null);
  const focusCode = useCallback((node: HTMLInputElement | null) => { codeInput.current = node; node?.focus(); }, []);
  const emailInput = useRef<HTMLInputElement>(null);
  const returning = useRef(false);
  const focusEmail = useCallback((node: HTMLInputElement | null) => { emailInput.current = node; if (focusOnShow || returning.current) node?.focus(); }, [focusOnShow]);

  const send = async (again: boolean) => {
    if (busy) return;
    setNote(null);
    if (!isSendableEmail(cleanEmail)) {
      setEmailBad(true);
      emailInput.current?.focus();
      return;
    }
    if (again && Date.now() - lastSent.current < 60_000) {
      setNote("wait");
      return;
    }
    setEmailBad(false);
    setBusy(true);
    lastSent.current = Date.now();
    const sent = await sendEmailCode(cleanEmail, allowNewAccount).catch(() => "failed" as const);
    setBusy(false);
    track(sent === "failed" ? "sign_in_code_failed" : "sign_in_code_sent", sent === "failed" ? { code: "send" } : { status: sent === "sent" && again ? "again" : sent });
    // Only a code the server sent counts (UNI-332): a failed or refused request is no email entered, so a retry can still count.
    if (sent === "sent") onCodeRequested?.();
    if (sent === "failed") setNote("send_failed");
    else {
      setNote(sent === "wait" ? "wait" : again ? "sent_again" : null);
      if (!again) {
        setCode("");
        setEnter(true);
      }
    }
  };

  const confirm = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const token = code.replace(/\s/g, "");
    if (!/^\d{6,10}$/.test(token)) {
      setNote("bad");
      codeInput.current?.focus();
      return;
    }
    setBusy(true);
    setNote(null);
    const verified = await verifyEmailCode(cleanEmail, token).catch(() => null);
    setBusy(false);
    const user = verified?.data?.user;
    if (!verified?.error && user?.email) {
      track("sign_in", { channel: "code" });
      onVerified({ parentId: user.id, email: user.email });
      return;
    }
    const error = verified?.error;
    const why = error?.status === 429 ? "too_many" : error?.code === "otp_expired" || error?.status === 403 ? "expired" : "check_failed";
    track("sign_in_code_failed", { code: why });
    setNote(why);
    codeInput.current?.focus();
  };

  if (enter) {
    const bad = note === "bad" || note === "expired";
    return (
      <form className="acct-form" onSubmit={confirm} noValidate>
        <p role="status" className="acct-alert">
          {note === "wait" || allowNewAccount
            ? <>To sign in as <b>{cleanEmail}</b>, enter the code from our email here.</>
            : <>If <b>{cleanEmail}</b> has an account, we sent a code to it. Enter the code here to sign in.</>}
        </p>
        <div className={`fld${bad ? " bad" : ""}`}>
          <label htmlFor={`${id}-code`}>Code from the email</label>
          <input
            ref={focusCode}
            id={`${id}-code`}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={12}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            aria-invalid={bad}
            aria-describedby={note ? `${id}-note` : undefined}
          />
        </div>
        {note && <p id={`${id}-note`} role={note === "sent_again" ? "status" : "alert"} className="acct-alert">{codeNoteText(note)}</p>}
        <button className="btn" type="submit" disabled={busy} aria-busy={busy}>{busy ? <span className="spin" aria-label="Saving" /> : <>Sign in <span className="arr">→</span></>}</button>
        <p className="small">
          No email? Check your spam folder, or{" "}
          <button className="acct-link" type="button" onClick={() => void send(true)} disabled={busy}>send a new code</button>.{" "}
          <button className="acct-link" type="button" disabled={busy} onClick={() => { returning.current = true; setEnter(false); setNote(null); }}>Use a different email</button>
        </p>
        {!allowNewAccount && <p className="small">New here? <Link href="/start">Create an account</Link></p>}
      </form>
    );
  }

  return (
    <form className="acct-form" onSubmit={(e) => { e.preventDefault(); void send(false); }} noValidate>
      {before}
      {note && <p role="alert" className="acct-alert">{codeNoteText(note)}</p>}
      <div className={`fld${emailBad ? " bad" : ""}`}>
        <label htmlFor={`${id}-email`}>Email</label>
        <input ref={focusEmail} id={`${id}-email`} type="email" autoComplete="email" required value={email} onChange={(e) => onEmail(e.target.value)} aria-invalid={emailBad} aria-describedby={emailBad ? `${id}-email-error ${id}-hint` : `${id}-hint`} />
        <span className="hint" id={`${id}-hint`}>{hint}</span>
        {emailBad && <span className="err" id={`${id}-email-error`}>Enter a valid email.</span>}
      </div>
      <button className="btn" type="submit" disabled={!canSend} aria-busy={busy}>{busy ? <span className="spin" aria-label="Saving" /> : <>Email me a code <span className="arr">→</span></>}</button>
      {onPassword && <p className="small"><button className="acct-link" type="button" onClick={onPassword}>Sign in with your password instead</button></p>}
      {!allowNewAccount && <p className="small">New here? <Link href="/start">Create an account</Link></p>}
    </form>
  );
}
