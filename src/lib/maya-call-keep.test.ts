import { describe, expect, it, vi } from "vitest";
import { KEEP_TRYING_MS, safetyWrites, withWords } from "./maya-call-keep";

function setup() {
  let now = 0;
  let due: { at: number; run: () => void }[] = [];
  const failed = vi.fn();
  const writes = safetyWrites({ clock: () => now, failed, after: (ms, run) => { const job = { at: now + ms, run }; due.push(job); return () => { due = due.filter((x) => x !== job); }; } });
  const pass = async (ms: number) => {
    for (const end = now + ms; now < end;) {
      now = Math.min(end, now + 100);
      const ready = due.filter((x) => x.at <= now);
      due = due.filter((x) => x.at > now);
      for (const { run } of ready) run();
      await new Promise<void>((r) => setImmediate(r));
    }
  };
  return { writes, failed, pass, now: () => now };
}

describe("storing what a safety check found", () => {
  it.each<[string, () => Promise<unknown>]>([["fails", async () => { throw new Error("down"); }], ["says it was not stored", async () => false], ["never answers", () => new Promise(() => {})]])("tries again when the storage %s", async (_, broken) => {
    const { writes, failed, pass, now } = setup();
    const write = vi.fn(async () => (now() < 20_000 ? broken() : undefined));
    const stored = writes.untilStored(write);
    await pass(32_000);
    await expect(stored).resolves.toBe(true);
    expect(write.mock.calls.length).toBeGreaterThan(2);
    expect(failed).not.toHaveBeenCalled();
  });

  it.each([110_000, 115_000, 118_000, 119_500, 119_900])("still stores it when the storage is back after %i ms", async (ms) => {
    for (const broken of [async () => { throw new Error("down"); }, () => new Promise(() => {})]) {
      const { writes, failed, pass, now } = setup();
      const stored = writes.untilStored(async () => (now() < ms ? broken() : undefined));
      await pass(KEEP_TRYING_MS + 15_000);
      await expect(stored).resolves.toBe(true);
      expect(failed).not.toHaveBeenCalled();
    }
  });

  it("stops after two minutes and reports it", async () => {
    const { writes, failed, pass } = setup();
    const stored = writes.untilStored(async () => { throw new Error("down"); });
    await pass(KEEP_TRYING_MS + 1000);
    await expect(stored).resolves.toBe(false);
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("adds the same words once, also when a try that timed out was stored after all", () => {
    const once = withWords(["one"], ["two", "three"], 40);
    expect(once).toEqual(["one", "two", "three"]);
    expect(withWords(once, ["two", "three"], 40)).toEqual(once);
    expect(withWords(once, ["three", "four"], 40)).toEqual(["one", "two", "three", "three", "four"]);
    expect(withWords(null, ["one", "two", "three"], 2)).toEqual(["two", "three"]);
  });

  it("is settled only when every write is, also one that began in the meantime", async () => {
    const { writes } = setup();
    let first = () => {}, second = () => {}, done = false;
    void writes.track(new Promise<void>((r) => { first = r; }));
    const all = writes.settled().then(() => { done = true; });
    void writes.track(new Promise<void>((r) => { second = r; }));
    first();
    await new Promise<void>((r) => setImmediate(r));
    expect(done).toBe(false);
    second();
    await all;
    expect(done).toBe(true);
  });
});
