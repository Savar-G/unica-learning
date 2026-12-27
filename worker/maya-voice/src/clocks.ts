import type { Timers } from "./agent";

export class Clocks {
  private readonly held = new Map<string, unknown>();
  constructor(private readonly timers: Timers) {}

  has(name: string) { return this.held.has(name); }

  start(name: string, ms: number, run: () => void) {
    this.stop(name);
    this.held.set(name, this.timers.set(ms, () => { this.held.delete(name); run(); }));
  }

  every(name: string, ms: number, run: () => void, wanted: () => boolean) {
    this.start(name, ms, () => {
      if (!wanted()) return;
      try { run(); } finally { if (wanted()) this.every(name, ms, run, wanted); }
    });
  }

  stop(name: string) {
    const handle = this.held.get(name);
    if (handle !== undefined) this.timers.clear(handle);
    this.held.delete(name);
  }

  stopAll() { for (const name of [...this.held.keys()]) this.stop(name); }
}
