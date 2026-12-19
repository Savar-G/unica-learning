import { markAdStep } from "@/lib/ad-visit-steps";
import { browserReferralStorage, captureReferral } from "@/lib/referral-draft";
import { keepVisit, type AdVisitPost } from "@/lib/visit-source";

function send(visit: AdVisitPost) {
  fetch("/api/visit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(visit), keepalive: true }).catch(() => {});
}

export const newId = () => (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : null);

export function keepThisVisit(): void {
  let store: Storage | null = null;
  try { store = window.sessionStorage; } catch { }
  if (store) keepVisit({ search: window.location.search, store, newId, send });
}

export function startOpened(): void {
  captureReferral(window.location.search, browserReferralStorage());
  markAdStep("start_open");
}
