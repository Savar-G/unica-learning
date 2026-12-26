import { PACIFIC_ZONE, addMonths, familyZone, localDateTime, localMonth, oldestChildRegion, type FamilyZone } from "@/lib/family-time";
import { PLANS } from "@/lib/site";
import { planTerms } from "@/lib/subscription-plan";
import { parseDetails, type UsageDetail } from "@/lib/admin-ai-usage";

export const CHILD_COST_PATH = "/admin/ai/children";

export const WORKBOOK_PHYSICAL_COST_CAD = 22;
export const WORKBOOK_PHYSICAL_COST_CENTS = Math.round(WORKBOOK_PHYSICAL_COST_CAD * 100);

export const PLAN_PRICE_CENTS = planTerms(PLANS.one.price).monthlyCents;

export const MONTHS = [
  { key: "0", label: "This month" },
  { key: "1", label: "Last month" },
  { key: "2", label: "Two months ago" },
] as const;
export type MonthKey = (typeof MONTHS)[number]["key"];

export function parseMonthKey(value: string | string[] | undefined): MonthKey {
  const v = Array.isArray(value) ? value[0] : value;
  return MONTHS.some((m) => m.key === v) ? (v as MonthKey) : "0";
}

export const monthFor = (key: MonthKey, now: number): string => addMonths(localMonth(now, PACIFIC_ZONE), -Number(key));

export interface CostPlan {
  kind: string | null;
  monthlyCents: number | null;
  endsAt: string | null;
  endingFree: boolean;
  agreedCents: number | null;
  currency?: string | null;
}
export interface CostChild { id: string; firstName: string; createdAt: string; province: string | null; country?: string | null; subdivision?: string | null; plan: CostPlan }
export interface CostFamily {
  parentId: string;
  name: string | null;
  email: string | null;
  timeZone: string | null;
  postal: string | null;
  isTest: boolean;
  children: CostChild[];
}
export interface FamilyBounds { parentId: string; from: string; to: string }
export interface CostSums {
  details?: UsageDetail[] | null;
  parentId: string;
  childId: string | null;
  aiUsd: number;
  mayaModelMicros: number;
  speechMicros: number;
  voiceMicros: number;
  calls: number;
  subscriptionCalls: number;
  unpricedCalls: number;
  workbooksShipped: number;
}
export interface BudgetLine { name: string; cents: number; entries: number }

export interface UnitCostReader {
  families(): Promise<CostFamily[]>;
  sums(bounds: readonly FamilyBounds[], month: string): Promise<{ sums: CostSums[]; budget: BudgetLine[] }>;
}

export interface ChildMonth {
  details?: UsageDetail[] | null;
  parentId: string;
  familyName: string;
  childId: string | null;
  childName: string;
  plan: string;
  aiCents: number;
  voiceCents: number;
  workbooks: number;
  physicalCents: number;
  totalCents: number;
  paidCents: number | null;
  marginCents: number | null;
  calls: number;
  subscriptionCalls: number;
  unpricedCalls: number;
}
export interface UnitCostView {
  month: string;
  rate: number;
  rows: ChildMonth[];
  totals: { costCents: number; paidCents: number; marginCents: number; subscriptionCalls: number; unpricedCalls: number; unknownPaid: number };
  paying: { children: number; avgCostCents: number | null; priceCents: number };
  physical: { workbooks: number; estimateCents: number; budget: BudgetLine[]; budgetCents: number };
  pastMonth: boolean;
}

export function familyBounds(families: readonly CostFamily[], month: string): FamilyBounds[] {
  const next = `${addMonths(month, 1)}-01`;
  const byZone = new Map<FamilyZone, Pick<FamilyBounds, "from" | "to">>();
  return families.map((f) => {
    const zone = familyZone({ timeZone: f.timeZone, postal: f.postal, ...oldestChildRegion(f.children.map((c) => ({ id: c.id, created_at: c.createdAt, province: c.province, country: c.country, subdivision: c.subdivision }))) });
    let bounds = byZone.get(zone);
    if (!bounds) {
      bounds = {
        from: new Date(localDateTime(`${month}-01`, zone)).toISOString(),
        to: new Date(localDateTime(next, zone)).toISOString(),
      };
      byZone.set(zone, bounds);
    }
    return { parentId: f.parentId, ...bounds };
  });
}

