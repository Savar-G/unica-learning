"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { DeskTop, focusOnShow } from "@/components/placement-v2-desk";
import { assessmentWaitlistMessage } from "@/lib/assessment-v2-attempt/live-levels";
import type { PromoCodeProblem } from "@/lib/signup-promo";

const PROMO_CODE_ERRORS: Record<PromoCodeProblem, string> = {
  unknown: "We couldn’t find that promo code. Check it or remove it to join the waitlist.",
  expired: "This offer ended on December 31. You can still join the waitlist without a code.",
};

function readJoinReply(reply: unknown): "joined" | PromoCodeProblem | null {
  if (typeof reply !== "object" || reply === null) return null;
  if ("ok" in reply && reply.ok === true) return "joined";
  return "promoProblem" in reply && (reply.promoProblem === "unknown" || reply.promoProblem === "expired") ? reply.promoProblem : null;
}

export function AssessmentWaitlist({ grade, onBack }: { grade: number; onBack: () => void }) {
  const router = useRouter();
  const pending = useRef(false);
  const promoInput = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"ready" | "saving" | "joined" | "failed" | "open">("ready");
  const [promoProblem, setPromoProblem] = useState<PromoCodeProblem | null>(null);

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const fields = new FormData(event.currentTarget);
    pending.current = true;
    setState("saving");
    setPromoProblem(null);
    try {
      const response = await fetch("/api/assessment-v2/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: fields.get("email"), grade, promoCode: fields.get("promoCode") }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 409) {
        setState("open");
        return;
      }
      const reply = readJoinReply(await response.json());
      if (response.status === 422 && reply && reply !== "joined") {
        setState("ready");
        setPromoProblem(reply);
        promoInput.current?.focus();
      } else setState(response.status === 200 && reply === "joined" ? "joined" : "failed");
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
                <input className="pv2-input" id="pv2-waitlist-promo" name="promoCode" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={30}
                  ref={promoInput} onChange={() => setPromoProblem(null)} aria-invalid={promoProblem !== null} aria-describedby={promoProblem ? "pv2-waitlist-promo-error" : undefined} />
                {promoProblem && <p className="pv2-error" id="pv2-waitlist-promo-error" role="alert">{PROMO_CODE_ERRORS[promoProblem]}</p>}
              </div>
              {state === "failed" && <p className="pv2-error" role="alert">We could not add you to the waitlist. Try again.</p>}
              <button type="submit" className="pv2-btn" disabled={state === "saving"}>{state === "saving" ? "Joining the waitlist…" : "Join the waitlist"}</button>
            </form>}
      </section>
    </main>
  </>;
}
