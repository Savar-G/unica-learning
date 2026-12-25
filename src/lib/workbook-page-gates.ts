import sharp from "sharp";
import { decisionClient, type DecisionClient, type DecisionQuestion } from "@/lib/decision-client";
import type { AiUsageTag } from "@/lib/ai-usage";

export const PAGE_GATES = ["text_cut_off", "overlap", "box_too_small"] as const;
export type PageGate = (typeof PAGE_GATES)[number];

export const PAGE_GATE_THRESHOLD_VERSION = 2;
type Terms = { enabled: true; threshold: number } | { enabled: false; threshold: null; reason: string };
export type PageGateTerms = Readonly<Record<PageGate, Terms>>;
export const PAGE_GATE_THRESHOLDS: Readonly<Record<string, PageGateTerms>> = {
  "typesafe/jev-1.14": {
    text_cut_off: { enabled: true, threshold: 0.48 },
    overlap: { enabled: true, threshold: 0.74 },
    box_too_small: { enabled: false, threshold: null, reason: "changed and unchanged pages overlap (0.13-0.56 against up to 0.43)" },
  },
};

export const PAGE_GATE_MAX_SIDE = 1568;

const QUESTIONS: Record<PageGate, DecisionQuestion> = {
  text_cut_off: { type: "noul", instructions: "Is any printed text on this workbook page cut off: clipped at an edge of the page, of a box or of a card, or hidden under something else?" },
  overlap: { type: "noul", instructions: "Do any two things on this workbook page overlap: text over text, text over a box or a picture, or one box over another?" },
  box_too_small: { type: "noul", instructions: "Is any answer box or work space on this workbook page too small for a child to write the answer by hand?" },
};

const FLAG_REASON: Record<PageGate, string> = {
  text_cut_off: "text may be cut off",
  overlap: "parts of the page may overlap",
  box_too_small: "an answer box may be too small to write in",
};

export const pageGateTerms = (model: string): PageGateTerms | undefined => Object.hasOwn(PAGE_GATE_THRESHOLDS, model) ? PAGE_GATE_THRESHOLDS[model] : undefined;

export function activePageGates(terms: PageGateTerms | undefined): PageGate[] {
  return terms ? PAGE_GATES.filter((gate) => terms[gate].enabled) : [];
}

export async function scaledPage(png: Uint8Array): Promise<Uint8Array> {
  const out = await sharp(png).resize({ width: PAGE_GATE_MAX_SIDE, height: PAGE_GATE_MAX_SIDE, fit: "inside", withoutEnlargement: true }).png().toBuffer();
  return new Uint8Array(out);
}

export async function pageGateProbabilities(client: DecisionClient, png: Uint8Array, signal: AbortSignal, only: readonly PageGate[] = PAGE_GATES) {
  if (!only.length) throw new Error("no page gates apply");
  const questions = Object.fromEntries(only.map((gate) => [gate, QUESTIONS[gate]]));
  const result = await client.decide({ input: [{ type: "image", mediaType: "image/png", data: await scaledPage(png) }], questions, signal });
  const probabilities: Partial<Record<PageGate, number>> = {};
  for (const gate of only) {
    const answer = result.answers[gate];
    if (!answer || answer.type !== "noul") throw new Error(`invalid ${gate} answer`);
    probabilities[gate] = answer.yes;
  }
  return { probabilities, result };
}

export function pageGateFlags(terms: PageGateTerms | undefined, probabilities: Partial<Record<PageGate, number>>): PageGate[] {
  return activePageGates(terms).filter((gate) => {
    const p = probabilities[gate];
    if (p === undefined) throw new Error(`missing ${gate} probability`);
    const t = terms![gate];
    return t.enabled && p >= t.threshold;
  });
}

export function pageGateReason(flags: readonly PageGate[]): string {
  return `The page layout gate flagged this page: ${flags.map((f) => FLAG_REASON[f]).join("; ")}. Look at the page before you approve.`;
}

