"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { DeskTop, focusOnShow } from "@/components/placement-v2-desk";
import { assessmentWaitlistMessage } from "@/lib/assessment-v2-attempt/live-levels";

export function AssessmentWaitlist({ grade, onBack }: { grade: number; onBack: () => void }) {
  const router = useRouter();
  const pending = useRef(false);
  const [state, setState] = useState<"ready" | "saving" | "joined" | "failed" | "open">("ready");

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const fields = new FormData(event.currentTarget);
    pending.current = true;
    setState("saving");
    try {
      const response = await fetch("/api/assessment-v2/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: fields.get("email"), grade, promoCode: fields.get("promoCode") }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 409) setState("open");
      else setState(response.status === 200 && (await response.json())?.ok === true ? "joined" : "failed");
    } catch {
      setState("failed");
    } finally {
      pending.current = false;
    }
  }

  function startAssessment() {
    router.replace("/start/test");
    router.refresh();
    onBack();
  }

  return <>
    <DeskTop right={<button type="button" className="pv2-quiet" onClick={onBack}>← Back</button>} />
    <main className="pv2-desk-main pv2-solo pv2-enter">
      <section className="pv2-parent-card">
        <h1 className="pv2-parent-h2" ref={focusOnShow} tabIndex={-1}>
          {assessmentWaitlistMessage(grade)}
        </h1>
        {state === "joined" ? <p role="status" ref={focusOnShow} tabIndex={-1}>You are on the waitlist.</p> :
          state === "open" ? <button type="button" className="pv2-btn" onClick={startAssessment}>Start the assessment →</button> :
            <form className="pv2-parent-form ph-no-capture" onSubmit={join}>
              <div className="pv2-field">
                <label className="pv2-label" htmlFor="pv2-waitlist-email">Your email</label>
                <input className="pv2-input" id="pv2-waitlist-email" name="email" type="email" autoComplete="email" maxLength={254} required />
              </div>
              <div className="pv2-field">
                <label className="pv2-label" htmlFor="pv2-waitlist-promo">Promo code (optional)</label>
                <input className="pv2-input" id="pv2-waitlist-promo" name="promoCode" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={30} />
              </div>
              {state === "failed" && <p className="pv2-error" role="alert">We could not add you to the waitlist. Try again.</p>}
              <button type="submit" className="pv2-btn" disabled={state === "saving"}>{state === "saving" ? "Joining the waitlist…" : "Join the waitlist"}</button>
            </form>}
      </section>
    </main>
  </>;
}
