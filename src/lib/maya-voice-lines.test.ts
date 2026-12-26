import { describe, expect, it, vi } from "vitest";
import { fitsMessage, linesSum, newLines, oneAtATime, readNewLines, withNewLines, type SpokenLine } from "@/lib/maya-voice-lines";

const line = (text: string, second = 1, speaker: SpokenLine["speaker"] = "maya"): SpokenLine => ({ speaker, text, second });

describe("the lines sent to the child's screen", () => {
  it("sends only what changed, and nothing when nothing did", () => {
    const told = [line("Hi Leah."), line("Um.", 3, "child")];
    expect(newLines(told, [...told])).toBeNull();
    expect(newLines([], [])).toBeNull();
    expect(newLines(told, [...told, line("Tell me more.", 5)])).toMatchObject({ from: 2, lines: [line("Tell me more.", 5)] });
    expect(newLines(told, [told[0], line("Um, sixteen.", 3, "child")])).toMatchObject({ from: 1, lines: [line("Um, sixteen.", 3, "child")] });
    expect(newLines(told, [told[0]])).toMatchObject({ from: 1, lines: [] });
  });

  it("gives the browser the worker's exact lines after any run of changes", () => {
    let seed = 7;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    let worker: SpokenLine[] = [], browser: SpokenLine[] = [];
    for (let i = 0; i < 500; i++) {
      const now = worker.slice(0, worker.length - next(Math.min(3, worker.length + 1)));
      for (let k = next(3); k > 0; k--) now.push(line(`words ${next(9)} é 数 😀`, next(600), next(2) ? "maya" : "child"));
      const more = newLines(worker, now);
      worker = now;
      if (!more) continue;
      const got = withNewLines(browser, readNewLines(JSON.parse(JSON.stringify(more)))!);
      expect(got).toEqual(worker);
      browser = got!;
    }
    expect(browser.length).toBeGreaterThan(20);
  });

  it("refuses a change that does not fit the lines the browser holds, so the browser reads the call instead", () => {
    const a = [line("One."), line("Two."), line("Three.")];
    const more = newLines(a.slice(0, 2), a)!;
    expect(withNewLines(a.slice(0, 2), more)).toEqual(a);
    expect(withNewLines(a.slice(0, 1), more)).toBeNull();
    expect(withNewLines([], more)).toBeNull();
    expect(withNewLines([line("Other."), line("Two.")], more)).toBeNull();
    expect(withNewLines([line("One.", 2), line("Two.")], more)).toBeNull();
  });

  it("tells two different sets of lines apart, also when words move between lines or speakers", () => {
    const sums = [[line("a b")], [line("a"), line("b")], [line("a b", 1, "child")], [line("a b", 2)], [line("b a")], []].map(linesSum);
    expect(new Set(sums).size).toBe(sums.length);
  });

  it("reads only a well-formed change, and never a note", () => {
    const good = { from: 0, lines: [line("Hi.")], sum: 5 };
    expect(readNewLines({ ...good, lines: [{ ...line("Hi."), hidden: 1 }] })).toEqual(good);
    for (const bad of [null, "x", {}, { ...good, from: -1 }, { ...good, from: 0.5 }, { ...good, sum: "5" }, { ...good, lines: {} }, { ...good, lines: [null] },
      { ...good, lines: [line("secret", 1, "note")] }, { ...good, lines: [{ speaker: "maya", text: 4, second: 1 }] }, { ...good, lines: [{ speaker: "maya", text: "x", second: null }] }]) expect(readNewLines(bad)).toBeNull();
  });

  it("knows when the words are too long for one message, counted in bytes", () => {
    expect(fitsMessage(newLines([], [line("a".repeat(11_000))])!)).toBe(true);
    expect(fitsMessage(newLines([], [line("数".repeat(5_000))])!)).toBe(false);
  });
});

describe("reading the call", () => {
  it("runs one read at a time, and shares one more read between everybody who asked meanwhile", async () => {
    const done: (() => void)[] = [];
    const read = oneAtATime(vi.fn(() => new Promise<void>((r) => done.push(r))));
    const first = read(), second = read(), third = read();
    expect(done).toHaveLength(1);
    expect(second).toBe(third);
    done[0]();
    await first;
    await vi.waitFor(() => expect(done).toHaveLength(2));
    const fourth = read();
    expect(fourth).not.toBe(third);
    done[1]();
    await third;
    await vi.waitFor(() => expect(done).toHaveLength(3));
    done[2]();
    await fourth;
    const fifth = read();
    expect(done).toHaveLength(4);
    done[3]();
    await fifth;
  });

  it("reads again after a read that failed", async () => {
    const run = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const read = oneAtATime(run);
    const first = read(), second = read();
    await expect(first).rejects.toThrow("offline");
    await second;
    await read();
    expect(run).toHaveBeenCalledTimes(3);
  });
});
