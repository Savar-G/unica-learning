import "server-only";
import { after } from "next/server";
import { vercelWaitUntil } from "@sentry/core/server";
import * as Sentry from "@sentry/nextjs";
import { problemRecorder, type ProblemRecorder } from "@/lib/problem-record";
import { isTestEvent } from "@/lib/product-alert-test-family";
import { type ProductObserver, type ProductEvent } from "@/lib/product-monitoring";
import { PRODUCT_ALERT_TIMEOUT_MS, productDelivery, type AlertRepeats } from "@/lib/product-monitoring-delivery";
import { adminClient } from "@/lib/supabase-admin";
export { productAlertText } from "@/lib/product-alert-text";
export { PRODUCT_ALERT_TIMEOUT_MS } from "@/lib/product-monitoring-delivery";

type Env = Readonly<Record<string, string | undefined>>;
interface DeliveryDeps {
  env?: Env;
  schedule?: (work: () => Promise<void>) => void;
  fetch?: typeof fetch;
  log?: (event: ProductEvent) => void;
  issue?: (code: string, attributes: ProductEvent["attributes"]) => void;
  repeats?: AlertRepeats;
  problems?: ProblemRecorder;
  isTest?: (event: ProductEvent) => Promise<boolean>;
}

const problems = problemRecorder(() => adminClient(AbortSignal.timeout(PRODUCT_ALERT_TIMEOUT_MS), { retry: false }));

const issue = (code: string, attributes: ProductEvent["attributes"]) => {
  const scope = new Sentry.Scope();
  scope.setClient(Sentry.getClient());
  scope.addEventProcessor((event) => ({
    event_id: event.event_id, timestamp: event.timestamp, platform: "javascript",
    environment: event.environment, release: event.release,
    level: "error", message: code, fingerprint: ["product", code], tags: { product_event: code }, extra: attributes,
  }));
  return Sentry.withIsolationScope(new Sentry.Scope(), () => Sentry.withScope(scope, () => {
    Sentry.captureMessage(code, { level: "error", fingerprint: ["product", code], tags: { product_event: code }, extra: attributes });
  }));
};

export function productObserver(deps: DeliveryDeps = {}): ProductObserver {
  return productDelivery({
    problems,
    ...deps,
    env: deps.env ?? process.env,
    schedule: deps.schedule ?? after,
    issue: deps.issue ?? issue,
    log: deps.log ?? ((event) => Sentry.logger.info(event.code, { product_event: event.code, ...event.attributes })),
    isTest: deps.isTest ?? isTestEvent,
    suppressTracing: Sentry.suppressTracing,
  });
}

const QUIET_ERRORS = new Set(["AbortError", "ResponseAborted"]);
const isNextSignal = (error: Error) => "digest" in error && typeof error.digest === "string" && /^[A-Z]/.test(error.digest);
const crashRepeats: AlertRepeats = new Map();

export function reportCrash(error: unknown, routePath: string, deps: DeliveryDeps = {}): void {
  if (error instanceof Error && (QUIET_ERRORS.has(error.name) || isNextSignal(error))) return;
  const route = routePath.replace(/\/\([^/]*\)/g, "").replace(/\/(?:page|route)$/, "");
  void productObserver({ repeats: crashRepeats, schedule: (work) => vercelWaitUntil(work()), ...deps })({ code: "app.crashed", attributes: { route } });
}
