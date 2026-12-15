import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";
import { referrerHeaders } from "./src/lib/referrer-policy";
import { workbookV2TraceFiles } from "./src/lib/workbook-v2/render/vercel";

const POSTHOG = process.env.NEXT_PUBLIC_POSTHOG_INGEST ?? "https://us.i.posthog.com";
const POSTHOG_ASSETS = POSTHOG.replace(".i.posthog.com", "-assets.i.posthog.com");

const CHROMIUM_ROUTES = [
  "/api/workbook-render-check", "/api/admin/children/[id]/workbook-runs", "/api/workbook-runs/[id]/resume", "/api/account/children/[id]/monthly-summary",
  "/api/first-pages/[id]/run", "/api/admin/workbook-runs/[id]/server", "/api/admin/workbooks/runs/[id]/edit",
];
const CHROMIUM_FILES = [
  "./node_modules/@sparticuz/chromium/bin/**", "./src/ds/fonts/Geist.woff2", "./src/ds/fonts/GeistMono.woff2",
  "./THIRD_PARTY_NOTICES.md", "./node_modules/@sparticuz/chromium/LICENSE", "./node_modules/qrcode/license",
  "./node_modules/jsqr/LICENSE", "./node_modules/sharp/LICENSE",
];
// The v2 book job (UNI-141) draws with the pinned Typst that `npm run typst:stage` puts in .workbook-v2/ at build time
// (vercel.json buildCommand), with its drawing file and fonts, and so does the timing check of the three checks of each
// book (UNI-259). The next book of a test family (UNI-260) runs the same job from the admin "Prepare next workbook" route
// and the day-7 cron. The admin bank check and freeze (UNI-270) draw the bank's sheets, and the admin cover route (UNI-252)
// draws a book's cover. No other route gets Typst. A route
// in both lists gets both sets of files.
const WORKBOOK_V2_ROUTES = [
  "/api/workbook-v2-publish", "/api/workbook-v2-book-checks", "/api/admin/children/[id]/workbook-runs", "/api/next-book-prepare",
  // UNI-268: the sheet review draws the pages of a sheet that the render cache does not have yet.
  "/admin/bank/sheets/[sheetId]", "/api/admin/bank/sheets/[sheetId]/review",
  "/api/admin/bank-check", "/api/report-preview/[id]/run",
  // UNI-252: the admin cover and print PDF of a v2 book draw its cover with the same Typst and fonts.
  "/api/admin/workbooks/[id]/cover",
];

const nextConfig: NextConfig = {
  images: {
    formats: ["image/avif", "image/webp"],
    // 90 is for photos of people (the founders photo on /our-story), where 75 looks soft.
    qualities: [75, 90],
  },
  // First-party proxies so ad blockers do not drop funnel events or Sentry reports.
  // /monitoring goes through our own Next.js rewrite to /sentry-tunnel (src/app/sentry-tunnel/route.ts) instead of
  // withSentryConfig's deprecated tunnelRoute: in @sentry/nextjs 11.14+, tunnelRoute enables Node http.Server emit
  // interception that swallows POST /monitoring before Next.js/Vercel sees it, bypassing bareRequest() privacy
  // scrubbing and hanging Vercel Fluid Compute functions until their 300 s timeout after returning HTTP 200.
  async rewrites() {
    return [
      { source: "/ingest/static/:path*", destination: `${POSTHOG_ASSETS}/static/:path*` },
      { source: "/ingest/:path*", destination: `${POSTHOG}/:path*` },
      { source: "/monitoring", destination: "/sentry-tunnel" },
    ];
  },
  skipTrailingSlashRedirect: true,
  // CI (`lint-and-types` in .github/workflows/ci.yml, required by Vercel's `test` Deployment Check) and
  // .github/workflows/blog-publish.yml already type-check the app with `npm run typecheck` (`tsgo`).
  // Vercel sets NEXT_BUILD_SKIP_TYPECHECK=1 so production builds do not burn ~75s of build CPU and peak RAM
  // running a redundant `tsc` pass (which also tripped Elastic Build Machine into 8-core Enhanced). Local
  // `npm run build` keeps the type check unless NEXT_BUILD_SKIP_TYPECHECK=1 is explicitly set.
  typescript: { ignoreBuildErrors: process.env.NEXT_BUILD_SKIP_TYPECHECK === "1" },
  // The workbook renderer (#309; the render check and the workbook job, #312) and the monthly summary PDF (#562) run the
  // serverless Chromium build, whose compressed browser files the trace does not find, embed the template's fonts, and
  // carry the licence notices of what they run and embed. Turbopack matches the keys as globs, where "[id]" unescaped is a
  // character class: built with the brackets unescaped, the traces of the three dynamic routes held no Chromium file and
  // no notice (route.js.nft.json in .next), so the brackets are escaped.
  // Every route that runs a render: the ones that call runWorkbookJobNow or runFirstPagesNow (first pages, #322), the render
  // check and the monthly summary. Routes that only queue a run (report finish, reminders, admin first pages) run no engine.
  outputFileTracingIncludes: Object.fromEntries([...new Set([...CHROMIUM_ROUTES, ...WORKBOOK_V2_ROUTES])].map((route) => [
    route.replace(/[[\]]/g, "\\$&"),
    [...(CHROMIUM_ROUTES.includes(route) ? CHROMIUM_FILES : []), ...(WORKBOOK_V2_ROUTES.includes(route) ? workbookV2TraceFiles() : [])],
  ])),
  // Pages whose address can hold an id or a token (a Stripe session, a report id, a sign-in, unsubscribe or test resume
  // token) send only the origin, or no referrer, so the next page, and any tag on it, never sees the full address (D-126).
  async headers() {
    return [
      ...referrerHeaders(),
      { source: "/video/getting-started-2233b9cf6247.mp4", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }, { key: "X-Robots-Tag", value: "noindex" }] },
    ];
  },
};

// Sentry (docs/sentry.md): source maps go up during the Vercel build, with SENTRY_AUTH_TOKEN (Production only; without
// it the build skips the upload and still passes), and are deleted from the deployment after. The browser sends to
// Sentry through /monitoring (tunnel in src/instrumentation-client.ts, rewritten above to src/app/sentry-tunnel/route.ts),
// so ad blockers keep error reports and Sentry never sees a visitor's IP, Referer, or unscrubbed replay URLs.
export default withSentryConfig(nextConfig, {
  org: "unica-learning",
  project: "unica-web",
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  widenClientFileUpload: true,
});
