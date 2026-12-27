import { LIVE_GOALS } from "@/lib/maya-live-report";
import { type LIVE_NUMBERS, productEvent } from "@/lib/product-monitoring";

export const INCIDENT_RULE = { calls: 5, opens: 3, closes: 1 } as const;

const SIGNALS = [
  { key: "slow_answers", label: "Slow answers", number: "replyMedianMs", goal: LIVE_GOALS.replyMedianMs, unit: " ms", counted: false },
  { key: "missed_replies", label: "Missed replies", number: "unheard", goal: 0, unit: "", counted: true },
  { key: "voice_errors", label: "Voice errors and retries", number: "modelErrors", goal: 0, unit: "", counted: true },
  { key: "late_words", label: "Late words", number: "wordsP95Ms", goal: LIVE_GOALS.wordsP95Ms, unit: " ms", counted: false },
] as const satisfies readonly { number: (typeof LIVE_NUMBERS)[number]; [field: string]: unknown }[];

export type IncidentState = "not_enough" | "steady" | "sustained" | "recovered";
export interface IncidentSignal {
  key: (typeof SIGNALS)[number]["key"];
  label: string;
  goal: string;
  state: IncidentState;
  calls: number;
  over: number;
  since: string | null;
  lastOver: string | null;
  releases: Record<string, { calls: number; over: number }>;
}
export interface IncidentReport { from: string; to: string; environment: string; calls: number; skipped: number; lastCall: string | null; signals: IncidentSignal[] }

interface Reading { at: number; release: string; numbers: Record<string, string | number> }

const textOrder = (a: string, b: string) => Number(a > b) - Number(a < b);
const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString());

function reading(row: unknown, environment: string): Reading | null {
  if (typeof row !== "object" || row === null) return null;
  const r = row as Record<string, unknown>;
  if (r.product_event !== "maya.live_report" || r["sentry.environment"] !== environment || typeof r.timestamp !== "string") return null;
  const at = Date.parse(r.timestamp), release = r["sentry.release"];
  if (!Number.isFinite(at)) return null;
  const named = r.component === "maya-voice" && typeof release === "string" && /^[0-9a-f]{7,40}$/i.test(release);
  return { at, release: named ? release.toLowerCase() : "unknown", numbers: productEvent("maya.live_report", r)!.attributes };
}

function judge(signal: (typeof SIGNALS)[number], readings: readonly Reading[]): IncidentSignal {
  const measured = readings.flatMap(({ at, release, numbers }) => {
    const value = numbers[signal.number];
    if (typeof value !== "number" || (signal.counted && value === 0 && !numbers.childTurns)) return [];
    return [{ at, release, over: value > signal.goal }];
  });
  const releases = new Map<string, { calls: number; over: number }>();
  let open = false, since: number | null = null;
  measured.forEach((call, i) => {
    const seen = releases.get(call.release) ?? { calls: 0, over: 0 };
    releases.set(call.release, { calls: seen.calls + 1, over: seen.over + Number(call.over) });
    const latest = measured.slice(Math.max(0, i + 1 - INCIDENT_RULE.calls), i + 1);
    if (latest.length < INCIDENT_RULE.calls) return;
    const bad = latest.filter((x) => x.over);
    if (!open && bad.length >= INCIDENT_RULE.opens) { open = true; since = bad[0].at; }
    else if (open && bad.length <= INCIDENT_RULE.closes) open = false;
  });
  return {
    key: signal.key, label: signal.label, goal: `over ${signal.goal}${signal.unit}`,
    state: measured.length < INCIDENT_RULE.calls ? "not_enough" : open ? "sustained" : since === null ? "steady" : "recovered",
    calls: measured.length, over: measured.filter((x) => x.over).length,
    since: iso(since), lastOver: iso(measured.findLast((x) => x.over)?.at ?? null), releases: Object.fromEntries(releases),
  };
}

export function incidentRows(text: string): unknown[] | null {
  try {
    const parsed = JSON.parse(text), rows = Array.isArray(parsed) ? parsed : parsed?.data;
    return Array.isArray(rows) ? rows : null;
  } catch { return null; }
}

export function incidentReport(rows: readonly unknown[], { now, hours = 24, environment = "production" }: { now: number; hours?: number; environment?: "production" | "preview" }): IncidentReport {
  const from = now - hours * 3_600_000;
  const inTime = (a: Reading, b: Reading) => a.at - b.at || textOrder(JSON.stringify(a), JSON.stringify(b));
  const usable = rows.flatMap((row) => {
    const read = reading(row, environment);
    return read?.numbers.callId && read.at >= from && read.at <= now ? [read] : [];
  });
  const readings = [...new Map(usable.sort(inTime).map((read) => [read.numbers.callId, read])).values()].sort(inTime);
  return {
    from: iso(from)!, to: iso(now)!, environment, calls: readings.length, skipped: rows.length - readings.length,
    lastCall: iso(readings.at(-1)?.at ?? null), signals: SIGNALS.map((signal) => judge(signal, readings)),
  };
}

const STATE_TEXT: Record<IncidentState, string> = {
  not_enough: `NOT ENOUGH CALLS to tell (needs ${INCIDENT_RULE.calls})`, steady: "no sustained trouble", sustained: "SUSTAINED TROUBLE", recovered: "recovered",
};

export function incidentText(report: IncidentReport): string {
  return [
    `Maya voice, ${report.environment}, ${report.from} to ${report.to}`,
    `${report.calls} calls read, ${report.skipped} rows skipped. Last call: ${report.lastCall ?? "none"}.`,
    ...report.signals.flatMap((s) => [
      `${s.label}: ${STATE_TEXT[s.state]}. ${s.over} of ${s.calls} calls ${s.goal}.${s.since ? ` Began ${s.since}, last seen ${s.lastOver}.` : ""}`,
      ...Object.entries(s.releases).map(([release, n]) => `  release ${release}: ${n.over} of ${n.calls}`),
    ]),
    "What to do next: docs/maya-incidents.md",
  ].join("\n");
}

export function incidentExit(report: IncidentReport): 0 | 1 | 2 {
  if (report.signals.some((s) => s.state === "sustained")) return 1;
  return report.signals.some((s) => s.state === "not_enough") ? 2 : 0;
}
