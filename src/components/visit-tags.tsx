"use client";

import { isParentPreviewPath } from "@/lib/parent-preview-path";
import { captureAssessmentSource } from "@/lib/assessment-acquisition";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { browserReferralStorage, captureReferral } from "@/lib/referral-draft";
import { REFERRAL_PATH } from "@/lib/referral-contract";
import { getAdTags } from "@/lib/ad-tags";
import { trackHit, type SiteHitPost } from "@/lib/site-hits";
import { keepThisVisit, newId, startOpened } from "@/lib/start-visit";
import { useStartTestVisit } from "@/hooks/use-start-test-visit";

function sendHit(hit: SiteHitPost) {
  fetch("/api/hit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(hit), keepalive: true }).catch(() => {});
}

export function VisitTags() {
  const pathname = usePathname();

  useEffect(() => {
    if (isParentPreviewPath(pathname)) return;
    getAdTags()?.begin();
    return captureAssessmentSource(pathname);
  }, [pathname]);

  useEffect(() => {
    if (isParentPreviewPath(pathname)) return;
    keepThisVisit();
    if (pathname === "/start") startOpened();
    else if (pathname === REFERRAL_PATH) captureReferral(window.location.search, browserReferralStorage());
    getAdTags()?.page();
  }, [pathname]);

  useEffect(() => {
    if (isParentPreviewPath(pathname)) return;
    let store: Storage | null = null;
    try { store = window.sessionStorage; } catch { }
    if (!store) return;
    trackHit({ pathname, search: window.location.search, referrer: document.referrer, ownHost: window.location.hostname, store, newId, send: sendHit });
  }, [pathname]);

  return null;
}

export function StartTestVisit() {
  useStartTestVisit();
  return null;
}
