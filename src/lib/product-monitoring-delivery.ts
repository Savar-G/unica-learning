import { productAlertText } from "@/lib/product-alert-text";
import { PRODUCT_EVENTS, productEvent, type ProductObserver, type ProductEvent } from "@/lib/product-monitoring";

export const PRODUCT_ALERT_TIMEOUT_MS = 2_000;
export interface ProductDeliveryDeps {
  env: Readonly<Record<string, string | undefined>>;
  schedule: (work: () => Promise<void>) => void;
  fetch?: typeof fetch;
  log: (event: ProductEvent) => void;
  issue: (code: string, attributes: ProductEvent["attributes"]) => void;
  suppressTracing: <T>(work: () => T) => T;
  repeats?: AlertRepeats;
}

const REPEAT_MS = 3_600_000;
export type AlertRepeats = Map<string, { sentAt: number; held: number }>;

function groupKey({ code, attributes }: ProductEvent): string | null {
  if (code === "app.crashed") return `${code} ${attributes.route ?? ""}`;
  return PRODUCT_EVENTS[code].failure && code !== "billing.lower_placement_hold" ? code : null;
}

export function productAlertsWebhook(value: string | undefined): URL | null {
  if (!value) return null;
  try {
    const webhook = new URL(value);
    if (webhook.protocol === "https:" && webhook.hostname === "hooks.slack.com" && !webhook.port && !webhook.username
      && !webhook.password && !webhook.search && !webhook.hash && /^\/services\/[A-Za-z0-9/_-]+$/.test(webhook.pathname)) return webhook;
  } catch { }
  return null;
}

export function productDelivery(deps: ProductDeliveryDeps): ProductObserver {
  const env = deps.env, schedule = deps.schedule, repeats: AlertRepeats = deps.repeats ?? new Map();
  const report = (code: string, attributes: ProductEvent["attributes"]) => { try { deps.issue(code, attributes); } catch { } };
  return (input) => {
    const event = productEvent(input.code, input.attributes);
    if (!event) return;
    try {
      if (PRODUCT_EVENTS[event.code].failure) report(event.code, event.attributes);
      else deps.log(event);
    } catch { report("monitoring.record_failed", {}); }
    if (env.VERCEL_ENV !== "production" || !PRODUCT_EVENTS[event.code].alert || !env.SLACK_PRODUCT_ALERTS_WEBHOOK_URL) return;
    const webhook = productAlertsWebhook(env.SLACK_PRODUCT_ALERTS_WEBHOOK_URL);
    if (!webhook) { report("monitoring.configuration_failed", {}); return; }
    const key = groupKey(event), last = key === null ? undefined : repeats.get(key), sentAt = Date.now();
    if (last && sentAt - last.sentAt < REPEAT_MS) { last.held++; return; }
    if (key !== null) repeats.set(key, { sentAt, held: 0 });
    const undelivered = (code: string, attributes: ProductEvent["attributes"]) => {
      if (key !== null) repeats.delete(key);
      report(code, attributes);
    };
    try {
      schedule(async () => {
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const limit = new Promise<never>((_, reject) => {
            timer = setTimeout(() => { controller.abort(); reject(Error("timeout")); }, PRODUCT_ALERT_TIMEOUT_MS);
          });
          const delivery = deps.suppressTracing(() => (deps.fetch ?? fetch)(webhook, { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: productAlertText(event, last?.held), unfurl_links: false, unfurl_media: false }), signal: controller.signal, redirect: "error" }));
          const response = await Promise.race([delivery, limit]);
          if (!response.ok) throw Error("refused");
          // External (Node.js Undici / Fetch): cancel response.body to release the underlying HTTP socket without buffering Slack diagnostic text.
          void response.body?.cancel().catch(() => {});
        } catch { undelivered("monitoring.delivery_failed", { count: 1 }); }
        finally { clearTimeout(timer); }
      });
    } catch { undelivered("monitoring.schedule_failed", {}); }
  };
}
