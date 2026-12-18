import "server-only";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-store";
import { showTestFamilies } from "@/lib/admin-test-families-server";
import { loadPosthogTraffic, posthogConfig, type PosthogTraffic } from "@/lib/posthog-traffic";
import { parseSiteTraffic, trafficCall, trafficRange, type SiteTraffic, type TrafficRange } from "@/lib/site-traffic";

export interface TrafficPage {
  who: string;
  range: TrafficRange;
  withTests: boolean;
  site: SiteTraffic | null;
  siteError: string | null;
  posthog: PosthogTraffic | null;
  posthogConfigured: boolean;
  counterDays: number | null;
}

export async function loadTraffic(raw: Record<string, string | string[] | undefined>): Promise<TrafficPage> {
  await connection();
  const range = trafficRange(typeof raw.range === "string" ? raw.range : undefined);
  const admin = await requireAdmin();
  const withTests = await showTestFamilies();
  const config = posthogConfig();
  const [site, posthog] = await Promise.all([
    admin.db.rpc("admin_site_traffic", trafficCall(range, withTests)),
    config ? loadPosthogTraffic(config, Date.now(), range.days) : Promise.resolve(null),
  ]);
  const parsed = site.error ? null : parseSiteTraffic(site.data);
  if (site.error) console.error("[admin] traffic failed", site.error.code ?? "", site.error.message);
  return {
    who: admin.email,
    range,
    withTests,
    site: parsed,
    siteError: site.error ? "The visit counter could not be read. Try again in a minute." : null,
    posthog,
    posthogConfigured: config !== null,
    counterDays: parsed?.firstHit ? Math.floor((Date.now() - Date.parse(parsed.firstHit)) / 86_400_000) : null,
  };
}