export const pageGateKey = (page: number) => `page:${page}`;

export interface StoredPageGate {
  callKey: string;
  questionId: string;
  model: string;
  thresholdVersion: number;
  outcome: "pass" | "flag" | "unknown";
  flags: PageGate[];
  probabilities: Partial<Record<PageGate, number>>;
  reason: string | null;
}

export interface PageGateMark { outcome: "flag" | "unknown"; flags: PageGate[]; reason: string }

export function pageGateMark(row: StoredPageGate): PageGateMark | null {
  if (row.outcome === "pass") return null;
  return { outcome: row.outcome, flags: row.flags, reason: row.reason ?? (row.outcome === "unknown" ? "The page layout gate did not answer, so this page is flagged for review." : pageGateReason(row.flags)) };
}

export interface PageGateChecker {
  readonly model: string;
  check(page: number, png: Uint8Array, signal: AbortSignal): Promise<StoredPageGate>;
}

export function pageGateChecker(client: DecisionClient, terms: PageGateTerms | undefined = pageGateTerms(client.model)): PageGateChecker | null {
  const only = activePageGates(terms);
  if (!only.length) return null;
  const base = (page: number) => ({ callKey: pageGateKey(page), questionId: `page-${page}`, model: client.model, thresholdVersion: PAGE_GATE_THRESHOLD_VERSION });
  return {
    model: client.model,
    async check(page, png, signal) {
      try {
        const { probabilities } = await pageGateProbabilities(client, png, signal, only);
        const flags = pageGateFlags(terms, probabilities);
        return { ...base(page), outcome: flags.length ? "flag" : "pass", flags, probabilities, reason: flags.length ? pageGateReason(flags) : null };
      } catch (e) {
        return { ...base(page), outcome: "unknown", flags: [], probabilities: {}, reason: e instanceof Error ? e.message.slice(0, 200) : "the page layout gate failed" };
      }
    },
  };
}

export function decisionPageGateChecker(env: Record<string, string | undefined>, usage?: AiUsageTag): PageGateChecker | null {
  if (usage && usage.feature !== "workbook_gate") return null;
  const client = decisionClient(env, undefined, { usage: { ...usage, feature: "workbook_gate" } });
  return client ? pageGateChecker(client) : null;
}

const OUTAGE_MIN = 10;
const OUTAGE_RATE = 0.2;
const PAGES_AT_ONCE = 4;

export async function checkRenderedPages(
  checker: PageGateChecker,
  stored: readonly StoredPageGate[],
  pages: readonly { number: number; png: Uint8Array }[],
  save: (row: StoredPageGate) => Promise<void>,
  signal: AbortSignal,
): Promise<{ rows: Map<number, StoredPageGate>; unavailable: boolean }> {
  const byKey = new Map(stored.map((r) => [r.callKey, r]));
  const rows = new Map<number, StoredPageGate>();
  let asked = stored.length;
  // Count every pending check as unknown until it answers. Start the next page
  // only when no order of replies could make the serial loop stop before it.
  let erroredAtWorst = stored.filter((r) => r.outcome === "unknown").length;
  const down = () => asked >= OUTAGE_MIN && erroredAtWorst / asked > OUTAGE_RATE;
  const failures: { page: number; error: unknown }[] = [];
  const check = async (page: (typeof pages)[number]) => {
    asked += 1;
    erroredAtWorst += 1;
    try {
      const row = await checker.check(page.number, page.png, signal);
      if (row.outcome !== "unknown") erroredAtWorst -= 1;
      await save(row);
      rows.set(page.number, row);
    } catch (error) {
      failures.push({ page: page.number, error });
    }
  };
  const running = new Set<Promise<void>>();
  for (const page of [...pages].sort((a, b) => a.number - b.number)) {
    const kept = byKey.get(pageGateKey(page.number));
    if (kept) { rows.set(page.number, kept); continue; }
    while (running.size && (running.size >= PAGES_AT_ONCE || down())) await Promise.race(running);
    if (down() || signal.aborted || failures.length) continue;
    const one = check(page).finally(() => running.delete(one));
    running.add(one);
  }
  // Finish saving any checks already paid for before the job can retry.
  await Promise.all(running);
  if (failures.length) throw failures.sort((a, b) => a.page - b.page)[0].error;
  return { rows, unavailable: down() };
}

