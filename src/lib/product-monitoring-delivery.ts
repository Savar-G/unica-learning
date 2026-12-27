import { productAlertText } from "@/lib/product-alert-text";
import type { ProblemRecorder, RecordedProblem } from "@/lib/problem-record";
import { problemFor, type FoundProblem } from "@/lib/problems";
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
  problems?: ProblemRecorder;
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

async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  try { return await Promise.race([work, limit]); } catch { return null; } finally { clearTimeout(timer); }
}

export function productDelivery(deps: ProductDeliveryDeps): ProductObserver {
  const env = deps.env, schedule = deps.schedule, repeats: AlertRepeats = deps.repeats ?? new Map();
  const report = (code: string, attributes: ProductEvent["attributes"]) => { try { deps.issue(code, attributes); } catch { } };
  const saved = async (found: FoundProblem): Promise<RecordedProblem | null> => {
    const problem = deps.problems ? await within(deps.suppressTracing(() => deps.problems!.record(found)), PRODUCT_ALERT_TIMEOUT_MS) : null;
    if (!problem) report("monitoring.record_failed", {});
    return problem;
  };
  return (input) => {
    const event = productEvent(input.code, input.attributes);
    if (!event) return;
    try {
      if (PRODUCT_EVENTS[event.code].failure) report(event.code, event.attributes);
      else deps.log(event);
    } catch { report("monitoring.record_failed", {}); }
    if (env.VERCEL_ENV !== "production" || !PRODUCT_EVENTS[event.code].alert) return;
    const found = deps.problems ? problemFor(event) : null;
    const webhook = productAlertsWebhook(env.SLACK_PRODUCT_ALERTS_WEBHOOK_URL);
    if (!webhook && env.SLACK_PRODUCT_ALERTS_WEBHOOK_URL) report("monitoring.configuration_failed", {});
    if (!webhook && !found) return;
    const key = groupKey(event), last = key === null ? undefined : repeats.get(key), sentAt = Date.now();
    const quiet = last !== undefined && sentAt - last.sentAt < REPEAT_MS, heldHere = last?.held ?? 0;
    if (quiet) last.held++;
    else if (key !== null) repeats.set(key, { sentAt, held: 0 });
    if (quiet && !found) return;
    const undelivered = (code: string, attributes: ProductEvent["attributes"]) => {
      if (key !== null) repeats.delete(key);
      report(code, attributes);
    };
    try {
      schedule(async () => {
        const problem = found && await saved(found);
        if (!webhook || (key !== null && !(problem ? problem.alert : !quiet))) return;
        const text = key === null ? productAlertText(event) : productAlertText(event, problem ? problem.held : heldHere, problem?.id);
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const limit = new Promise<never>((_, reject) => {
            timer = setTimeout(() => { controller.abort(); reject(Error("timeout")); }, PRODUCT_ALERT_TIMEOUT_MS);
          });
          const delivery = deps.suppressTracing(() => (deps.fetch ?? fetch)(webhook, { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text, unfurl_links: false, unfurl_media: false }), signal: controller.signal, redirect: "error" }));
          const response = await Promise.race([delivery, limit]);
          if (!response.ok) throw Error("refused");
          // External (Node.js Undici / Fetch): cancel response.body to release the underlying HTTP socket without buffering Slack diagnostic text.
          void response.body?.cancel().catch(() => {});
        } catch {
          undelivered("monitoring.delivery_failed", { count: 1 });
          if (problem && deps.problems) await within(deps.problems.unsent(problem.id), PRODUCT_ALERT_TIMEOUT_MS);
        }
        finally { clearTimeout(timer); }
      });
    } catch { undelivered("monitoring.schedule_failed", {}); }
  };
}
