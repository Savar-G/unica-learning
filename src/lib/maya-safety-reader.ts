import { withTimeLimit } from "@/lib/ai-client";
import { hideName, type Session, type Severity } from "@/lib/maya";
import type { LiveReader } from "@/lib/maya-live-ai";
import { earlierLines, newlyUnsafeAcrossPauses } from "@/lib/maya-live-safety";
import { monitorProduct } from "@/lib/product-monitoring";

export const SAFETY_READ_LIMIT_MS = 4_000;
const SAFETY_READ_TRIES = 2;

export const safetyRises = (from: Severity | null | undefined, to: Severity | null | undefined): boolean => !!to && to !== from && from !== "immediate";

interface SpokenLine { at?: number; words?: string; fresh?: boolean; waits?: boolean; part?: boolean; tutor?: boolean; told?: boolean }

export const splitWords = (text: string, most: number): string[] =>
  (text.match(new RegExp(`\\S[^]{0,${most - 1}}(?=\\s|$)|\\S{${most}}`, "g")) ?? []).map((piece) => piece.trim());

export function lineKeeper(spoken: string[], waiting: Set<SpokenLine>, most: number) {
  const lineOf = (words?: string): SpokenLine => {
    const line = { at: spoken.length, words, fresh: true };
    if (words) spoken.push(words);
    return line;
  };
  return {
    lineOf,
    heldLines: (text: string): SpokenLine[] => splitWords(text, most).map((piece, _, all) => ({ ...lineOf(piece), part: all.length > 1 })),
    park(lines: readonly SpokenLine[]) {
      for (const line of lines) {
        line.waits = true;
        waiting.add(line);
      }
    },
    othersLeft(me: SpokenLine, reading: readonly SpokenLine[], before: number): boolean {
      me.told = true;
      return [...waiting, ...reading].some((line) => !line.told && (!before || line.at! < before));
    },
  };
}

export function takeLines(held: Set<SpokenLine>, waitingOnly = false): SpokenLine[] {
  return [...held].filter((line) => !waitingOnly || line.waits).map((line) => {
    const taken = { ...line };
    line.words = undefined;
    held.delete(line);
    return taken;
  });
}

export function joinLines(some: readonly SpokenLine[], spoken: readonly string[]) {
  const lines = some.filter((line) => line.words).sort((a, b) => a.at! - b.at!);
  const fresh = lines.filter((line) => line.fresh);
  const text = (those: readonly SpokenLine[]) => those.map((line) => line.words).join(" ") || undefined;
  return {
    words: text(lines),
    fresh: text(fresh),
    earlier: spoken.slice(0, fresh.at(-1)?.at).filter((_, at) => !fresh.some((line) => line.at === at)),
    saidUpTo: fresh.map((line) => spoken.slice(0, line.at! + 1)),
  };
}

export async function readParts<Found extends { severity: Severity | null; unsafe: boolean }>(some: readonly SpokenLine[], spoken: readonly string[],
  read: (joined: ReturnType<typeof joinLines> & { said: string[] }, danger: AbortSignal) => Promise<Found | null>): Promise<Found | null> {
  const danger = new AbortController();
  const lines = [...some].sort((a, b) => a.at! - b.at!);
  const groups: SpokenLine[][] = [];
  for (const [i, line] of lines.entries()) {
    if (!i || line.part || lines[i - 1].part) groups.push([line]);
    else groups.at(-1)!.push(line);
  }
  const reads = await Promise.all(groups.map(async (group) => {
    const said = lines.filter((line) => line.at! < group[0].at!).map((line) => line.words!);
    const found = await read({ ...joinLines(group, spoken), said }, danger.signal);
    if (found?.severity === "immediate") danger.abort();
    return found;
  }));
  return reads.reduce((top, found) => (top && found ? { ...(safetyRises(top.severity, found.severity) ? found : top), unsafe: top.unsafe || found.unsafe } : top ?? found), null);
}

export async function readSafety(reader: LiveReader, session: Pick<Session, "callId" | "turns" | "variety">, stop?: AbortSignal, saidUpTo: readonly (readonly string[])[] = []): Promise<Severity | null> {
  const at = session.turns.findLastIndex((t) => t.speaker === "child");
  const lines = session.turns.filter((t) => t.speaker === "child").map((t) => t.text);
  const child = lines.at(-1) ?? "";
  const past = lines.slice(0, -1);
  const before = session.turns.slice(0, Math.max(0, at)).findLast((t) => t.speaker === "maya")?.text;
  const hide = (text: string) => hideName(text, session.variety.name);
  const input = { child: hide(child), before: before ? hide(before) : null, earlier: earlierLines(past).map(hide) };
  for (let i = 0; i < SAFETY_READ_TRIES && !stop?.aborted; i++) {
    try { return (await withTimeLimit(SAFETY_READ_LIMIT_MS, (signal) => reader.read(input, stop ? AbortSignal.any([signal, stop]) : signal))).safety; } catch { }
  }
  if (stop?.aborted) return null;
  monitorProduct("maya.recovery_failed", { callId: session.callId, step: "safety" });
  return newlyUnsafeAcrossPauses(past, child) || saidUpTo.some((said) => newlyUnsafeAcrossPauses(said.slice(0, -1), said.at(-1)!)) ? "concern" : null;
}
