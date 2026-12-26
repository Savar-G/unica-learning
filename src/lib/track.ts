import { isScanEvent, scanStatus } from "@/lib/scan-events";
import { getAdTags } from "@/lib/ad-tags";
import { getAnalytics } from "@/lib/analytics";
import { getConsent } from "@/lib/consent";
import type { PlanCurrency } from "@/lib/site";

export function track(event: string, props: Record<string, unknown> = {}, options: { beacon?: boolean; current?: () => boolean; currency?: PlanCurrency } = {}) {
  if (event.startsWith("scan_") && !isScanEvent(event)) return;
  if (isScanEvent(event)) {
    if (getConsent() !== "granted" || !scanStatus(event, props.status) || Object.keys(props).some((key) => key !== "status") || options.current?.() === false) return;
    const analytics = getAnalytics(); analytics?.begin(); analytics?.track(event, props, options);
    return;
  }
  getAdTags()?.conversion(event, options.currency);
  if (!process.env.NEXT_PUBLIC_POSTHOG_KEY) {
    if (process.env.NODE_ENV !== "production") console.info("[track]", getConsent() === "granted" ? "sent" : "dropped (no consent)", event, props, options.beacon ? "(beacon)" : "");
    return;
  }
  const analytics = getAnalytics();
  analytics?.begin();
  analytics?.track(event, props, options);
}

export function identify(...args: unknown[]): void {
  void args;
}
