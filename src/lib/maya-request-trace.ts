import { AsyncLocalStorage } from "node:async_hooks";

export type RequestSource = "model" | "prepared_interim" | "prepared_expected" | "review" | "repair";

export interface RequestContext {
  source?: RequestSource;
  turnId?: string | null;
  prepareId?: string | null;
  diagnosticHandleId?: string | null;
}

const store = new AsyncLocalStorage<RequestContext>();

export function withRequestContext<T>(patch: RequestContext, fn: () => T): T {
  return store.run({ ...store.getStore(), ...patch }, fn);
}

export function requestContext(): RequestContext {
  return store.getStore() ?? {};
}
