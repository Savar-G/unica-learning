import type { OpenRouterUsage } from "@/lib/ai-openrouter";

export interface AiCall { model: string; feature: string; provider: string }
export type AiObserver = <T>(call: AiCall, run: (onUsage: (u: OpenRouterUsage) => void) => Promise<T>) => Promise<T>;

const passThrough: AiObserver = (_call, run) => run(() => {});
// External (Next.js / bundlers): store singleton on globalThis because instrumentation and route chunks can load duplicate module copies.
const holder = globalThis as typeof globalThis & { __unicaAiObserver?: AiObserver };

export function setAiObserver(next: AiObserver | null): void {
  holder.__unicaAiObserver = next ?? undefined;
}

export function observeAiCall<T>(call: AiCall, run: (onUsage: (u: OpenRouterUsage) => void) => Promise<T>): Promise<T> {
  return (holder.__unicaAiObserver ?? passThrough)(call, run);
}
