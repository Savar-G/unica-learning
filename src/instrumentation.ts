// Sentry on the server and the edge (docs/sentry.md): errors, traces of every request, the warn and error console
// lines as logs, and metrics. Every one is cleaned before it leaves (src/lib/sentry-scrub.ts), and the SDK collects no
// bodies, cookies, query strings, AI prompts or answers, or database data (DATA_COLLECTION in src/lib/sentry-options.ts).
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
  // Maya's Braintrust traces (docs/maya-braintrust.md): on the server, and only when both of its settings are set, so
  // nothing more loads when it is off. They do not depend on Sentry: with Sentry off, Maya's observer runs alone.
  const maya = runtime === "server" && process.env.BRAINTRUST_API_KEY && process.env.BRAINTRUST_MAYA_ENABLED ? await mayaAiObserver() : null;
  const options = sharedOptions(process.env, runtime);
  if (!options.enabled) {
    if (maya) (await import("@/lib/ai-observe")).setAiObserver(maya);
    return;
  }
  Sentry.init({
    ...options,
    release: process.env.VERCEL_GIT_COMMIT_SHA,
    // console.warn and console.error become logs. info and log lines stay in Vercel only: they are many, and a few
    // print counts that the team digest already sends.
    integrations: [Sentry.consoleLoggingIntegration({ levels: ["warn", "error"] })],
  });
  // AI requests get their spans and metrics (src/lib/ai-observe-sentry.ts), with Maya's inside them when it is on.
  const [{ setAiObserver, composeAiObservers }, { sentryAiObserver }] = await Promise.all([import("@/lib/ai-observe"), import("@/lib/ai-observe-sentry")]);
  setAiObserver(maya ? composeAiObservers(sentryAiObserver, maya) : sentryAiObserver);
}

/** Maya's AI observer when its switch is on (src/lib/maya-braintrust.ts), else null. */
async function mayaAiObserver(): Promise<AiObserver | null> {
  const [{ after }, { mayaTracerFromEnv }] = await Promise.all([import("next/server"), import("@/lib/maya-braintrust")]);
  const tracer = mayaTracerFromEnv(process.env, { retain: (work) => after(() => work) });
  return tracer.enabled ? tracer.aiObserver() : null;
}

// Errors of Server Components, route handlers, server actions and the proxy.
export const onRequestError = Sentry.captureRequestError;
