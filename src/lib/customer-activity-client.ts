import { getConsent, subscribeConsent, syncActivityCookie } from "@/lib/consent";
import type { ActivityEvent, ActivityPage } from "@/lib/customer-activity";

export function recordActivity(event: ActivityEvent, page: ActivityPage, child: string | null = null, book: string | null = null) {
  if (getConsent() !== "granted" || typeof window === "undefined") return;
  const controller = new AbortController();
  const off = subscribeConsent(() => { if (getConsent() !== "granted") controller.abort(); });
  try {
    syncActivityCookie("granted");
    void fetch("/api/account/activity", { method: "POST", credentials: "same-origin", signal: controller.signal,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ event, page, child, book, request: crypto.randomUUID() }) })
      .catch(() => {}).finally(off);
  } catch { off(); }
}
