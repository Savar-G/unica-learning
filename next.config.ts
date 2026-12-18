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
const WORKBOOK_V2_ROUTES = [
  "/api/workbook-v2-publish", "/api/workbook-v2-book-checks", "/api/admin/children/[id]/workbook-runs", "/api/next-book-prepare",
  "/admin/bank/sheets/[sheetId]", "/api/admin/bank/sheets/[sheetId]/review",
  "/api/admin/bank-check", "/api/report-preview/[id]/run",
  "/api/admin/workbooks/[id]/cover",
];

const nextConfig: NextConfig = {
  images: {
    formats: ["image/avif", "image/webp"],
    qualities: [75, 90],
  },
  // External (@sentry/nextjs 11.14+ / Vercel Fluid Compute / ad blockers): proxy Sentry/PostHog locally because ad blockers drop direct domains, and withSentryConfig's tunnelRoute intercepts http.Server emits before Next.js, bypassing scrubbing and hanging Fluid Compute until the 300 s timeout.
  async rewrites() {
    return [
      { source: "/ingest/static/:path*", destination: `${POSTHOG_ASSETS}/static/:path*` },
      { source: "/ingest/:path*", destination: `${POSTHOG}/:path*` },
      { source: "/monitoring", destination: "/sentry-tunnel" },
    ];
  },
  skipTrailingSlashRedirect: true,
  // External (Next.js / Vercel): next build runs a redundant tsc pass that triggers Vercel Elastic Build Machine, so Vercel sets NEXT_BUILD_SKIP_TYPECHECK=1 while CI runs tsgo.
  typescript: { ignoreBuildErrors: process.env.NEXT_BUILD_SKIP_TYPECHECK === "1" },
  // External (Turbopack / @sparticuz/chromium): file tracing misses @sparticuz/chromium binaries, and Turbopack evaluates outputFileTracingIncludes keys as globs where unescaped [id] acts as a character class.
  outputFileTracingIncludes: Object.fromEntries([...new Set([...CHROMIUM_ROUTES, ...WORKBOOK_V2_ROUTES])].map((route) => [
    route.replace(/[[\]]/g, "\\$&"),
    [...(CHROMIUM_ROUTES.includes(route) ? CHROMIUM_FILES : []), ...(WORKBOOK_V2_ROUTES.includes(route) ? workbookV2TraceFiles() : [])],
  ])),
  async headers() {
    return [
      ...referrerHeaders(),
      { source: "/video/getting-started-2233b9cf6247.mp4", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }, { key: "X-Robots-Tag", value: "noindex" }] },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  org: "unica-learning",
  project: "unica-web",
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  widenClientFileUpload: true,
});
