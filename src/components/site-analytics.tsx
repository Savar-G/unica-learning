"use client";

import { usePathname } from "next/navigation";
import { isParentPreviewPath } from "@/lib/parent-preview-path";
import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { mayCarryQrToken, redactUrlTokens } from "@/lib/url-tokens";

// External (Vercel Analytics): independently derives a route attribute from the URL path unless blocked paths return null.
export function scrubAnalyticsEvent(event: BeforeSendEvent): BeforeSendEvent | null {
  if (isParentPreviewPath(event.url) || mayCarryQrToken(event.url)) return null;
  return { ...event, url: redactUrlTokens(event.url) };
}

type SpeedEvent = { type: "vital"; url: string; route?: string };

export function scrubSpeedEvent<T extends SpeedEvent>(event: T): T | null {
  if (isParentPreviewPath(event.url) || mayCarryQrToken(event.url)) return null;
  let url = redactUrlTokens(event.url);
  try {
    const parsed = new URL(url);
    parsed.search = "";
    parsed.hash = "";
    url = parsed.toString();
  } catch {
    url = url.replace(/[?#].*$/, "");
  }
  return { ...event, url };
}

export function SiteAnalytics() {
  const pathname = usePathname();
  if (pathname && isParentPreviewPath(pathname)) return null;
  return (
    <>
      <Analytics beforeSend={scrubAnalyticsEvent} />
      <SpeedInsights beforeSend={scrubSpeedEvent} />
    </>
  );
}