const PLAN_LABEL: Record<string, string> = {
  free_month: "free month", paying: "paying", ending: "ending", payment_failed: "payment failed", paused: "paused", ended: "ended", not_started: "card saved",
};

export function paidInMonth(plan: CostPlan, monthFrom: string): number | null {
  switch (plan.kind) {
    case "paying": return plan.monthlyCents ?? plan.agreedCents ?? null;
    case "ending":
      if (plan.endingFree || !plan.endsAt || Date.parse(plan.endsAt) <= Date.parse(monthFrom)) return 0;
      return plan.monthlyCents ?? plan.agreedCents ?? null;
    default: return 0;
  }
}

const UNITS_PER_CENT = BigInt(10) ** BigInt(13);
const UNITS_PER_CAD_MICRO = BigInt(10) ** BigInt(9);
const nanoUsd = (usd: number): bigint => BigInt(Math.round(usd * 1e9));
const rateMillionths = (rate: number): bigint => BigInt(Math.round(rate * 1e6));
const microsUnits = (micros: number): bigint => BigInt(Math.round(micros)) * UNITS_PER_CAD_MICRO;
const roundUnits = (units: bigint): number => {
  const neg = units < BigInt(0);
  const abs = neg ? -units : units;
  const cents = Number((abs + UNITS_PER_CENT / BigInt(2)) / UNITS_PER_CENT);
  return neg ? -cents : cents;
};

export function buildView(input: {
  families: readonly CostFamily[]; bounds: readonly FamilyBounds[]; sums: readonly CostSums[]; budget: readonly BudgetLine[];
  month: string; rate: number; withTests: boolean; now: number;
}): UnitCostView {
  const { rate } = input;
  const families = input.families.filter((f) => input.withTests || !f.isTest);
  const fromOf = new Map(input.bounds.map((b) => [b.parentId, b.from]));
  const sumOf = new Map(input.sums.map((s) => [`${s.parentId}:${s.childId ?? ""}`, s]));
  const rows: ChildMonth[] = [];
  const row = (f: CostFamily, child: CostChild | null, s: CostSums | undefined): ChildMonth | null => {
    const from = fromOf.get(f.parentId);
    if (!from) return null;
    const charged = child ? paidInMonth(child.plan, from) : 0;
    const paid = charged !== null && child?.plan.currency === "USD" ? Math.round(charged * rate) : charged;
    const workbooks = s?.workbooksShipped ?? 0;
    const physical = workbooks * WORKBOOK_PHYSICAL_COST_CENTS;
    const aiUnits = nanoUsd(s?.aiUsd ?? 0) * rateMillionths(rate) + microsUnits(s?.mayaModelMicros ?? 0);
    const voiceUnits = microsUnits(s?.speechMicros ?? 0) + microsUnits(s?.voiceMicros ?? 0);
    const total = roundUnits(aiUnits + voiceUnits) + physical;
    const calls = s?.calls ?? 0;
    if (!s && paid === 0 && child?.plan.kind !== "free_month") return null;
    if (s && total === 0 && calls === 0 && workbooks === 0 && paid === 0 && child?.plan.kind !== "free_month") return null;
    return {
      details: s?.details?.map((d) => ({ ...d, parentName: f.name || f.email || "Family", childName: child?.firstName ?? "No child assigned" })) ?? null,
      parentId: f.parentId, familyName: f.name || f.email || "Family", childId: child?.id ?? null, childName: child ? child.firstName : "No child named",
      plan: child ? (child.plan.kind ? PLAN_LABEL[child.plan.kind] ?? child.plan.kind : "no plan") : "-",
      aiCents: roundUnits(aiUnits), voiceCents: roundUnits(voiceUnits), workbooks, physicalCents: physical,
      totalCents: total, paidCents: paid, marginCents: paid === null ? null : paid - total,
      calls, subscriptionCalls: s?.subscriptionCalls ?? 0, unpricedCalls: s?.unpricedCalls ?? 0,
    };
  };
  for (const f of families) {
    for (const c of f.children) {
      const r = row(f, c, sumOf.get(`${f.parentId}:${c.id}`));
      if (r) rows.push(r);
    }
    const none = sumOf.get(`${f.parentId}:`);
    if (none) {
      const r = row(f, null, none);
      if (r) rows.push(r);
    }
  }
  rows.sort((a, b) => b.totalCents - a.totalCents || (a.marginCents ?? 0) - (b.marginCents ?? 0) || a.familyName.localeCompare(b.familyName));
  const sum = (pick: (r: ChildMonth) => number | null) => rows.reduce((t, r) => t + (pick(r) ?? 0), 0);
  const paying = rows.filter((r) => r.childId && r.paidCents !== null && r.paidCents > 0);
  const budgetCents = input.budget.reduce((t, b) => t + b.cents, 0);
  const workbooks = sum((r) => r.workbooks);
  return {
    month: input.month, rate, rows,
    totals: { costCents: sum((r) => r.totalCents), paidCents: sum((r) => r.paidCents), marginCents: sum((r) => r.marginCents), subscriptionCalls: sum((r) => r.subscriptionCalls), unpricedCalls: sum((r) => r.unpricedCalls), unknownPaid: rows.filter((r) => r.paidCents === null).length },
    paying: { children: paying.length, avgCostCents: paying.length ? Math.round(paying.reduce((t, r) => t + r.totalCents, 0) / paying.length) : null, priceCents: PLAN_PRICE_CENTS },
    physical: { workbooks, estimateCents: workbooks * WORKBOOK_PHYSICAL_COST_CENTS, budget: [...input.budget], budgetCents },
    pastMonth: input.month !== localMonth(input.now, PACIFIC_ZONE),
  };
}

