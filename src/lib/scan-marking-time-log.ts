import type { Box, PagePrintContract, PrintedCapture } from "@/lib/workbook-print-contract";

export type TimeLogFields = readonly [PrintedCapture["fields"][number], PrintedCapture["fields"][number]];
export type TimeLogVisibility = TimeLogFields | "cut-off";
export type TimeLogAlias = { item: "c1"; region: string; kind: "time"; box: Box; reach: Box };
export const TIME_LOG_MINUTES = { min: 1, max: 90 } as const;
export type TimeLogRange = { readonly min: number; readonly max: number };
export type TimeLogCapture = { start: string | null; finish: string | null };
export type TimeLogReading = {
  state: "read" | "blank" | "unclear"; start: string | null; finish: string | null;
  startMinutes: number | null; endMinutes: number | null; minutes: number | null;
};

export function timeLogFields(contract: PagePrintContract, visible: (box: Box) => boolean): TimeLogVisibility | undefined {
  const [capture] = contract.captures ?? [];
  if (contract.pageOfDay !== 1 || contract.layout?.side !== "front" || contract.captures?.length !== 1 ||
      capture.kind !== "time-log" || capture.fields.length !== 2) return undefined;
  const [start, finish] = capture.fields;
  if (start.name !== "start" || finish.name !== "finish") return undefined;
  return visible(start.box) && visible(finish.box) ? [start, finish] : "cut-off";
}

export function timeLogAliases(fields: TimeLogVisibility | undefined, limit?: (box: Box, reach: Box) => Box): TimeLogAlias[] {
  if (!fields || fields === "cut-off") return [];
  return fields.map(({ box, reach }, i) => ({ item: "c1", region: `c1-${i + 1}`, kind: "time", box, reach: limit?.(box, reach) ?? reach }));
}

const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const DAY = 24 * 60;

export function normalizeClockText(text: string): string {
  const trimmed = text.trim();
  const match = /^:?(\d{1,2})[:.]?([0-5])\.?(\d)\.*(\s*[ap]\.?\s*m\.?)?$/i.exec(trimmed);
  if (!match) return trimmed;
  const [, hours, tens, ones, period = ""] = match;
  return `${hours}:${tens}${ones}${period}`;
}

function clockTimes(text: string): number[] | null {
  const match = /^([0-9]{1,2}):([0-5][0-9])(?:\s*([ap])\.?\s*m\.?)?$/i.exec(normalizeClockText(text));
  if (!match) return null;
  const hours = Number(match[1]), minutes = Number(match[2]), meridiem = match[3]?.toLowerCase();
  if (meridiem) return hours < 1 || hours > 12 ? null : [((hours % 12) + (meridiem === "p" ? 12 : 0)) * 60 + minutes];
  if (hours > 23) return null;
  if (hours === 0 || hours > 12) return [hours * 60 + minutes];
  const day = hours < 7 ? hours + 12 : hours;
  return [day * 60 + minutes, ((day + 12) % 24) * 60 + minutes];
}

export function readTimeLogCapture(capture: TimeLogCapture, range: TimeLogRange = TIME_LOG_MINUTES): TimeLogReading {
  if (capture.start === "" && capture.finish === "") return { state: "blank", start: null, finish: null, startMinutes: null, endMinutes: null, minutes: null };
  const start = transcription(capture.start), finish = transcription(capture.finish);
  const first = start ? clockTimes(start) : null, last = finish ? clockTimes(finish) : null;
  let best: { startMinutes: number; endMinutes: number; minutes: number } | null = null;
  for (const s of first ?? []) for (const e of last ?? []) {
    const minutes = (((e - s) % DAY) + DAY) % DAY;
    if (minutes > 0 && (!best || minutes < best.minutes)) best = { startMinutes: s, endMinutes: e, minutes };
  }
  const text = { start, finish };
  if (!best || best.minutes < range.min || best.minutes > range.max) return { state: "unclear", ...text, startMinutes: null, endMinutes: null, minutes: null };
  return { state: "read", ...text, ...best };
}

// External (PostgreSQL): jsonb/text rejects NUL (\u0000) and unpaired UTF-16 surrogates, and normalizes -0.
function transcription(text: string | null): string | null {
  return text && text.length <= 20 && text.trim() && !text.includes("\0") && text.isWellFormed() ? text : null;
}

function timeField(output: unknown, alias: TimeLogAlias): string | null {
  if (!object(output) || !Array.isArray(output.readings) || output.readings.length > 402) return null;
  const rows = output.readings.filter((r): r is Record<string, unknown> => object(r) && r.item === alias.item && r.region === alias.region);
  if (rows.length !== 1) return null;
  const [r] = rows;
  if (r.issue !== null || r.verdict !== null || r.reason !== null) return null;
  if (r.state === "blank" && (r.text === "" || r.text === null)) return "";
  return r.state === "written" && typeof r.text === "string" && r.text !== "" ? r.text : null;
}

export function readTimeLog(output: unknown, aliases: readonly TimeLogAlias[]): TimeLogReading | undefined {
  if (aliases.length !== 2) return undefined;
  return readTimeLogCapture({ start: timeField(output, aliases[0]), finish: timeField(output, aliases[1]) });
}
