import * as Sentry from "@sentry/nextjs";
import type { AiObserver } from "@/lib/ai-observe";
import { sharedOptions } from "@/lib/sentry-options";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const [{ after }, { configureAiUsageLifetime }] = await Promise.all([import("next/server"), import("@/lib/ai-usage")]);
    configureAiUsageLifetime((write) => after(() => write));
  }
  const runtime = process.env.NEXT_RUNTIME === "edge" ? "edge" : "server";
  if (runtime === "server") {
    const [{ setProductObserver }, { productObserver }] = await Promise.all([import("@/lib/product-monitoring"), import("@/lib/product-monitoring-server")]);
    setProductObserver(productObserver());
  }
  const maya = runtime === "server" && process.env.BRAINTRUST_API_KEY && process.env.BRAINTRUST_MAYA_ENABLED ? await mayaAiObserver() : null;
  const options = sharedOptions(process.env, runtime);
  if (!options.enabled) {
    if (maya) (await import("@/lib/ai-observe")).setAiObserver(maya);
    return;
  }
  Sentry.init({
    ...options,
    release: process.env.VERCEL_GIT_COMMIT_SHA,
    integrations: [Sentry.consoleLoggingIntegration({ levels: ["warn", "error"] })],
  });
  const [{ setAiObserver, composeAiObservers }, { sentryAiObserver }] = await Promise.all([import("@/lib/ai-observe"), import("@/lib/ai-observe-sentry")]);
  setAiObserver(maya ? composeAiObservers(sentryAiObserver, maya) : sentryAiObserver);
}

async function mayaAiObserver(): Promise<AiObserver | null> {
  const [{ after }, { mayaTracerFromEnv }] = await Promise.all([import("next/server"), import("@/lib/maya-braintrust")]);
  const tracer = mayaTracerFromEnv(process.env, { retain: (work) => after(() => work) });
  return tracer.enabled ? tracer.aiObserver() : null;
}

export const onRequestError = Sentry.captureRequestError;
