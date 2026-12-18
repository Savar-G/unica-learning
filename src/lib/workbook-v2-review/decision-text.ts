import type { ReviewDecision } from "@/lib/workbook-v2-bank/types";

export const DECISION_TEXT: Record<ReviewDecision, { button: string; done: string }> = {
  approved: { button: "Approve", done: "Approved" },
  changes_requested: { button: "Ask for changes", done: "Changes asked" },
  rejected: { button: "Reject", done: "Rejected" },
};

export interface DecisionAsk { revision: number; inputs: string; engine: string; decision: ReviewDecision; note: string | null }
export type KeyStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const requestKeyName = (sheetId: string): string => `sheet-review-request:${sheetId}`;

export function memoryKeyStore(from?: KeyStore): KeyStore & { items: Map<string, string> } {
  const items = new Map<string, string>(from && "items" in from ? (from.items as Map<string, string>) : []);
  return { items, getItem: (k) => items.get(k) ?? null, setItem: (k, v) => { items.set(k, v); }, removeItem: (k) => { items.delete(k); } };
}

export function requestKeyFor(store: KeyStore, sheetId: string, ask: DecisionAsk, newKey: () => string): string {
  const same = JSON.stringify([ask.revision, ask.inputs, ask.engine, ask.decision, ask.note]);
  try {
    const pending: unknown = JSON.parse(store.getItem(requestKeyName(sheetId)) ?? "null");
    if (Array.isArray(pending) && pending[0] === same && typeof pending[1] === "string") return pending[1];
  } catch { }
  const request = newKey();
  try { store.setItem(requestKeyName(sheetId), JSON.stringify([same, request])); } catch { }
  return request;
}
