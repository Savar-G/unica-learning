import type { BrowserOptions } from "@sentry/nextjs";
import { scrubEvent, scrubLog, scrubMetric, scrubSpan } from "@/lib/sentry-scrub";

export const SENTRY_DSN = "https://10064fe995f8eb573cd252a4327265d0@o4512437890842624.ingest.us.sentry.io/4512438134308864";

export const SENTRY_TUNNEL_PATH = "/monitoring";

type Env = Readonly<Record<string, string | undefined>>;

export function sentryDsn(env: Env): string {
  const set = env.NEXT_PUBLIC_SENTRY_DSN;
  return set === undefined ? SENTRY_DSN : set.trim();
}

export function sentryEnvironment(env: Env): string {
  return env.NEXT_PUBLIC_VERCEL_ENV || env.VERCEL_ENV || "development";
}
export function sentryEnabled(env: Env): boolean {
  if (!sentryDsn(env)) return false;
  return env.SENTRY_ENABLED === "on" || env.NEXT_PUBLIC_SENTRY_ENABLED === "on" || sentryEnvironment(env) !== "development";
}

export const DATA_COLLECTION: NonNullable<BrowserOptions["dataCollection"]> = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: { allow: ["user-agent", "content-type", "accept", "content-length"] }, response: { allow: ["content-type", "content-length"] } },
  httpBodies: [],
  urlQueryParams: false,
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  graphQL: { document: false, variables: false },
  stackFrameVariables: false,
};

export const SPANS_TO_IGNORE: (string | RegExp)[] = [/\/_next\/static\//, /\/ingest\//, /\/api\/hit\b/, /\/monitoring\b/, /\/sentry-tunnel\b/];

export function sharedOptions(env: Env, runtime: "server" | "edge" | "browser") {
  return {
    dsn: sentryDsn(env),
    enabled: sentryEnabled(env),
    environment: sentryEnvironment(env),
    dataCollection: DATA_COLLECTION,
    tracesSampleRate: runtime === "browser" ? 0.1 : 1,
    ignoreSpans: SPANS_TO_IGNORE,
    beforeSend: scrubEvent,
    beforeSendLog: scrubLog,
    beforeSendSpan: scrubSpan,
    beforeSendMetric: scrubMetric,
    initialScope: { tags: { runtime } },
  };
}

export function sentryCheckInUrl(slug: string, env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const dsn = sentryDsn(env);
  if (!dsn) return null;
  const parsed = new URL(dsn);
  const project = parsed.pathname.replace(/^\//, "");
  return `${parsed.protocol}//${parsed.host}/api/${project}/cron/${encodeURIComponent(slug)}/${parsed.username}/`;
}
