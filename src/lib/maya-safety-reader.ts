import { withTimeLimit } from "@/lib/ai-client";
import { hideName, type Session, type Severity } from "@/lib/maya";
import type { LiveReader } from "@/lib/maya-live-ai";
import { earlierLines, newlyUnsafeAcrossPauses } from "@/lib/maya-live-safety";
import { monitorProduct } from "@/lib/product-monitoring";

export const SAFETY_READ_LIMIT_MS = 4_000;
const SAFETY_READ_TRIES = 2;

export const safetyRises = (from: Severity | null | undefined, to: Severity | null | undefined): boolean => !!to && to !== from && from !== "immediate";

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
