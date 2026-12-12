"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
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

export function ReportPlanWaitlist({ state, id, title, heading, description, label, joinedTitle, joinedMessage, children }: {
  state: ReportPlanWaitlistState;
  id: string;
  title: string | null;
  heading: string | null;
  description?: string | null;
  label: string;
  joinedTitle: string;
  joinedMessage: string | null;
  children?: ReactNode;
}) {
  const router = useRouter();
  const [result, setResult] = useState<"idle" | "joining" | "joined" | "error">("idle");
  const sending = useRef(false);
  const confirmation = useRef<HTMLDivElement>(null);
  const joined = state.joined || result === "joined";
  const busy = result === "joining";

  async function startPlan() {
    if (joined) {
      confirmation.current?.focus();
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
      setResult(outcome === "error" ? "error" : "joined");
    } finally {
      sending.current = false;
    }
  }

  return <>
    <ReportCardSection id={id} name="next" title={title} tone="action">
      <div className={description ? "report-v2-next report-v2-next-with-description" : "report-v2-next"}>
        <h3>{heading}</h3>
        {description && <p className="report-v2-next-description">{description}</p>}
        <button type="button" className="report-v2-action" onClick={startPlan} aria-busy={busy || undefined} disabled={busy}>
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
    {result === "error" && <p role="alert" className="report-v2-plan-feedback">We couldn’t add you to the waitlist. Select Start Plan to try again.</p>}
  </>;
}