export interface PageGateCase { id: string; source: string; gate: PageGate | null }
export interface PageGateCaseRow { id: string; probabilities: Record<PageGate, number> }

export function splitPageGateCases(cases: readonly PageGateCase[]): Map<string, 0 | 1> {
  const side = new Map<string, 0 | 1>();
  const count = [0, 0];
  const n = new Map<PageGate, number>();
  for (const c of cases) {
    if (c.gate === null || side.has(c.source)) continue;
    const k = n.get(c.gate) ?? 0;
    n.set(c.gate, k + 1);
    side.set(c.source, (k % 2) as 0 | 1);
    count[k % 2] += 1;
  }
  for (const source of new Set(cases.map((c) => c.source))) {
    if (side.has(source)) continue;
    const s = (count[0] <= count[1] ? 0 : 1) as 0 | 1;
    side.set(source, s);
    count[s] += 1;
  }
  return new Map(cases.map((c) => [c.id, side.get(c.source)!]));
}

export function calibratePageGate(unchanged: readonly number[], changed: readonly number[]): { threshold: number; caught: number; falseFlags: number } | null {
  if (!unchanged.length || !changed.length || [...unchanged, ...changed].some((p) => !Number.isFinite(p) || p < 0 || p > 1)) throw new Error("invalid page gate probabilities");
  const choices = Array.from({ length: 101 }, (_, n) => n / 100).map((t) => ({ threshold: t, caught: changed.filter((p) => p >= t).length, falseFlags: unchanged.filter((p) => p >= t).length }))
    .filter((x) => x.falseFlags / unchanged.length <= 0.05);
  if (!choices.length) return null;
  const best = choices.reduce((a, b) => (b.caught > a.caught || (b.caught === a.caught && b.falseFlags < a.falseFlags) ? b : a));
  const tied = choices.filter((x) => x.caught === best.caught && x.falseFlags === best.falseFlags).map((x) => x.threshold);
  const threshold = Math.round(((Math.min(...tied) + Math.max(...tied)) / 2) * 100) / 100;
  return { threshold, caught: best.caught, falseFlags: best.falseFlags };
}

export function evaluatePageGateFolds(cases: readonly PageGateCase[], rows: readonly PageGateCaseRow[], gate: PageGate) {
  const split = splitPageGateCases(cases);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const data = [{ unchanged: [] as number[], changed: [] as number[] }, { unchanged: [] as number[], changed: [] as number[] }];
  for (const c of cases) {
    if (c.gate !== null && c.gate !== gate) continue;
    const row = byId.get(c.id);
    if (!row) throw new Error(`missing page gate result for ${c.id}`);
    data[split.get(c.id)!][c.gate ? "changed" : "unchanged"].push(row.probabilities[gate]);
  }
  return ([0, 1] as const).map((testSide) => {
    const train = data[1 - testSide];
    const fit = train.changed.length && train.unchanged.length ? calibratePageGate(train.unchanged, train.changed) : null;
    const test = data[testSide];
    if (!fit) return { testSide, threshold: null, caught: 0, changed: test.changed.length, falseFlags: 0, unchanged: test.unchanged.length, passed: false };
    const caught = test.changed.filter((p) => p >= fit.threshold).length;
    const falseFlags = test.unchanged.filter((p) => p >= fit.threshold).length;
    return { testSide, threshold: fit.threshold, caught, changed: test.changed.length, falseFlags, unchanged: test.unchanged.length,
      passed: test.changed.length > 0 && caught / test.changed.length >= 0.9 && falseFlags / test.unchanged.length <= 0.05 };
  });
}
