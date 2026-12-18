import { addMonths, localMonth, type FamilyZone } from "@/lib/family-time";
import type { DeliveryCorrectionRecord, DeliveryRecord } from "@/lib/parent-view";

export function firstDeliveryMonth(
  deliveries: readonly DeliveryRecord[],
  corrections: readonly DeliveryCorrectionRecord[],
  childId: string,
  zone: FamilyZone,
): string | null {
  const times = deliveries.filter((d) => d.childId === childId).map((d) => {
    const corrected = corrections.filter((c) => c.workbookId === d.workbookId).reduce<DeliveryCorrectionRecord | null>((best, c) => (!best || c.auditId > best.auditId ? c : best), null);
    return Date.parse(corrected?.deliveredAt ?? d.deliveredAt);
  }).filter((t) => Number.isFinite(t));
  return times.length > 0 ? localMonth(Math.min(...times), zone) : null;
}

export function offeredSummaryMonth(first: string | null, now: number, zone: FamilyZone): string | null {
  const lastFinished = addMonths(localMonth(now, zone), -1);
  return first !== null && first <= lastFinished ? lastFinished : null;
}
