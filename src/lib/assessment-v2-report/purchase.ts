// The purchase step of a v2 report (UNI-324): who may buy Workbook 1 from the report. A child with a start topic
// ("placed" or "early sign") in any Canadian province or US state reaches it; a "Clear" child has no Workbook 1, so no
// step (the team digest tells the team instead). For new tests this replaces the BC-only card path (D-053); old reports
// keep theirs. Pure: no database, no clock. The report page and the card routes both ask this one function.
import type { PlacementResult, PlacementStatus } from "@/lib/assessment-v2";
import { LEGACY_PROVINCES } from "@/lib/assessment-v2-attempt/regions";
import { PLANS } from "@/lib/site";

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

/** The purchase step of a finished attempt: a result with no start topic reads "Clear", as the report shows it (view.ts). */
export function attemptPurchase(attempt: { result: Pick<PlacementResult, "status" | "start">; reportOnly: boolean }, child: Pick<V2PurchaseInput, "country" | "province">): V2Purchase {
  const status = attempt.result.status !== "clear" && attempt.result.start ? attempt.result.status : "clear";
  return v2Purchase({ status, reportOnly: attempt.reportOnly, country: child.country, province: child.province });
}

/** The card routes open a CAD card page only (src/lib/stripe.ts), so only a CAD purchase may reach it. */
export const opensCardPage = (purchase: V2Purchase): boolean => purchase.kind === "purchase" && purchase.currency === "CAD";
