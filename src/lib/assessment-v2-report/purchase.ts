import type { PlacementResult, PlacementRules, PlacementStatus } from "@/lib/assessment-v2";
import type { AttemptV2Row } from "@/lib/assessment-v2-attempt/types";
import { LEGACY_PROVINCES } from "@/lib/assessment-v2-attempt/regions";
import { lowerStart } from "@/lib/lower-placement";
import { PLANS } from "@/lib/site";
import { verifiedTopPass } from "./view";

export type PurchaseCurrency = "CAD" | "USD";

export const PLAN_PRICES: Readonly<Record<PurchaseCurrency, number | null>> = { CAD: PLANS.one.price, USD: null };

export interface V2PurchaseInput {
  status: PlacementStatus;
  reportOnly: boolean;
  country: string | null;
  province: string | null;
}

export type V2Purchase =
  | { kind: "purchase"; currency: PurchaseCurrency; monthly: number }
  | { kind: "waitlist" }
  | { kind: "none"; reason: "clear" | "report-only" | "no-region" | "no-price" };

export function purchaseCurrency({ country, province }: Pick<V2PurchaseInput, "country" | "province">): PurchaseCurrency | null {
  if (country === "US") return "USD";
  if (country === "CA") return "CAD";
  return country === null && LEGACY_PROVINCES.some((p) => p === province) ? "CAD" : null;
}

export function v2Purchase(input: V2PurchaseInput, prices: Readonly<Record<PurchaseCurrency, number | null>> = PLAN_PRICES): V2Purchase {
  if (input.status === "clear") return { kind: "none", reason: "clear" };
  if (input.reportOnly) return { kind: "none", reason: "report-only" };
  const currency = purchaseCurrency(input);
  if (!currency) return { kind: "none", reason: "no-region" };
  const monthly = prices[currency];
  return monthly === null ? { kind: "none", reason: "no-price" } : { kind: "purchase", currency, monthly };
}

type PurchaseAttempt = {
  result: Pick<PlacementResult, "status" | "start"> & Partial<Pick<PlacementResult, "levels" | "levelEvidence">>;
  reportOnly: boolean;
  rules?: Pick<PlacementRules, "liveLevels">;
  ladderVersions?: AttemptV2Row["ladderVersions"];
};

function clearsPinnedTop({ result, rules, ladderVersions }: PurchaseAttempt) {
  const range = rules?.liveLevels;
  if (result.status !== "clear" || !range || range.upper < 8 || !ladderVersions) return false;
  const levels = ladderVersions.toSorted((a, b) => a.position - b.position);
  return verifiedTopPass({ result, levels, liveLevels: range }) !== null;
}

export function attemptPurchase(attempt: PurchaseAttempt, child: Pick<V2PurchaseInput, "country" | "province">): V2Purchase {
  const status = attempt.result.status !== "clear" && attempt.result.start ? attempt.result.status : "clear";
  const waitlist = process.env.REPORT_V2_WORKBOOK_WAITLIST === "on" || lowerStart(attempt.result) !== null;
  if (waitlist && !attempt.reportOnly && purchaseCurrency(child)
    && (status !== "clear" || clearsPinnedTop(attempt))) {
    return { kind: "waitlist" };
  }
  return v2Purchase({ status, reportOnly: attempt.reportOnly, country: child.country, province: child.province });
}

export const opensCardPage = (purchase: V2Purchase): boolean => purchase.kind === "purchase" && purchase.currency === "CAD";
