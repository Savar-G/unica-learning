// External (Meta Pixel): reads window.location and document.referrer directly rather than scrubbed parameters, so stay paused on URLs carrying IDs or tokens.
import { getConsent, subscribeConsent, type ConsentState } from "@/lib/consent";
import { PLAN_PRICES, type PlanCurrency } from "@/lib/site";
import { CHILD_PAGES, redactPathTokens } from "@/lib/url-tokens";

export interface AdConfig {
  metaPixelId: string | null;
  googleAdsId: string | null;
  googleLabels: { lead: string | null; report: string | null; card: string | null };
}

const META_ID = /^\d{5,20}$/;
const GOOGLE_ID = /^AW-\d{5,15}$/;
const LABEL = /^[A-Za-z0-9_-]{1,64}$/;
const valid = (v: string | undefined, re: RegExp) => (v && re.test(v.trim()) ? v.trim() : null);

export function adConfig(
  env: Record<string, string | undefined> = {
    // External (Next.js): only inlines process.env.NEXT_PUBLIC_* into browser bundles when referenced by static property names.
    NEXT_PUBLIC_META_PIXEL_ID: process.env.NEXT_PUBLIC_META_PIXEL_ID,
    NEXT_PUBLIC_GOOGLE_ADS_ID: process.env.NEXT_PUBLIC_GOOGLE_ADS_ID,
    NEXT_PUBLIC_GOOGLE_ADS_LEAD_LABEL: process.env.NEXT_PUBLIC_GOOGLE_ADS_LEAD_LABEL,
    NEXT_PUBLIC_GOOGLE_ADS_REPORT_LABEL: process.env.NEXT_PUBLIC_GOOGLE_ADS_REPORT_LABEL,
    NEXT_PUBLIC_GOOGLE_ADS_CARD_LABEL: process.env.NEXT_PUBLIC_GOOGLE_ADS_CARD_LABEL,
  },
): AdConfig {
  return {
    metaPixelId: valid(env.NEXT_PUBLIC_META_PIXEL_ID, META_ID),
    googleAdsId: valid(env.NEXT_PUBLIC_GOOGLE_ADS_ID, GOOGLE_ID),
    googleLabels: {
      lead: valid(env.NEXT_PUBLIC_GOOGLE_ADS_LEAD_LABEL, LABEL),
      report: valid(env.NEXT_PUBLIC_GOOGLE_ADS_REPORT_LABEL, LABEL),
      card: valid(env.NEXT_PUBLIC_GOOGLE_ADS_CARD_LABEL, LABEL),
    },
  };
}

const PRIVATE_PAGES = /^\/(?:admin|api|auth|sign-in|unsubscribe|account\/(?:settings|workbooks|progress))(?:\/|$)/i;

export function adsBlockedPath(path: string): boolean {
  let p: string;
  try { p = decodeURIComponent(path); } catch { return true; }
  p = p.replace(/\/{2,}/g, "/");
  return CHILD_PAGES.test(p) || PRIVATE_PAGES.test(p);
}

const META_PAGES = /^\/(?:|our-story|compare|rewards|sample-report|privacy|terms|resources|resources\/[a-z0-9]+(?:-[a-z0-9]+)*|start|account|account\/finish)$/;
const META_QUERY_KEY = /^(?:utm_[a-z]{1,20}|fbclid)$/;

export function metaCleanAddress(address: string): boolean {
  let url: URL;
  try { url = new URL(address, "https://unicalearning.com"); } catch { return false; }
  if (url.origin !== "https://unicalearning.com") return false;
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/$/, "") : url.pathname;
  if (!META_PAGES.test(path)) return false;
  for (const key of url.searchParams.keys()) if (!META_QUERY_KEY.test(key)) return false;
  return url.hash === "" || /^#[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(url.hash);
}

export function metaCleanReferrer(referrer: string, origin: string): boolean {
  if (!referrer) return true;
  let url: URL;
  try { url = new URL(referrer); } catch { return false; }
  if (url.origin !== origin) return url.pathname === "/" && !url.search && !url.hash;
  return metaCleanAddress(url.pathname + url.search + url.hash);
}

type Call = (...args: unknown[]) => void;
type Tag = "meta" | "google";

