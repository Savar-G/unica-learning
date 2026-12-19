import { getConsent, subscribeConsent, type ConsentState } from "@/lib/consent";
import { isScanEvent, scanStatus } from "@/lib/scan-events";
import { adminRoute, decodedRoute, scanRoute, redactPathTokens } from "@/lib/url-tokens";

type Props = Record<string, unknown>;

export interface Client {
  init(key: string, config: Props): unknown;
  capture(event: string, props?: Props, options?: Props): unknown;
  reset(resetDeviceId?: boolean): void;
  opt_in_capturing(options?: { captureEventName?: false }): void;
  opt_out_capturing(): void;
}

export interface Deps {
  key: string;
  sendScan?: (packet: { event: string; properties: { status: string; token: string; distinct_id: string; $process_person_profile: false } }, signal: AbortSignal) => Promise<void>;
  load: () => Promise<Client>;
  getConsent: () => ConsentState;
  subscribe: (onChange: () => void) => () => void;
  clearStorage: () => void;
  whenIdle: (run: () => void) => void;
  path?: () => string;
}

function adminPath(path: string): boolean { return adminRoute(path) || scanRoute(path); }

function adminEvent(event: Scrubbable): boolean {
  const url = event.properties?.$current_url;
  if (typeof url !== "string") return false;
  return adminPath(url);
}

const PROP_KEYS = new Set(["src", "plan", "subject", "curriculum", "price", "status", "code", "card", "channel", "section", "depth", "seconds", "report_key", "count"]);

export function sanitizeProps(props: Props = {}): Props {
  const out: Props = {};
  for (const key of Object.keys(props)) {
    if (!PROP_KEYS.has(key)) continue;
    const value = props[key];
    if (value === null || typeof value === "boolean") out[key] = value;
    else if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    else if (typeof value === "string" && value.length <= 40 && !value.includes("@")) out[key] = value;
  }
  return out;
}

