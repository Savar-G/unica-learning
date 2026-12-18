import * as Sentry from "@sentry/nextjs";
import { getAnalytics } from "@/lib/analytics";
import { getConsent, subscribeConsent } from "@/lib/consent";
import { SENTRY_TUNNEL_PATH, sharedOptions } from "@/lib/sentry-options";
import { replaySwitch, type ReplayHandle } from "@/lib/sentry-replay";
import { scrubRecordingEvent } from "@/lib/sentry-scrub";

getAnalytics()?.begin();

const env = {
  NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
  NEXT_PUBLIC_SENTRY_ENABLED: process.env.NEXT_PUBLIC_SENTRY_ENABLED,
  NEXT_PUBLIC_VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV,
};
const options = sharedOptions(env, "browser");

const replay = replaySwitch({
  consented: () => getConsent() === "granted",
  subscribe: subscribeConsent,
  href: () => window.location.href,
  load: async () => {
    const { replayIntegration } = await import("@sentry/replay");
    const integration = replayIntegration({
      maskAllText: true,
      maskAllInputs: true,
      blockAllMedia: true,
      networkDetailAllowUrls: [],
      // External (@sentry/replay): disable compression so /sentry-tunnel can scrub replay URLs before forwarding.
      useCompression: false,
      stickySession: false,
      minReplayDuration: 0,
      // External (@sentry/replay): returning true from beforeErrorSampling switches buffered replay to continuous recording; return false and flush manually.
      beforeErrorSampling: () => replay.onError(),
      beforeAddRecordingEvent: (event) => scrubRecordingEvent(event),
    });
    Sentry.addIntegration(integration);
    return integration as unknown as ReplayHandle;
  },
});

if (options.enabled) {
  Sentry.init({
    ...options,
    tunnel: SENTRY_TUNNEL_PATH,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 1,
    tracePropagationTargets: [/^\//, /^https:\/\/unicalearning\.com\//],
  });
  replay.start();
}

export function onRouterTransitionStart(href: string, navigationType: string) {
  if (!options.enabled) return;
  Sentry.captureRouterTransitionStart(href, navigationType);
  void replay.check(new URL(href, window.location.href).href);
}