export interface AdDeps {
  config: AdConfig;
  getConsent: () => ConsentState;
  subscribe: (onChange: () => void) => () => void;
  address: () => string;
  location: () => string;
  referrer: () => string;
  origin: () => string;
  referrerLocation: () => string;
  whenIdle: (run: () => void) => void;
  install: (config: AdConfig, tag: Tag) => Call;
  clearCookies: () => void;
}

export function createAdTags(deps: AdDeps) {
  const { config } = deps;
  const tags: Record<Tag, { on: boolean; send: Call | null; paused: boolean }> = {
    meta: { on: Boolean(config.metaPixelId), send: null, paused: false },
    google: { on: Boolean(config.googleAdsId), send: null, paused: false },
  };
  let ready = false;
  let started = false;
  let lastViewed: string | null = null;
  let lastConsent: ConsentState = "unset";

  function pause(tag: Tag) {
    const t = tags[tag];
    if (!t.send || t.paused) return;
    t.paused = true;
    if (tag === "meta") t.send("consent", "revoke");
    else t.send("consent", "update", { ad_storage: "denied", ad_user_data: "denied" });
  }

  function resume(tag: Tag) {
    const t = tags[tag];
    if (!t.send || !t.paused) return;
    t.paused = false;
    if (tag === "meta") t.send("consent", "grant");
    else t.send("consent", "update", { ad_storage: "granted", ad_user_data: "granted" });
  }

  function allowedHere(tag: Tag, address: string): boolean {
    const path = address.split(/[?#]/)[0];
    if (adsBlockedPath(path)) return false;
    return tag === "google" || (metaCleanAddress(address) && metaCleanReferrer(deps.referrer(), deps.origin()));
  }

  function sync(now = false): Partial<Record<Tag, Call>> {
    const live: Partial<Record<Tag, Call>> = {};
    if (!tags.meta.on && !tags.google.on) return live;
    const consent = deps.getConsent();
    const wasGranted = lastConsent === "granted";
    lastConsent = consent;
    const address = deps.address();
    for (const tag of ["google", "meta"] as const) {
      const t = tags[tag];
      if (!t.on) continue;
      if (consent !== "granted" || !allowedHere(tag, address)) {
        pause(tag);
        continue;
      }
      if (!t.send) {
        if (!ready && !now) continue;
        t.send = deps.install(config, tag);
      }
      resume(tag);
      live[tag] = t.send;
    }
    if (consent !== "granted" && wasGranted) deps.clearCookies();
    const path = address.split(/[?#]/)[0];
    if (!live.meta) lastViewed = null;
    else if (lastViewed !== path) {
      lastViewed = path;
      live.meta("track", "PageView");
    }
    return live;
  }

  function begin() {
    if (started) return;
    started = true;
    deps.subscribe(() => sync(true));
    deps.whenIdle(() => {
      ready = true;
      sync();
    });
  }

  function page() {
    if (started) sync();
  }

  function conversion(event: string, currency: PlanCurrency = "CAD") {
    if (event !== "account_created" && event !== "report_open" && event !== "card_saved") return;
    const live = sync(true);
    const google = (label: string | null, extra: Record<string, unknown> = {}) => {
      if (live.google && label) live.google("event", "conversion", { send_to: `${config.googleAdsId}/${label}`, page_location: deps.location(), page_referrer: deps.referrerLocation(), ...extra });
    };
    if (event === "account_created") {
      live.meta?.("track", "Lead");
      google(config.googleLabels.lead);
    } else if (event === "report_open") {
      google(config.googleLabels.report);
    } else {
      const value = { value: PLAN_PRICES[currency].first, currency };
      live.meta?.("track", "AddPaymentInfo", value);
      google(config.googleLabels.card, value);
    }
  }

  return { begin, page, conversion };
}

type Queue = Call & { queue?: unknown[]; callMethod?: Call; push?: Call; loaded?: boolean; version?: string; disablePushState?: boolean; allowDuplicatePageViews?: boolean };
type AdWindow = Window & { fbq?: Queue; _fbq?: Queue; dataLayer?: unknown[]; gtag?: Call };

function addScript(src: string, onload?: () => void) {
  const s = document.createElement("script");
  s.async = true;
  s.src = src;
  if (onload) s.addEventListener("load", onload);
  document.head.appendChild(s);
}

const currentAddress = () => window.location.pathname + window.location.search + window.location.hash;
const metaCleanHere = () => metaCleanAddress(currentAddress()) && metaCleanReferrer(document.referrer, window.location.origin);

function installMeta(id: string): Call {
  const w = window as AdWindow;
  let pending: unknown[][] | null = [];
  const flush = () => {
    const calls = pending ?? [];
    pending = null;
    const clean = metaCleanHere();
    for (const args of calls) if (clean || args[0] === "consent") w.fbq?.(...args);
  };
  if (!w.fbq) {
    const fbq: Queue = function (...args: unknown[]) {
      if (fbq.callMethod) fbq.callMethod(...args);
      else fbq.queue!.push(args);
    };
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = "2.0";
    fbq.queue = [];
    // External (Meta Pixel fbevents.js): hooks history.pushState and auto-sends PageView on SPA navigations unless fbq.disablePushState = true.
    fbq.disablePushState = true;
    fbq.allowDuplicatePageViews = true;
    w.fbq = fbq;
    w._fbq ??= fbq;
    fbq("set", "autoConfig", false, id);
    fbq("init", id);
    addScript("https://connect.facebook.net/en_US/fbevents.js", flush);
  } else pending = null;
  return (...args) => {
    if (pending) pending.push(args);
    else if (args[0] === "consent" || metaCleanHere()) w.fbq?.(...args);
  };
}

function installGoogle(id: string): Call {
  const w = window as AdWindow;
  if (!w.gtag) {
    w.dataLayer = w.dataLayer || [];
    w.gtag = function () {
      // eslint-disable-next-line prefer-rest-params
      w.dataLayer!.push(arguments);
    };
    w.gtag("consent", "default", { ad_storage: "granted", ad_user_data: "granted", ad_personalization: "denied", analytics_storage: "denied" });
    w.gtag("js", new Date());
    addScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`);
    w.gtag("config", id, { send_page_view: false, allow_ad_personalization_signals: false, page_location: cleanLocation(), page_referrer: cleanReferrer() });
  }
  return (...args) => w.gtag?.(...args);
}

function installTag(config: AdConfig, tag: Tag): Call {
  return tag === "meta" ? installMeta(config.metaPixelId!) : installGoogle(config.googleAdsId!);
}

const AD_COOKIE = /^(_fbp|_fbc|_gcl_|_gac_)/;

function clearAdCookies() {
  try {
    const parts = location.hostname.split(".");
    const domains = [""];
    for (let i = 0; i < parts.length - 1; i += 1) domains.push(`; Domain=${parts.slice(i).join(".")}`);
    for (const pair of document.cookie.split(";")) {
      const name = pair.split("=")[0].trim();
      if (!AD_COOKIE.test(name)) continue;
      for (const domain of domains) document.cookie = `${name}=; Max-Age=0; Path=/${domain}`;
    }
  } catch {}
}

const ID_SEGMENT = /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi;

const AD_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "gclid"];

export function cleanAdAddress(href: string, origin: string): string {
  let url: URL;
  try { url = new URL(href); } catch { return ""; }
  if (url.origin !== origin) return `${url.origin}/`;
  const kept = new URLSearchParams();
  for (const k of AD_KEYS) {
    const v = url.searchParams.get(k);
    if (v) kept.set(k, v);
  }
  const query = kept.toString();
  return url.origin + redactPathTokens(url.pathname).replace(ID_SEGMENT, "/id") + (query ? `?${query}` : "");
}

const cleanLocation = () => cleanAdAddress(window.location.href, window.location.origin);
const cleanReferrer = () => (document.referrer ? cleanAdAddress(document.referrer, window.location.origin) : "");

function whenIdle(run: () => void) {
  if ("requestIdleCallback" in window) window.requestIdleCallback(run, { timeout: 3000 });
  else setTimeout(run, 1500);
}

// External (Next.js / bundlers): store singleton on globalThis because chunking can load duplicate module copies in one runtime.
const holder = globalThis as typeof globalThis & { __unicaAdTags?: ReturnType<typeof createAdTags> | null };

export function getAdTags() {
  if (typeof window === "undefined") return null;
  holder.__unicaAdTags ??= createAdTags({
    config: adConfig(),
    getConsent,
    subscribe: subscribeConsent,
    address: currentAddress,
    referrer: () => document.referrer,
    origin: () => window.location.origin,
    referrerLocation: cleanReferrer,
    location: cleanLocation,
    whenIdle,
    install: installTag,
    clearCookies: clearAdCookies,
  });
  return holder.__unicaAdTags;
}
