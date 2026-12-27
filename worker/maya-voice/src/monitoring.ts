import * as Sentry from "@sentry/node";
import type { LogEnvelope } from "@sentry/core";
import { DATA_COLLECTION, SENTRY_DSN } from "@/lib/sentry-options";
import { PRODUCT_EVENTS, monitorProduct, productEvent, setProductObserver, type ProductCode, type ProductEvent } from "@/lib/product-monitoring";
import { problemRecorder } from "@/lib/problem-record";
import { PRODUCT_ALERT_TIMEOUT_MS, productDelivery } from "@/lib/product-monitoring-delivery";
import type { Database } from "@/lib/database";
import { createClient } from "@supabase/supabase-js";

type Env = Readonly<Record<string, string | undefined>>;
const DIAGNOSTICS = new Set(["monitoring.record_failed", "monitoring.configuration_failed", "monitoring.schedule_failed", "monitoring.delivery_failed"]);
const MAX_PENDING = 32;

function safeRecord(code: unknown, input: Record<string, unknown> = {}) {
  if (typeof code !== "string") return null;
  if (DIAGNOSTICS.has(code)) return { code, attributes: {} };
  return Object.hasOwn(PRODUCT_EVENTS, code) ? productEvent(code as ProductCode, input) : null;
}

// External (@sentry/node): merges scope attributes before calling beforeSendLog, so encode event-supplied fields separately.
const EVENT_ATTRIBUTES = "unica.product_attributes";

function readLogRecord(code: unknown, encoded: unknown) {
  if (typeof encoded !== "string") return null;
  try {
    const input = JSON.parse(encoded);
    return input && typeof input === "object" && !Array.isArray(input) ? safeRecord(code, input) : null;
  } catch { return null; }
}

export function voiceMonitoringOptions(env: Env) {
  return {
    dsn: env.SENTRY_DSN ?? SENTRY_DSN,
    enabled: env.MAYA_VOICE_MONITORING === "production" || env.MAYA_VOICE_MONITORING === "preview",
    environment: env.MAYA_VOICE_MONITORING,
    release: env.MAYA_MONITORING_RELEASE,
    defaultIntegrations: false as const,
    integrations: [Sentry.onUncaughtExceptionIntegration(), Sentry.onUnhandledRejectionIntegration()],
    skipOpenTelemetrySetup: true,
    tracesSampleRate: 0,
    dataCollection: DATA_COLLECTION,
    beforeSend(event: Sentry.ErrorEvent): Sentry.ErrorEvent | null {
      const safe = safeRecord(event.message, event.extra) ?? (event.exception?.values?.length ? { code: "maya.worker_failed", attributes: {} } : null);
      if (!safe) return null;
      return { type: undefined, event_id: event.event_id, timestamp: event.timestamp, environment: event.environment, release: event.release,
        platform: "javascript", level: "error", message: safe.code, fingerprint: ["product", safe.code],
        tags: { product_event: safe.code, component: "maya-voice" }, extra: safe.attributes };
    },
    beforeSendLog(log: Sentry.Log): Sentry.Log | null {
      const safe = readLogRecord(log.message, log.attributes?.[EVENT_ATTRIBUTES]);
      return safe ? { ...log, message: safe.code, attributes: { product_event: safe.code, component: "maya-voice", ...safe.attributes,
        [EVENT_ATTRIBUTES]: JSON.stringify(safe.attributes),
        ...(env.MAYA_VOICE_MONITORING ? { "sentry.environment": env.MAYA_VOICE_MONITORING } : {}),
        ...(env.MAYA_MONITORING_RELEASE ? { "sentry.release": env.MAYA_MONITORING_RELEASE } : {}) } } : null;
    },
  };
}

export function registerVoiceMonitoring(env: Env = process.env, request: typeof fetch = fetch): { flush(): Promise<void> } {
  const options = voiceMonitoringOptions(env);
  if (!options.enabled) return { flush: async () => {} };
  try { Sentry.init(options); } catch { console.error("monitoring.record_failed"); return { flush: async () => {} }; }
  Sentry.getClient()?.on("beforeEnvelope", envelope => {
    for (const item of envelope[1]) {
      if (item[0].type !== "log") continue;
      const logItem = item as LogEnvelope[1][number];
      const batch = logItem[1] as { items?: { timestamp: number; body: unknown; attributes?: Record<string, { value: unknown }> }[] };
      logItem[1] = { version: 2, items: (Array.isArray(batch?.items) ? batch.items : []).flatMap(log => {
        const safe = readLogRecord(log.body, log.attributes?.[EVENT_ATTRIBUTES]?.value);
        if (!safe) return [];
        const fields: Record<string, string | number> = { product_event: safe.code, component: "maya-voice", ...safe.attributes,
          "sentry.environment": options.environment!, ...(options.release ? { "sentry.release": options.release } : {}) };
        return [{ timestamp: log.timestamp, level: "info", body: safe.code, severity_number: 9,
          attributes: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key,
            typeof value === "number" ? { value, type: "integer" as const } : { value, type: "string" as const }])) }];
      }) };
    }
  });
  const pending = new Set<Promise<void>>();
  const issue = (code: string, attributes: ProductEvent["attributes"]) => {
    Sentry.captureMessage(code, { level: "error", extra: attributes });
  };
  const url = env.SUPABASE_URL?.trim(), key = env.SUPABASE_SECRET_KEY?.trim();
  const problems = url && key ? problemRecorder(() => createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false }, db: { retry: false },
    global: { fetch: (input, init) => request(input, { ...init, signal: AbortSignal.timeout(PRODUCT_ALERT_TIMEOUT_MS) }) },
  })) : undefined;
  setProductObserver(productDelivery({
    problems,
    env: { VERCEL_ENV: env.MAYA_VOICE_MONITORING, SLACK_PRODUCT_ALERTS_WEBHOOK_URL: env.SLACK_PRODUCT_ALERTS_WEBHOOK_URL },
    fetch: request,
    log: event => Sentry.logger.info(event.code, { ...event.attributes, [EVENT_ATTRIBUTES]: JSON.stringify(event.attributes) }),
    issue,
    suppressTracing: work => work(),
    schedule: work => {
      if (pending.size >= MAX_PENDING) throw Error("monitoring queue full");
      const task = Promise.resolve().then(work).finally(() => { pending.delete(task); });
      pending.add(task);
    },
  }));
  return {
    async flush() {
      while (pending.size) await Promise.allSettled([...pending]);
      try { await Sentry.flush(2_000); } catch { console.error("monitoring.record_failed"); }
    },
  };
}

export async function monitoredVoiceJob(
  ctx: { addShutdownCallback(callback: () => Promise<void>): void },
  work: (monitoring: { flush(): Promise<void> }) => Promise<void>,
): Promise<void> {
  const monitoring = registerVoiceMonitoring();
  ctx.addShutdownCallback(() => monitoring.flush());
  try { await work(monitoring); }
  catch (error) {
    monitorProduct("maya.worker_failed", { step: "voice" });
    await monitoring.flush();
    throw error;
  }
}
