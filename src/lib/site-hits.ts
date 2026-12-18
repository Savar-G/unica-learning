import { mayCarryQrToken } from "@/lib/url-tokens";
import type { TabStore } from "@/lib/visit-source";

export const HIT_STORAGE_KEY = "unica:hit";
export const HIT_LAST_KEY = "unica:hit:last";
const DUPLICATE_MS = 1500;
export const HIT_RATE_MAX = 3000;
export const PATH_MAX = 200;
const TAG_MAX = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

const NOT_COUNTED = /^\/(?:admin|tutor|account|api|auth|sign-in|family-deleted|unsubscribe|f)(?:\/|$)/i;

export function countablePath(path: unknown): path is string {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.length > PATH_MAX || CONTROL.test(path)) return false;
  if (/[?#]/.test(path) || NOT_COUNTED.test(path) || mayCarryQrToken(path)) return false;
  return true;
}

export type DeviceClass = "mobile" | "tablet" | "desktop";

export function deviceOf(userAgent: string | null): DeviceClass {
  const ua = userAgent ?? "";
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return "tablet";
  if (/Mobi|iPhone|iPod|Android/i.test(ua)) return "mobile";
  return "desktop";
}

export function browserOf(userAgent: string | null): string {
  const ua = userAgent ?? "";
  if (/Instagram/i.test(ua)) return "Instagram app";
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return "Facebook app";
  if (/EdgA?\/|Edg\//i.test(ua)) return "Edge";
  if (/OPR\/|Opera/i.test(ua)) return "Opera";
  if (/SamsungBrowser/i.test(ua)) return "Samsung Internet";
  if (/Firefox\/|FxiOS/i.test(ua)) return "Firefox";
  if (/Chrome\/|CriOS/i.test(ua)) return "Chrome";
  if (/Safari\//i.test(ua)) return "Safari";
  return "Other";
}

export function referrerHost(referrer: string | null | undefined, ownHost: string | null | undefined): string | null {
  if (!referrer) return null;
  try {
    const u = new URL(referrer);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const own = (ownHost ?? "").toLowerCase().replace(/^www\./, "").replace(/:\d+$/, "");
    if (!host || host.length > TAG_MAX || host === own) return null;
    return host;
  } catch {
    return null;
  }
}

export interface SiteHitPost {
  visitId: string;
  path: string;
  landing: boolean;
  ref?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
}

const tag = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim().slice(0, TAG_MAX).trim();
  return t && !CONTROL.test(t) ? t : null;
};

export function trackHit({ pathname, search, referrer, ownHost, store, newId, send, now = Date.now }: {
  pathname: string; search: string; referrer: string; ownHost: string; store: TabStore; newId: () => string | null; send: (hit: SiteHitPost) => void; now?: () => number;
}): void {
  if (!countablePath(pathname)) return;
  let visitId: string | null;
  let landing = false;
  try {
    // External (React StrictMode / browsers): dev StrictMode double-invokes effects and redirects remount the same path, so suppress duplicate hits within DUPLICATE_MS.
    const last = store.getItem(HIT_LAST_KEY);
    const at = now();
    if (last) {
      const [lastPath, lastAt] = [last.slice(0, last.lastIndexOf("|")), Number(last.slice(last.lastIndexOf("|") + 1))];
      if (lastPath === pathname && at - lastAt >= 0 && at - lastAt < DUPLICATE_MS) return;
    }
    store.setItem(HIT_LAST_KEY, `${pathname}|${at}`);
    visitId = store.getItem(HIT_STORAGE_KEY);
    if (!visitId || !UUID.test(visitId)) {
      visitId = newId();
      if (!visitId || !UUID.test(visitId)) return;
      store.setItem(HIT_STORAGE_KEY, visitId);
      if (store.getItem(HIT_STORAGE_KEY) !== visitId) return;
      landing = true;
    }
  } catch {
    return;
  }
  const post: SiteHitPost = { visitId, path: pathname, landing };
  if (landing) {
    const ref = referrerHost(referrer, ownHost);
    if (ref) post.ref = ref;
    const qs = new URLSearchParams(search);
    for (const k of ["utm_source", "utm_medium", "utm_campaign"] as const) {
      const v = tag(qs.get(k));
      if (v) post[k] = v;
    }
  }
  send(post);
}

export interface SiteHitRow {
  visit_id: string;
  path: string;
  is_landing: boolean;
  referrer_host: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  country: string | null;
  region: string | null;
  device: DeviceClass;
  browser: string;
}

export function siteHitRow(body: unknown, headers: { userAgent: string | null; country: string | null; region: string | null }): SiteHitRow | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.visitId !== "string" || !UUID.test(b.visitId) || !countablePath(b.path)) return null;
  const landing = b.landing === true;
  const country = headers.country && /^[A-Z]{2}$/.test(headers.country) ? headers.country : null;
  const region = headers.region && /^[A-Z0-9]{1,3}$/.test(headers.region) ? headers.region : null;
  const ref = landing && typeof b.ref === "string" ? referrerHost(`https://${b.ref}/`, null) : null;
  return {
    visit_id: b.visitId.toLowerCase(),
    path: b.path,
    is_landing: landing,
    referrer_host: ref,
    utm_source: landing ? tag(b.utm_source) : null,
    utm_medium: landing ? tag(b.utm_medium) : null,
    utm_campaign: landing ? tag(b.utm_campaign) : null,
    country,
    region: country ? region : null,
    device: deviceOf(headers.userAgent),
    browser: browserOf(headers.userAgent),
  };
}
