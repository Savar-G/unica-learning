import type { OpenRouterUsage } from "@/lib/ai-openrouter";

export interface AiCall { model: string; feature: string; provider: string }
export type AiObserver = <T>(call: AiCall, run: (onUsage: (u: OpenRouterUsage) => void) => Promise<T>) => Promise<T>;

const passThrough: AiObserver = (_call, run) => run(() => {});
// External (Next.js / bundlers): store singleton on globalThis because instrumentation and route chunks can load duplicate module copies.
const holder = globalThis as typeof globalThis & { __unicaAiObserver?: AiObserver };

export function setAiObserver(next: AiObserver | null): void {
  holder.__unicaAiObserver = next ?? undefined;
}

export function composeAiObservers(...observers: readonly AiObserver[]): AiObserver {
  if (observers.length === 0) return passThrough;
  if (observers.length === 1) return observers[0];
  return (call, run) => {
    const nest = (i: number, hooks: ((u: OpenRouterUsage) => void)[]): ReturnType<typeof run> =>
      i === observers.length ? run((u) => { for (const hook of hooks) hook(u); }) : observers[i](call, (onUsage) => nest(i + 1, [...hooks, onUsage]));
    return nest(0, []);
  };
}

export function observeAiCall<T>(call: AiCall, run: (onUsage: (u: OpenRouterUsage) => void) => Promise<T>): Promise<T> {
  return (holder.__unicaAiObserver ?? passThrough)(call, run);
}
