// The Workbook 1 offer on an owned v2 report. A finished placement with a start topic can reach the
// waitlist during launch or use the existing purchase rules. The report and its action routes share this decision.
import type { PlacementResult, PlacementRules, PlacementStatus } from "@/lib/assessment-v2";
import type { AttemptV2Row } from "@/lib/assessment-v2-attempt/types";
import { LEGACY_PROVINCES } from "@/lib/assessment-v2-attempt/regions";
import { lowerStart } from "@/lib/lower-placement";
import { PLANS } from "@/lib/site";
import { verifiedTopPass } from "./view";

export type PurchaseCurrency = "CAD" | "USD";

/**
 * The monthly price of one child's plan in each currency. USD is null: US price and shipping are outside the v2 spec
 * (UNI-305), and only a founder sets them. Never put a made-up price here. A USD price also needs a USD card page with
 * US shipping (src/lib/stripe.ts opens CAD pages that ship within Canada only).
 */
export const PLAN_PRICES: Readonly<Record<PurchaseCurrency, number | null>> = { CAD: PLANS.one.price, USD: null };

export interface V2PurchaseInput {
  status: PlacementStatus;
  /** A check-in for a child who already has a v2 book: the parent has bought already. */
  reportOnly: boolean;
  /** children.country ("CA" or "US"); null for a child added before v2 regions (or through Add child before UNI-346). */
  country: string | null;
  /** children.province: the v1 value, which every child has. */
  province: string | null;
}

export type V2Purchase =
  | { kind: "purchase"; currency: PurchaseCurrency; monthly: number }
  | { kind: "waitlist" }
  | { kind: "none"; reason: "clear" | "report-only" | "no-region" | "no-price" };

/**
 * The family's currency: USD in the United States, CAD in Canada. CAD needs positive evidence (R6): `country = 'CA'`, or
 * no country and one of the five named Canadian provinces. A child with no country and "other" (or no province) may live
 * anywhere (Add child saved no country before UNI-346), so it has no region and no purchase step until the parent sets one.
 */
export function purchaseCurrency({ country, province }: Pick<V2PurchaseInput, "country" | "province">): PurchaseCurrency | null {
  if (country === "US") return "USD";
  if (country === "CA") return "CAD";
  return country === null && LEGACY_PROVINCES.some((p) => p === province) ? "CAD" : null;
}

/** Whether the report offers Workbook 1, and at what price; `prices` is for tests. */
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

/** A verified top pass can join the waitlist from Level 8 onward. Earlier Clear reports keep the call step. */
function clearsPinnedTop({ result, rules, ladderVersions }: PurchaseAttempt) {
  const range = rules?.liveLevels;
  if (result.status !== "clear" || !range || range.upper < 8 || !ladderVersions) return false;
  const levels = ladderVersions.toSorted((a, b) => a.position - b.position);
  return verifiedTopPass({ result, levels, liveLevels: range }) !== null;
}

/**
 * The purchase step of a finished attempt, shared by the report and its action routes. A start below Level 3 is never
 * sold, with the waitlist setting on or off (UNI-383): there is no workbook of that level yet.
 */
export function attemptPurchase(attempt: PurchaseAttempt, child: Pick<V2PurchaseInput, "country" | "province">): V2Purchase {
  const status = attempt.result.status !== "clear" && attempt.result.start ? attempt.result.status : "clear";
  const waitlist = process.env.REPORT_V2_WORKBOOK_WAITLIST === "on" || lowerStart(attempt.result) !== null;
  if (waitlist && !attempt.reportOnly && purchaseCurrency(child)
    && (status !== "clear" || clearsPinnedTop(attempt))) {
    return { kind: "waitlist" };
  }
  return v2Purchase({ status, reportOnly: attempt.reportOnly, country: child.country, province: child.province });
}

/** The card routes open a CAD card page only (src/lib/stripe.ts), so only a CAD purchase may reach it. */
export const opensCardPage = (purchase: V2Purchase): boolean => purchase.kind === "purchase" && purchase.currency === "CAD";
