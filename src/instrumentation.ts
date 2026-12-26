import * as Sentry from "@sentry/nextjs";
import type { Instrumentation } from "next";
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
  const options = sharedOptions(process.env, runtime);
  if (!options.enabled) return;
  Sentry.init({
    ...options,
    release: process.env.VERCEL_GIT_COMMIT_SHA,
    integrations: [Sentry.consoleLoggingIntegration({ levels: ["warn", "error"] })],
  });
  const [{ setAiObserver }, { sentryAiObserver }] = await Promise.all([import("@/lib/ai-observe"), import("@/lib/ai-observe-sentry")]);
  setAiObserver(sentryAiObserver);
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  Sentry.captureRequestError(error, request, context);
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportCrash } = await import("@/lib/product-monitoring-server");
  reportCrash(error, context.routePath);
};
