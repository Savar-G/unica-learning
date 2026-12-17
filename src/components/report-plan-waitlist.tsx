"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { Province } from "@/lib/assessment";
import type { ReportSrc } from "@/lib/next-step";
import { joinReportWaitlist, reportStepSignInPath } from "./report-next-request";
import { ReportCardSection } from "./report-v2-section";

export interface ReportPlanWaitlistState {
  reportId: string;
  province: Province;
  src: ReportSrc;
  joined: boolean;
}

/** The height of the tallest match that stays on screen while the page scrolls. A hidden one has none. */
const pinnedHeight = (selector: string) => Math.max(0, ...[...document.querySelectorAll(selector)].map((element) =>
  ["sticky", "fixed"].includes(getComputedStyle(element).position) ? Math.ceil(element.getBoundingClientRect().height) : 0));

/** Scrolls only when part of the message is hidden by the header, the dashboard's bottom bar or the open cookie panel (--ck-space). */
function reveal(message: HTMLElement | null) {
  if (!message) return;
  message.style.scrollMarginBlockStart = `${pinnedHeight(".pd-top, .support-root > .nav")}px`;
  message.style.scrollMarginBlockEnd = `calc(var(--ck-space, 0px) + ${pinnedHeight(".pd-bar") + 12}px)`;
  message.scrollIntoView({ block: "nearest" });
}

export function ReportPlanWaitlist({ state, id, title, heading, label, joinedTitle, joinedMessage, children }: {
  state: ReportPlanWaitlistState;
  id: string;
  title: string | null;
  heading: string | null;
  label: string;
  joinedTitle: string;
  joinedMessage: string | null;
  children?: ReactNode;
}) {
  const router = useRouter();
  const [result, setResult] = useState<"idle" | "joining" | "joined" | "error">("idle");
  const sending = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const confirmation = useRef<HTMLDivElement>(null);
  const failure = useRef<HTMLParagraphElement>(null);
  const joined = state.joined || result === "joined";
  const busy = result === "joining";

  function showOutcome(outcome: "joined" | "error") {
    // Draw the message first, so it can be measured.
    flushSync(() => setResult(outcome));
    // The button is disabled while joining, which drops its focus. Leave focus alone if the parent has moved it since.
    if (document.activeElement === document.body || document.activeElement === button.current) {
      (outcome === "joined" ? confirmation : button).current?.focus({ preventScroll: true });
    }
    reveal((outcome === "joined" ? confirmation : failure).current);
  }

  async function startPlan() {
    if (joined) {
      confirmation.current?.focus({ preventScroll: true });
      reveal(confirmation.current);
      return;
    }
    if (sending.current) return;
    sending.current = true;
    setResult("joining");
    try {
      const outcome = await joinReportWaitlist(state.reportId, state.src, state.province);
      if (outcome === "signed_out") {
        setResult("idle");
        router.push(reportStepSignInPath());
        return;
      }
      showOutcome(outcome === "error" ? "error" : "joined");
    } finally {
      sending.current = false;
    }
  }

  return <>
    <ReportCardSection id={id} name="next" title={title} tone="action">
      <div className="report-v2-next">
        <h3>{heading}</h3>
        <button ref={button} type="button" className="report-v2-action" onClick={startPlan} aria-busy={busy || undefined} disabled={busy}>
          {label}
        </button>
        {children}
      </div>
    </ReportCardSection>
    <div ref={confirmation} tabIndex={-1} role="status" className={joined ? "report-v2-plan-feedback" : "sr-only"}>
      {joined && <>
        <h3>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <circle cx="10" cy="10" r="8" />
            <path d="m6.5 10 2.3 2.3 4.7-4.7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {joinedTitle}
        </h3>
        <p>{joinedMessage}</p>
      </>}
    </div>
    {result === "error" && <p ref={failure} role="alert" className="report-v2-plan-feedback">We couldn’t add you to the waitlist. Select Start Plan to try again.</p>}
  </>;
}