export async function readChildUnitCost(reader: UnitCostReader, opts: { month: string; rate: number; withTests: boolean; now: number }): Promise<UnitCostView> {
  const all = await reader.families();
  const families = all.filter((f) => opts.withTests || !f.isTest);
  const bounds = familyBounds(families, opts.month);
  const { sums, budget } = await reader.sums(bounds, opts.month);
  return buildView({ families, bounds, sums, budget, ...opts });
}

const num = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((r): r is Record<string, unknown> => !!r && typeof r === "object") : []);

export function parseFamilies(raw: unknown): CostFamily[] {
  return rows(raw).flatMap((f) => {
    const parentId = str(f.parent_id);
    if (!parentId) return [];
    return [{
      parentId, name: str(f.name), email: str(f.email), timeZone: str(f.time_zone), postal: str(f.postal), isTest: f.is_test === true,
      children: rows(f.children).flatMap((c) => {
        const id = str(c.id);
        if (!id) return [];
        return [{
          id, firstName: str(c.first_name) ?? "Child", createdAt: str(c.created_at) ?? "", province: str(c.province), country: str(c.country), subdivision: str(c.subdivision),
          plan: { kind: str(c.plan_kind), monthlyCents: c.monthly_cents === null || c.monthly_cents === undefined ? null : num(c.monthly_cents), endsAt: str(c.ends_at), endingFree: c.ending_free === true,
            agreedCents: c.agreed_cents === null || c.agreed_cents === undefined ? null : num(c.agreed_cents), currency: str(c.currency) },
        }];
      }),
    }];
  });
}

export function parseSums(raw: unknown): { sums: CostSums[]; budget: BudgetLine[] } {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    sums: rows(o.sums).flatMap((s) => {
      const parentId = str(s.parent_id);
      if (!parentId) return [];
      return [{
        details: Array.isArray(s.details) ? parseDetails(s.details) : null,
        parentId, childId: str(s.child_id), aiUsd: num(s.ai_usd), mayaModelMicros: num(s.maya_model_micros), speechMicros: num(s.speech_micros), voiceMicros: num(s.voice_micros),
        calls: num(s.calls), subscriptionCalls: num(s.subscription_calls), unpricedCalls: num(s.unpriced_calls), workbooksShipped: num(s.workbooks_shipped),
      }];
    }),
    budget: rows(o.budget).map((b) => ({ name: str(b.name) ?? "Budget", cents: num(b.cents), entries: num(b.entries) })),
  };
}
