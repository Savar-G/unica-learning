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

export function ReportPlanWaitlist({ state, id, title, heading, label, joinedTitle, joinedMessage, start, picture, children }: {
  state: ReportPlanWaitlistState;
  id: string;
  title: string | null;
  heading: string | null;
  label: string;
  joinedTitle: string;
  joinedMessage: string | null;
  start?: ReactNode;
  picture?: ReactNode;
  children?: ReactNode;
}) {
  const router = useRouter();
  const [result, setResult] = useState<"idle" | "joining" | "joined" | "error">("idle");
  const sending = useRef(false);
  const confirmation = useRef<HTMLDivElement>(null);
  const joined = state.joined || result === "joined";
  const busy = result === "joining";

  async function join() {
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
      flushSync(() => setResult(outcome === "error" ? "error" : "joined"));
      if (outcome !== "error") confirmation.current?.focus();
    } finally {
      sending.current = false;
    }
  }

  return <>
    <ReportCardSection id={id} name="next" title={title} tone="action">
      <div className="report-v2-next">
        {!joined && <><h3>{heading}</h3>{start}</>}
        <div ref={confirmation} tabIndex={-1} role="status" className={joined ? "report-v2-joined" : "sr-only"}>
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
        {!joined && <button type="button" className="report-v2-action" onClick={join} aria-busy={busy || undefined} disabled={busy}>
          {label}
        </button>}
        {children}
        {picture}
      </div>
    </ReportCardSection>
    {result === "error" && <p role="alert" className="report-v2-plan-feedback">We couldn’t add you to the waitlist. Select {label} to try again.</p>}
  </>;
}
