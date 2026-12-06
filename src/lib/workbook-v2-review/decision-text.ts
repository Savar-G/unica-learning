// The words of each review decision on the sheet review page (UNI-268), on its buttons and in its history, and the
// request key of a decision. No imports but a type, so the page's client controls can read it.
import type { ReviewDecision } from "@/lib/workbook-v2-bank/types";

export const DECISION_TEXT: Record<ReviewDecision, { button: string; done: string }> = {
  approved: { button: "Approve", done: "Approved" },
  changes_requested: { button: "Ask for changes", done: "Changes asked" },
  rejected: { button: "Reject", done: "Rejected" },
};

/** A decision as the page sends it, without its request key. */
export interface DecisionAsk { revision: number; inputs: string; engine: string; decision: ReviewDecision; note: string | null }
/** The part of sessionStorage that the page uses. */
export type KeyStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const requestKeyName = (sheetId: string): string => `sheet-review-request:${sheetId}`;

/** A key store in memory, for a browser that blocks sessionStorage and for tests. `from` copies another store's key. */
export function memoryKeyStore(from?: KeyStore): KeyStore & { items: Map<string, string> } {
  const items = new Map<string, string>(from && "items" in from ? (from.items as Map<string, string>) : []);
  return { items, getItem: (k) => items.get(k) ?? null, setItem: (k, v) => { items.set(k, v); }, removeItem: (k) => { items.delete(k); } };
}

/**
 * The request key of a decision. The same decision (revision, pages, engine, decision and note) sent again before it is saved
 * gets the key of the first send, also after a reload of the page, so a retry after a lost answer stores one decision.
 * Another decision gets a new key. A store that throws gives a new key and keeps nothing.
 */
export function requestKeyFor(store: KeyStore, sheetId: string, ask: DecisionAsk, newKey: () => string): string {
  // The engine is part of it: after an engine update the same decision is a new decision on new pages, never a retry.
  const same = JSON.stringify([ask.revision, ask.inputs, ask.engine, ask.decision, ask.note]);
  try {
    const pending: unknown = JSON.parse(store.getItem(requestKeyName(sheetId)) ?? "null");
    if (Array.isArray(pending) && pending[0] === same && typeof pending[1] === "string") return pending[1];
  } catch { /* no key kept: make a new one */ }
  const request = newKey();
  try { store.setItem(requestKeyName(sheetId), JSON.stringify([same, request])); } catch { /* the key lives for this send only */ }
  return request;
}
