// The browser side of a visit's first steps, shared by the root layout's VisitTags and /start/test's StartTestVisit
// (src/components/visit-tags.tsx, UNI-333). Browser only: it reads the address and the tab's sessionStorage.
import { markAdStep } from "@/lib/ad-visit-steps";
import { browserReferralStorage, captureReferral } from "@/lib/referral-draft";
import { keepVisit, type AdVisitPost } from "@/lib/visit-source";

function send(visit: AdVisitPost) {
  // keepalive: the visitor may leave the page at once; the count must still arrive.
  fetch("/api/visit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(visit), keepalive: true }).catch(() => {});
}

export const newId = () => (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : null);

/** Keeps the tab's first tagged page and counts an ad visit (keepVisit). Safe to call again: it keeps only the first. */
export function keepThisVisit(): void {
  let store: Storage | null = null;
  try { store = window.sessionStorage; } catch { /* storage off */ }
  if (store) keepVisit({ search: window.location.search, store, newId, send });
}

/** /start opening: the referral code in the address, and the ad test's first step (sent once per tab with an ad visit). */
export function startOpened(): void {
  captureReferral(window.location.search, browserReferralStorage());
  markAdStep("start_open");
}
