"use client";

// "Email me a link to finish later" under the answer pad (UNI-321, design UNI-320). The server sends the link once and
// keeps no address (UNI-317); a refusal shows the server's own sentence. Nothing is sent again by itself.
import { useCallback, useId, useRef, useState } from "react";
import { sendResumeLink, type AttemptRef } from "@/lib/assessment-v2-attempt/test-client";

export const FINISH_LATER = "Email me a link to finish later";
const SEND_FAILED = "The link could not be sent. Try again in a minute.";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Sending = { state: "idle" } | { state: "sending" } | { state: "sent"; to: string } | { state: "failed"; message: string };

export function FinishLater({ attempt }: { attempt: AttemptRef }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState<Sending>({ state: "idle" });
  const valid = EMAIL.test(email.trim());
  const focusOnOpen = useCallback((node: HTMLInputElement | null) => node?.focus({ preventScroll: true }), []);
  const send = async () => {
    if (!valid || sending.state === "sending") return;
    setSending({ state: "sending" });
    const sent = await sendResumeLink(attempt, email.trim());
    setSending(sent.ok ? { state: "sent", to: email.trim() } : { state: "failed", message: sent.message ?? SEND_FAILED });
  };
  return (
    <div className="pv2-later" data-part="finish-later" onKeyDown={(e) => { if (e.key === "Escape" && open) { setOpen(false); trigger.current?.focus(); } }}>
      <button ref={trigger} type="button" className="pv2-link" aria-expanded={open} aria-controls={`${id}-pop`} onClick={() => setOpen((o) => !o)}>
        {FINISH_LATER}
      </button>
      {open && (
        <div id={`${id}-pop`} className="pv2-pop" role="dialog" aria-label="Finish later">
          {sending.state === "sent" ? (
            <p className="pv2-pop-sent" role="status">
              <i aria-hidden="true" />
              Link sent to {sending.to}. It opens the test where you stopped.
            </p>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
              <label className="pv2-pop-label" htmlFor={`${id}-email`}>We email a parent a link. Every answer so far stays saved.</label>
              <div className="pv2-pop-row">
                <input
                  id={`${id}-email`}
                  ref={focusOnOpen}
                  className="pv2-input pv2-input-sm"
                  type="email"
                  placeholder="Parent email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <button type="submit" className="pv2-btn pv2-btn-sm" disabled={!valid || sending.state === "sending"}>Send link</button>
              </div>
              {sending.state === "failed" && <p className="pv2-error" role="alert">{sending.message}</p>}
            </form>
          )}
        </div>
      )}
    </div>
  );
}
