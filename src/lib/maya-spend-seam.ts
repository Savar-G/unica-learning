export type SpendKind = "model" | "speculative";

export interface SpendHandle {
  readonly kind: SpendKind | "review";
  readonly micros: number;
}

export interface SpendSeam {
  take(kind: SpendKind): SpendHandle | null;
  settle(handle: SpendHandle, usd: number, how?: { used?: boolean }): void;
  giveBack(handle: SpendHandle): void;
}

export function memorySpendSeam(limit = Number.POSITIVE_INFINITY): SpendSeam & { taken: SpendHandle[]; settled: { handle: SpendHandle; usd: number }[]; givenBack: SpendHandle[]; usd(): number } {
  const taken: SpendHandle[] = [];
  const settled: { handle: SpendHandle; usd: number }[] = [];
  const givenBack: SpendHandle[] = [];
  return {
    taken, settled, givenBack,
    take(kind) {
      if (taken.length - givenBack.length >= limit) return null;
      const handle: SpendHandle = { kind, micros: 1 };
      taken.push(handle);
      return handle;
    },
    settle(handle, usd) { settled.push({ handle, usd }); },
    giveBack(handle) { givenBack.push(handle); },
    usd: () => settled.reduce((n, x) => n + x.usd, 0),
  };
}
