// Server only: node:async_hooks cannot load in the browser, and product-monitoring.ts is bundled for the client.
import { AsyncLocalStorage } from "node:async_hooks";

const quiet = new AsyncLocalStorage<boolean>();
(globalThis as typeof globalThis & { __unicaProductQuiet?: () => boolean }).__unicaProductQuiet = () => quiet.getStore() === true;

export { productMonitoringSuppressed } from "@/lib/product-monitoring";
export function withoutProductMonitoring<T>(work: () => T): T { return quiet.run(true, work); }
