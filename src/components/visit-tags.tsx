"use client";

// Mount once, in the root layout. On every page: keeps the first tagged page's UTM tags and click IDs for the browser
// tab and counts an ad visit once per tab (keepVisit, src/lib/visit-source.ts; no cookie, no consent needed), counts
// /start opening as an ad test step (markAdStep, src/lib/ad-visit-steps.ts), and keeps the ad tags in line with the
// page and the cookie choice (src/lib/ad-tags.ts: after consent only, never on a child's page). Renders nothing.
// /start/test counts as /start opening only when its page renders (StartTestVisit, mounted by that page, UNI-333): a
// closed switch answers it with a 404, which must count nothing.
import { isParentPreviewPath } from "@/lib/parent-preview-path";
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
  }, [pathname]);

  useEffect(() => {
    if (isParentPreviewPath(pathname)) return;
    keepThisVisit();
    // The ad test's first step (src/lib/ad-visit-steps.ts): sent only from a tab with an ad visit ID, once per tab.
    if (pathname === "/start") startOpened();
    else if (pathname === REFERRAL_PATH) captureReferral(window.location.search, browserReferralStorage());
    getAdTags()?.page();
  }, [pathname]);

  // The traffic counter (src/lib/site-hits.ts): one count per page view of a public page, no cookie, no consent.
  useEffect(() => {
    if (isParentPreviewPath(pathname)) return;
    let store: Storage | null = null;
    try { store = window.sessionStorage; } catch { /* storage off: nothing is counted */ }
    if (!store) return;
    trackHit({ pathname, search: window.location.search, referrer: document.referrer, ownHost: window.location.hostname, store, newId, send: sendHit });
  }, [pathname]);

  return null;
}

/** Mounted by /start/test only once the v2 test page renders (useStartTestVisit, UNI-333). Renders nothing. */
export function StartTestVisit() {
  useStartTestVisit();
  return null;
}
