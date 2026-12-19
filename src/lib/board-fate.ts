import type { BoardHistory } from "@/lib/board-history";
import type { BoardSnapshot } from "@/lib/board-protocol";

export type ScreenFate = "shown" | "skipped" | "cancelled";
export interface ScreenFateReport { batchId: string; fate: ScreenFate }

export const CHAT_FATE_LIMIT = 16;

export function chatBoardFates(history: BoardHistory, limit = CHAT_FATE_LIMIT): ScreenFateReport[] {
  const out: ScreenFateReport[] = [];
  for (const e of history.events) {
    if ((e.kind !== "maya" && e.kind !== "skipped") || out.some((f) => f.batchId === e.batchId)) continue;
    out.push({ batchId: e.batchId, fate: e.kind === "maya" ? "shown" : "skipped" });
  }
  return out.slice(-limit);
}

export function snapshotFates(snapshot: BoardSnapshot): ScreenFateReport[] {
  const out = new Map<string, ScreenFate>();
  for (const e of snapshot.events) {
    if (e.kind === "batch") out.set(e.batchId, "shown");
    if (e.kind === "cancelled") for (const id of e.batchIds) if (!out.has(id)) out.set(id, "cancelled");
  }
  return [...out].map(([batchId, fate]) => ({ batchId, fate }));
}
