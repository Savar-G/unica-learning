"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { resultCopy, type CardResult } from "@/lib/booking-result";
import type { FamilyPlanOffer } from "@/lib/family-plan-words";
import type { PlanCurrency } from "@/lib/site";
import { track } from "@/lib/track";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";

export function BookingResult({ card, confirmationRef, path = "signup", offer = null, currency, awaitingWorkbook = false }: { currency?: PlanCurrency; awaitingWorkbook?: boolean; offer?: FamilyPlanOffer | null; card: CardResult; confirmationRef: string | null; path?: "report" | "signup" }) {
  const fromReport = path === "report" && card !== null;
  const reported = useRef(false);
  useEffect(() => {
    if (card === "saved" && !reported.current) {
      reported.current = true;
      if (confirmationRef) {
        try {
          const raw: unknown = JSON.parse(sessionStorage.getItem("pw-card-saved-events") ?? "[]");
          const seen = Array.isArray(raw) ? raw.filter((value): value is string => typeof value === "string") : [];
          if (seen.includes(confirmationRef)) return;
          sessionStorage.setItem("pw-card-saved-events", JSON.stringify([...seen.slice(-19), confirmationRef]));
        } catch {}
      }
      track("card_saved", fromReport ? { src: "report" } : {}, { currency });
    }
  }, [card, confirmationRef, currency, fromReport]);
  const copy = resultCopy({ card, fromReport, awaitingWorkbook, offer });

  return <>
    <h1>{copy.title}</h1>
    <p className="lead">{copy.lead}</p>
    {copy.notice && <p>{copy.notice}</p>}
    {copy.support && <p>Email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a> for help.</p>}
    <Link className="btn" href={copy.next.href}>{copy.next.label} <span aria-hidden="true">→</span></Link>
  </>;
}