function stripUrl(value: string): string {
  try {
    const u = new URL(value);
    return u.origin + redactPathTokens(u.pathname);
  } catch {
    return redactPathTokens(value.split(/[?#]/)[0]);
  }
}

function referrerOrigin(value: string): string {
  if (!/^https?:/i.test(value)) return value.length <= 64 && !/[?#@/]/.test(value) ? value : "";
  try {
    return new URL(value).origin + "/";
  } catch {
    return "";
  }
}

function scrubBag(bag: unknown): void {
  if (!bag || typeof bag !== "object") return;
  const o = bag as Props;
  // External (posthog-js): mutates internal previous-page state before before_send runs even when the pageview is dropped, leaking admin paths unless cleared.
  if (Object.entries(o).some(([key, value]) => key.startsWith("$prev_pageview_") && typeof value === "string" && adminPath(value))) {
    for (const key of Object.keys(o)) if (key.startsWith("$prev_pageview_")) delete o[key];
  }
  for (const key of Object.keys(o)) {
    const value = o[key];
    if (value && typeof value === "object") { scrubBag(value); continue; }
    if (typeof value !== "string") continue;
    if (scanRoute(value) || adminRoute(value)) { o[key] = redactPathTokens(value); continue; }
    if (key.includes("referrer")) o[key] = referrerOrigin(value);
    else if (key.includes("url")) o[key] = stripUrl(value);
    else if (key.includes("pathname")) o[key] = redactPathTokens(value);
  }
}

interface Scrubbable {
  event?: string;
  uuid?: string;
  timestamp?: string | Date;
  properties?: Props;
  $set?: Props;
  $set_once?: Props;
}

const PII_KEYS = ["email", "name", "postal", "grade", "$email", "$name"];

export function scrubEvent<T extends Scrubbable>(event: T): T {
  scrubBag(event);
  for (const bag of [event.properties, event.$set, event.$set_once]) {
    scrubBag(bag);
    if (bag) for (const key of PII_KEYS) delete bag[key];
  }
  return event;
}

export const FUNNEL_EVENT_PROPS: Readonly<Record<string, readonly string[]>> = {
  placement_test_started: ["channel"],
  placement_test_finished: ["channel", "status"],
  placement_questions_asked: ["channel", "count"],
  placement_early_sign: ["channel"],
  placement_email_entered: ["channel", "src"],
  placement_test_flagged: ["status"],
};

const FUNNEL_SDK_PROPS = new Set([
  "token", "distinct_id", "$device_id", "$session_id", "$window_id", "$lib", "$lib_version", "$insert_id", "$time",
  "$process_person_profile", "$is_identified", "$geoip_disable", "$host", "$current_url", "$pathname",
]);

const isFunnelEvent = (event: unknown): event is string => typeof event === "string" && event.startsWith("placement_");

export function funnelPage(value: string): { url: string; path: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(value, "https://unicalearning.com");
  } catch {
    return null;
  }
  const path = redactPathTokens(decodedRoute(parsed.pathname))
    .replace(/^(\/+account\/+report)\/+[^/]+/i, "$1/[id]")
    .split("/")
    .map((part) => (/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(part) || (/^[\w-]{20,}$/.test(part) && /\d/.test(part)) ? "[id]" : part))
    .join("/");
  return { url: parsed.origin + path, path };
}

export function funnelOnly<T extends Scrubbable>(event: T): T | null {
  const own = event.event && Object.hasOwn(FUNNEL_EVENT_PROPS, event.event) ? FUNNEL_EVENT_PROPS[event.event] : null;
  if (!own) return null;
  const from = event.properties ?? {};
  const properties: Props = {};
  for (const key of Object.keys(from)) {
    if (own.includes(key) || FUNNEL_SDK_PROPS.has(key)) properties[key] = from[key];
  }
  for (const key of ["$current_url", "$pathname"] as const) {
    const value = properties[key];
    if (value === undefined) continue;
    const page = typeof value === "string" ? funnelPage(value) : null;
    if (!page) delete properties[key];
    else properties[key] = key === "$current_url" ? page.url : page.path;
  }
  if (typeof properties.$host === "string" && /[/?#@]/.test(properties.$host)) delete properties.$host;
  for (const key of own) {
    const value = properties[key];
    if (value === undefined) continue;
    const fine = (typeof value === "string" && value.length <= 40 && !value.includes("@")) || (typeof value === "number" && Number.isFinite(value));
    if (!fine) delete properties[key];
  }
  const out = { event: event.event, properties } as T;
  if (event.uuid !== undefined) out.uuid = event.uuid;
  if (event.timestamp !== undefined) out.timestamp = event.timestamp;
  return out;
}

export function createAnalytics(deps: Deps) {
  let client: Client | null = null;
  let loading: Promise<void> | null = null;
  let lastState: ConsentState = "unset";
  let started = false;
  let optedOut = false;
  let epoch = 0;
  const scanRequests = new Set<AbortController>();

  const offPage = () => adminPath(deps.path?.() ?? "");
  const allowed = () => deps.getConsent() === "granted" && !offPage();
  const scanAllowed = () => deps.getConsent() === "granted" && !adminRoute(deps.path?.() ?? "");

  const config: Props = {
    api_host: "/ingest",
    ui_host: process.env.NEXT_PUBLIC_POSTHOG_UI_HOST ?? "https://us.posthog.com",
    defaults: "2025-05-24",
    person_profiles: "identified_only",
    autocapture: false,
    capture_pageleave: false,
    capture_heatmaps: false,
    capture_dead_clicks: false,
    capture_exceptions: false,
    capture_performance: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_conversations: true,
    disable_product_tours: true,
    disable_web_experiments: true,
    advanced_disable_flags: true,
    ip: false,
    save_referrer: false,
    respect_dnt: true,
    cross_subdomain_cookie: false,
    before_send: (event: Scrubbable | null) => {
      if (!event) return null;
      if (event.event?.startsWith("scan_") && !isScanEvent(event.event)) return null;
      if (event.event && isScanEvent(event.event)) return null;
      if (!allowed() || adminEvent(event)) return null;
      return isFunnelEvent(event.event) ? funnelOnly(event) : scrubEvent(event);
    },
  };

  function start() {
    if (client) {
      if (optedOut) {
        optedOut = false;
        client.opt_in_capturing({ captureEventName: false });
      }
      return;
    }
    if (loading) return;
    loading = deps
      .load()
      .then((posthog) => {
        loading = null;
        if (!allowed() || client) return;
        posthog.init(deps.key, config);
        // External (posthog-js): persists prior opt-out state in browser storage across loads, so call opt_in_capturing after init when consent is granted.
        posthog.opt_in_capturing({ captureEventName: false });
        client = posthog;
      })
      .catch(() => {
        loading = null;
      });
  }

  function revoke() {
    for (const request of scanRequests) request.abort();
    scanRequests.clear();
    if (client) {
      try {
        // External (posthog-js): posthog.reset() restores default consent, so call opt_out_capturing() after reset().
        client.reset(true);
        client.opt_out_capturing();
        optedOut = true;
      } catch {}
    }
    deps.clearStorage();
  }

  function sync(startPublic = true) {
    const state = deps.getConsent();
    const prev = lastState;
    if (state !== prev) {
      lastState = state;
      epoch += 1;
    }
    if (state === "granted") {
      if (startPublic && !offPage()) start();
    } else if (state === "denied" || prev === "granted") revoke();
  }

  // External (Browsers): page navigation cancels fetch requests, so dispatch via navigator.sendBeacon to survive teardown.
  function track(event: string, props?: Props, options: { beacon?: boolean; current?: () => boolean } = {}) {
    if (event.startsWith("scan_") && !isScanEvent(event)) return;
    const scanning = isScanEvent(event);
    sync(!scanning);
    if (scanning) {
      const status = scanStatus(event, props?.status);
      if (!status || !scanAllowed() || options.current?.() === false || Object.keys(props ?? {}).some((key) => key !== "status") || !deps.sendScan) return;
      const controller = new AbortController(); scanRequests.add(controller);
      const packet = { event, properties: { status, token: deps.key, distinct_id: "scan-anonymous", $process_person_profile: false as const } };
      void deps.sendScan(packet, controller.signal).catch(() => {}).finally(() => scanRequests.delete(controller));
      return;
    }
    if (!allowed()) return;
    const clean = sanitizeProps(props);
    const queuedIn = epoch;
    const send = () => {
      if (!client || epoch !== queuedIn || !allowed() || options.current?.() === false) return;
      if (options.beacon) client.capture(event, clean, { transport: "sendBeacon", send_instantly: true });
      else client.capture(event, clean);
    };
    if (client) send();
    else if (loading) loading.then(send);
  }

  function begin() {
    if (started) return;
    started = true;
    deps.subscribe(() => sync());
    deps.whenIdle(() => sync());
  }

  return { begin, sync, track };
}

const COOKIE_OR_KEY = /^(ph_|__ph_)/;
// External (posthog-js): opt-out flag stores only 0/1 (no user ID) and must be preserved across cookie cleanup so reloads do not resume capture.
const OPT_OUT_MARKER = /^__ph_opt_in_out_/;

function expireCookie(name: string) {
  const parts = location.hostname.split(".");
  const domains = [""];
  for (let i = 0; i < parts.length - 1; i += 1) domains.push(`; Domain=${parts.slice(i).join(".")}`);
  for (const domain of domains) document.cookie = `${name}=; Max-Age=0; Path=/${domain}`;
}

function clearStore(store: Storage) {
  const names: string[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const name = store.key(i);
    if (name && COOKIE_OR_KEY.test(name) && !OPT_OUT_MARKER.test(name)) names.push(name);
  }
  for (const name of names) store.removeItem(name);
}

export function clearPostHogStorage() {
  if (typeof document === "undefined") return;
  try {
    for (const pair of document.cookie.split(";")) {
      const name = pair.split("=")[0].trim();
      if (COOKIE_OR_KEY.test(name) && !OPT_OUT_MARKER.test(name)) expireCookie(name);
    }
  } catch {}
  try {
    clearStore(window.localStorage);
  } catch {}
  try {
    clearStore(window.sessionStorage);
  } catch {}
}

function whenIdle(run: () => void) {
  if ("requestIdleCallback" in window) window.requestIdleCallback(run, { timeout: 3000 });
  else setTimeout(run, 1500);
}

// External (Next.js / bundlers): store singleton on globalThis because chunking can load duplicate module copies in one runtime.
const holder = globalThis as typeof globalThis & { __unicaAnalytics?: ReturnType<typeof createAnalytics> | null };

export function getAnalytics() {
  if (typeof window === "undefined") return null;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key) return null;
  holder.__unicaAnalytics ??= createAnalytics({
    key,
    load: () => import("posthog-js").then((m) => m.default as unknown as Client),
    sendScan: async (packet, signal) => {
      if (signal.aborted || getConsent() !== "granted") return;
      await fetch("/ingest/i/v0/e/?ip=0", { method: "POST", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(packet) });
    },
    getConsent,
    subscribe: subscribeConsent,
    clearStorage: clearPostHogStorage,
    whenIdle,
    path: () => window.location.pathname,
  });
  return holder.__unicaAnalytics;
}
