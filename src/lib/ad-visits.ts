import { isAdVisit } from "@/lib/visit-source";

export interface AdVisitRow {
  visit_id: string;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  has_gclid: boolean;
  has_fbclid: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const RATE_MAX = 500;

export const TAG_MAX = 100;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

function tag(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim().slice(0, TAG_MAX).trim();
  return t && !CONTROL.test(t) ? t : null;
}

export function adVisitRow(body: unknown): AdVisitRow | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.visitId !== "string" || !UUID.test(b.visitId)) return null;
  const row: AdVisitRow = {
    visit_id: b.visitId.toLowerCase(),
    utm_source: tag(b.utm_source),
    utm_medium: tag(b.utm_medium),
    utm_campaign: tag(b.utm_campaign),
    utm_content: tag(b.utm_content),
    has_gclid: b.has_gclid === true,
    has_fbclid: b.has_fbclid === true,
  };
  const counts = isAdVisit({ ...(row.utm_source ? { utm_source: row.utm_source } : {}), ...(row.has_gclid ? { gclid: "1" } : {}), ...(row.has_fbclid ? { fbclid: "1" } : {}) });
  return counts ? row : null;
}
