import type { Stage } from "@/lib/admin-dashboard";

export const FLYERS = {
  a: { name: "Flyer A", headline: "A math learning program made for your child.", look: "Photo of a boy writing, price in handwriting" },
  b: { name: "Flyer B", headline: "A workbook made for one child: yours.", look: "Colour field, rounded cards, tilted photo" },
} as const;
export type FlyerCode = keyof typeof FLYERS;
export const FLYER_CODES = Object.keys(FLYERS) as FlyerCode[];
export const isFlyerCode = (s: string): s is FlyerCode => Object.hasOwn(FLYERS, s);

export const FLYER_SOURCE = "flyer";
export const FLYER_CAMPAIGN = "door-to-door";

export function flyerDestination(code: FlyerCode): string {
  const tags = new URLSearchParams({ utm_source: FLYER_SOURCE, utm_medium: "print", utm_campaign: FLYER_CAMPAIGN, utm_content: code });
  return `/?${tags}`;
}

export const flyerUrl = (code: FlyerCode, origin = "https://unicalearning.com") => `${origin}/f/${code}`;

const NOT_A_PERSON = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|telegram|discord|slack|curl|wget|python|go-http|headless|monitor/i;
export const isLikelyBot = (userAgent: string | null) => !userAgent || NOT_A_PERSON.test(userAgent);

export interface FlyerRow {
  code: FlyerCode;
  delivered: number;
  scans: number;
  accounts: number;
  started: number;
  finished: number;
  cardSaved: number;
  paying: number;
}

export interface FlyerInput {
  parents: { id: string; source: Record<string, string> | null }[];
  families: { id: string; test: boolean; reached: Partial<Record<Stage, string>> }[];
  scans: Partial<Record<FlyerCode, number>>;
  delivered: Partial<Record<FlyerCode, number>>;
  withTests?: boolean;
}

export function flyerOf(source: Record<string, string> | null): FlyerCode | null {
  if (source?.utm_source?.trim().toLowerCase() !== FLYER_SOURCE) return null;
  const content = source.utm_content?.trim().toLowerCase() ?? "";
  return isFlyerCode(content) ? content : null;
}

export function flyerRows({ parents, families, scans, delivered, withTests = false }: FlyerInput): FlyerRow[] {
  const family = new Map(families.map((f) => [f.id, f]));
  const rows = Object.fromEntries(
    FLYER_CODES.map((code) => [code, { code, delivered: delivered[code] ?? 0, scans: scans[code] ?? 0, accounts: 0, started: 0, finished: 0, cardSaved: 0, paying: 0 } satisfies FlyerRow]),
  ) as Record<FlyerCode, FlyerRow>;
  for (const p of parents) {
    const code = flyerOf(p.source);
    const f = family.get(p.id);
    if (!code || !f || (f.test && !withTests)) continue;
    const row = rows[code];
    row.accounts += 1;
    if (f.reached.started) row.started += 1;
    if (f.reached.finished) row.finished += 1;
    if (f.reached.card_saved) row.cardSaved += 1;
    if (f.reached.paying) row.paying += 1;
  }
  return FLYER_CODES.map((c) => rows[c]);
}

export const per100 = (n: number, delivered: number): number | null => (delivered > 0 ? Math.round((n / delivered) * 1000) / 10 : null);

export function fisherPValue(x1: number, n1: number, x2: number, n2: number): number | null {
  if (n1 <= 0 || n2 <= 0 || x1 < 0 || x2 < 0 || x1 > n1 || x2 > n2) return null;
  const k = x1 + x2;
  const lo = Math.max(0, k - n2);
  const hi = Math.min(k, n1);
  const logs: number[] = [0];
  for (let x = lo; x < hi; x++) logs.push(logs[logs.length - 1] + Math.log(((n1 - x) * (k - x)) / ((x + 1) * (n2 - k + x + 1))));
  const max = Math.max(...logs);
  const weights = logs.map((l) => Math.exp(l - max));
  const total = weights.reduce((s, w) => s + w, 0);
  const observed = weights[x1 - lo];
  const p = weights.reduce((s, w) => (w <= observed * (1 + 1e-7) ? s + w : s), 0) / total;
  return Math.min(1, p);
}

export interface Verdict {
  status: "need-delivered" | "check-delivered" | "no-signups" | "too-early" | "leaning" | "clear" | "even";
  text: string;
  leader: FlyerCode | null;
}

export const MIN_SIGNUPS = 10;
export const TARGET_SIGNUPS = 40;

export function flyerVerdict(a: FlyerRow, b: FlyerRow): Verdict {
  if (a.delivered <= 0 || b.delivered <= 0) return { status: "need-delivered", leader: null, text: "Enter how many of each flyer you handed out. Without that, the two flyers cannot be compared fairly." };
  if (a.accounts > a.delivered || b.accounts > b.delivered) return { status: "check-delivered", leader: null, text: "A flyer has more signups than flyers handed out. Check the handed-out counts." };
  const total = a.accounts + b.accounts;
  if (total === 0) return { status: "no-signups", leader: null, text: "No signups from either flyer yet." };
  const ra = a.accounts / a.delivered;
  const rb = b.accounts / b.delivered;
  const leader: FlyerCode | null = ra === rb ? null : ra > rb ? "a" : "b";
  const rates = `Flyer A ${per100(a.accounts, a.delivered)} and Flyer B ${per100(b.accounts, b.delivered)} signups per 100 flyers`;
  if (total < MIN_SIGNUPS) return { status: "too-early", leader, text: `Too early to call: ${total} signups so far, and one more family could change the order. Keep going until there are at least ${MIN_SIGNUPS}. (${rates}.)` };
  const p = fisherPValue(a.accounts, a.delivered, b.accounts, b.delivered);
  const atTarget = total >= TARGET_SIGNUPS;
  const keepGoing = atTarget ? "" : ` Keep handing out both until there are ${TARGET_SIGNUPS} signups in total (${total} so far) for a final call.`;
  if (p === null || leader === null) return { status: "even", leader: null, text: `No difference yet. ${rates}.${keepGoing}` };
  const name = FLYERS[leader].name;
  const shown = p < 0.01 ? "p < 0.01" : `p = ${p.toFixed(2)}`;
  if (atTarget && p < 0.05) return { status: "clear", leader, text: `${name} is ahead, and the gap is unlikely to be luck (${shown}). ${rates}.` };
  if (p < 0.2) return { status: "leaning", leader, text: `${name} is ahead so far, but it could still be luck (${shown}). ${rates}.${keepGoing}` };
  return { status: "even", leader: null, text: `No clear difference ${atTarget ? "between the two flyers" : "yet"} (${shown}). ${rates}.${keepGoing}` };
}
