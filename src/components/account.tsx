"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { FamilyTime as When } from "@/components/family-time";
import { PASSWORD_MIN, type AccountError, type AccountResult } from "@/lib/account";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { DESK_HOME } from "@/lib/desk-guard";
import type { RetryTime } from "@/lib/family-time";
import type { PinFormResult } from "@/lib/parent-pin-server";
import { track } from "@/lib/track";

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

export function Field({ id, label, bad, error, hint, children }: { id: string; label: string; bad?: boolean; error?: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className={`fld${bad ? " bad" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <span className="hint" id={`h-${id}`}>{hint}</span>}
      {error && <span className="err" id={`e-${id}`}>{error}</span>}
    </div>
  );
}

export const described = (id: string, bad: boolean | undefined, hint = false) =>
  [hint && `h-${id}`, bad && `e-${id}`].filter(Boolean).join(" ") || undefined;

export function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button className="btn" type="submit" disabled={busy} aria-busy={busy}>
      {busy ? <span className="spin" aria-label="Saving" /> : children}
    </button>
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
