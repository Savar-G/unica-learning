import type { Box, PagePrintContract, PrintedCapture } from "@/lib/workbook-print-contract";

export type TimeLogFields = readonly [PrintedCapture["fields"][number], PrintedCapture["fields"][number]];
export type TimeLogVisibility = TimeLogFields | "cut-off";
export type TimeLogAlias = { item: "c1"; region: string; kind: "time"; box: Box; reach: Box };
export type TimeLogReading = { state: "read" | "blank" | "unclear"; start: string | null; finish: string | null; minutes: number | null };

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

function timeField(output: unknown, alias: TimeLogAlias): { text: string; minutes: number; meridiem: boolean } | "blank" | null {
  if (!object(output) || !Array.isArray(output.readings) || output.readings.length > 402) return null;
  const rows = output.readings.filter((r): r is Record<string, unknown> => object(r) && r.item === alias.item && r.region === alias.region);
  if (rows.length !== 1) return null;
  const [r] = rows;
  if (r.issue !== null || r.verdict !== null || r.reason !== null) return null;
  if (r.state === "blank" && r.text === "") return "blank";
  if (r.state !== "written" || typeof r.text !== "string" || r.text.length > 20) return null;
  const text = r.text.trim();
  const match = /^([0-9]{1,2}):([0-5][0-9])(?:\s*(am|pm))?$/i.exec(text);
  if (!match) return null;
  const hours = Number(match[1]), meridiem = match[3]?.toLowerCase();
  if (meridiem ? hours < 1 || hours > 12 : hours > 23) return null;
  return { text, minutes: (meridiem ? hours % 12 + (meridiem === "pm" ? 12 : 0) : hours) * 60 + Number(match[2]), meridiem: Boolean(meridiem) };
}

/** Only two unambiguous times on the same day yield elapsed minutes. */
export function readTimeLog(output: unknown, aliases: readonly TimeLogAlias[]): TimeLogReading | undefined {
  if (aliases.length !== 2) return undefined;
  const start = timeField(output, aliases[0]), finish = timeField(output, aliases[1]);
  if (start === "blank" && finish === "blank") return { state: "blank", start: null, finish: null, minutes: null };
  const first = start === "blank" ? null : start, last = finish === "blank" ? null : finish;
  const minutes = first && last && first.meridiem === last.meridiem && last.minutes >= first.minutes ? last.minutes - first.minutes : null;
  return { state: minutes === null ? "unclear" : "read", start: first?.text ?? null, finish: last?.text ?? null, minutes };
}
