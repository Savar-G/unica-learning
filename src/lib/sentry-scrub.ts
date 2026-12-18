import { CHILD_PAGES, mayCarryQrToken, redactPathTokens } from "@/lib/url-tokens";

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const ENCODED_EMAIL = /(?:[A-Z0-9._+-]|%[0-9A-F]{2})+%40[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const TOKEN = /\b(?:sk|pk|rk|whsec|sntry[a-z]*|eyJ)[A-Za-z0-9_.-]{12,}|\b[A-Za-z0-9_-]{40,}\b/g;
const BEARER = /\bBearer\s+\S+/gi;

export function scrubText(value: string): string {
  return value.replace(/https:\/\/hooks\.slack\.com\/services\/[^\s"'<>)]*/gi, "https://hooks.slack.com/services/[hidden]")
    .replace(BEARER, "Bearer [hidden]").replace(EMAIL, "[email]").replace(ENCODED_EMAIL, "[email]").replace(TOKEN, "[token]");
}

export function scrubUrl(value: string): string {
  try {
    const parsed = new URL(value);
    if (!/^https?:$/.test(parsed.protocol)) return scrubText(value);
    if (parsed.hostname === "hooks.slack.com") return "https://hooks.slack.com/services/[hidden]";
    return parsed.origin + scrubText(redactPathTokens(parsed.pathname));
  } catch {
    const path = value.replace(/[?#].*$/, "");
    return path.startsWith("/") ? scrubText(redactPathTokens(path)) : scrubText(path);
  }
}

function scrubAddresses(value: string): string {
  const withUrls = value.replace(/https?:\/\/[^\s"'<>)]+/g, (url) => scrubUrl(url));
  const withPaths = withUrls.replace(/(^|[\s"'(])(\/[^\s"'<>)]*)/g, (_, lead: string, path: string) => lead + scrubUrl(path));
  return scrubText(withPaths);
}

const URL_KEY = /url|uri|path|target|route|referer|referrer|location|href/i;

export function scrubValue(key: string, value: unknown): unknown {
  if (typeof value === "string") return URL_KEY.test(key) ? scrubUrl(value) : scrubAddresses(value);
  if (Array.isArray(value)) return value.map((v) => scrubValue(key, v));
  return value;
}

export function scrubRecord<T extends Record<string, unknown> | undefined | null>(record: T): T {
  if (!record) return record;
  for (const key of Object.keys(record)) record[key] = scrubValue(key, record[key]);
  return record;
}

interface Frame { vars?: unknown; pre_context?: string[]; context_line?: string; post_context?: string[] }
interface ExceptionValue { value?: string; stacktrace?: { frames?: Frame[] } }
interface Breadcrumb { category?: string; message?: string; data?: Record<string, unknown> }
export interface ScrubbableEvent {
  message?: string;
  transaction?: string;
  request?: { url?: string; query_string?: unknown; data?: unknown; cookies?: unknown; headers?: Record<string, string>; env?: unknown };
  exception?: { values?: ExceptionValue[] };
  breadcrumbs?: Breadcrumb[];
  user?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  extra?: Record<string, unknown>;
  contexts?: Record<string, Record<string, unknown> | undefined>;
  logentry?: { message?: string; formatted?: string; params?: unknown[] };
}

const KEEP_HEADERS = new Set(["user-agent", "content-type", "accept", "content-length", "x-vercel-id"]);

// External (@sentry/browser): DOM click breadcrumbs serialize aria-label, title, alt, and name into selectors, leaking child names unless stripped.
export function stripElementLabels(selector: string): string {
  return selector.replace(/\[[\w:-]+(?:=(?:"[^"]*"|'[^']*'|[^\]]*))?\]/g, "");
}

function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  if (crumb.category === "console") return null;
  if (crumb.message && crumb.category?.startsWith("ui.")) crumb.message = stripElementLabels(crumb.message);
  if (crumb.message) crumb.message = scrubAddresses(crumb.message);
  if (crumb.data) {
    for (const key of Object.keys(crumb.data)) {
      if (/body|input|arguments/i.test(key)) delete crumb.data[key];
      else crumb.data[key] = scrubValue(key, crumb.data[key]);
    }
  }
  return crumb;
}

export function scrubEvent<T extends ScrubbableEvent>(event: T): T {
  if (event.message) event.message = scrubAddresses(event.message);
  if (event.logentry) {
    if (event.logentry.message) event.logentry.message = scrubAddresses(event.logentry.message);
    if (event.logentry.formatted) event.logentry.formatted = scrubAddresses(event.logentry.formatted);
    delete event.logentry.params;
  }
  if (event.transaction) event.transaction = scrubUrl(event.transaction);
  const request = event.request;
  if (request) {
    if (request.url) request.url = scrubUrl(request.url);
    delete request.query_string;
    delete request.data;
    delete request.cookies;
    delete request.env;
    if (request.headers) {
      for (const key of Object.keys(request.headers)) if (!KEEP_HEADERS.has(key.toLowerCase())) delete request.headers[key];
    }
  }
  for (const value of event.exception?.values ?? []) {
    if (value.value) value.value = scrubAddresses(value.value);
    for (const frame of value.stacktrace?.frames ?? []) delete frame.vars;
  }
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb).filter((c): c is Breadcrumb => c !== null);
  if (event.user) event.user = typeof event.user.id === "string" ? { id: event.user.id } : {};
  scrubRecord(event.tags);
  scrubRecord(event.extra);
  for (const context of Object.values(event.contexts ?? {})) scrubRecord(context);
  return event;
}

export interface ScrubbableLog { message: unknown; attributes?: Record<string, unknown> }

export function scrubLog<T extends ScrubbableLog>(log: T): T {
  if (typeof log.message === "string") log.message = scrubAddresses(log.message);
  if (log.attributes) {
    for (const key of Object.keys(log.attributes)) {
      if (/^sentry\.message\.parameter\./.test(key)) delete log.attributes[key];
      else log.attributes[key] = scrubValue(key, log.attributes[key]);
    }
  }
  return log;
}

export interface ScrubbableSpan { name: string; attributes?: Record<string, unknown> }

const CONTENT_ATTRIBUTE = /^gen_ai\.(input|output|prompt|request\.messages|response\.text|system_instructions|tool\.call)|^db\.(query\.text|statement)|body|^http\.request\.header\.|^http\.response\.header\.|cookie|^url\.query$/i;

export function scrubSpan<T extends ScrubbableSpan>(span: T): T {
  const op = span.attributes?.["sentry.op"];
  const interaction = typeof op === "string" && op.startsWith("ui.");
  span.name = scrubAddresses(interaction ? stripElementLabels(span.name) : span.name);
  if (span.attributes) {
    for (const key of Object.keys(span.attributes)) {
      const value = span.attributes[key];
      if (CONTENT_ATTRIBUTE.test(key)) delete span.attributes[key];
      else if (typeof value === "string" && (interaction || /element|selector|component/i.test(key))) span.attributes[key] = scrubAddresses(stripElementLabels(value));
      else span.attributes[key] = scrubValue(key, value);
    }
  }
  return span;
}

export interface ScrubbableMetric { attributes?: Record<string, unknown> }

export function scrubMetric<T extends ScrubbableMetric>(metric: T): T {
  scrubRecord(metric.attributes);
  return metric;
}

const NO_REPLAY = [CHILD_PAGES, /^\/+admin(\/|$)/i];

export function replayAllowed(pathOrUrl: string): boolean {
  if (mayCarryQrToken(pathOrUrl)) return false;
  let parsed: URL;
  try { parsed = new URL(pathOrUrl, "https://unicalearning.com"); } catch { return false; }
  // External (@sentry/replay): captures full page URLs including query tokens outside beforeSend, so skip recording pages with non-UTM query parameters.
  if (parsed.hash && parsed.hash !== "#") return false;
  for (const key of parsed.searchParams.keys()) if (!/^utm_[a-z]+$/.test(key)) return false;
  let path: string;
  try { path = decodeURIComponent(parsed.pathname); } catch { return false; }
  return !NO_REPLAY.some((rule) => rule.test(path));
}

export function scrubRecordingEvent<T extends { type?: unknown; data?: unknown }>(event: T): T {
  if (event.type !== 4 && event.type !== 5) return event;
  const walk = (value: unknown, depth: number): unknown => {
    if (typeof value === "string") return /^(https?:\/\/|\/)/.test(value) ? scrubUrl(value) : value;
    if (depth > 6 || !value || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map((v) => walk(v, depth + 1));
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) record[key] = key === "message" && typeof record[key] === "string" ? stripElementLabels(record[key] as string) : walk(record[key], depth + 1);
    return record;
  };
  event.data = walk(event.data, 0);
  return event;
}
