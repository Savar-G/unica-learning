import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { DecisionError } from "@/lib/decision-client";
import { fakeDecisionClient, noul } from "@/lib/decision-client-fake";
import {
  activePageGates, calibratePageGate, checkRenderedPages, decisionPageGateChecker, evaluatePageGateFolds, pageGateChecker, pageGateKey, pageGateMark, pageGateTerms, splitPageGateCases,
  PAGE_GATE_MAX_SIDE, PAGE_GATE_THRESHOLDS, scaledPage, type PageGateChecker, type PageGateTerms, type StoredPageGate,
} from "@/lib/workbook-page-gates";

const page = async (width: number, height: number) => new Uint8Array(await sharp({ create: { width, height, channels: 3, background: "#ffffff" } }).png().toBuffer());
const on: PageGateTerms = {
  text_cut_off: { enabled: true, threshold: 0.5 },
  overlap: { enabled: true, threshold: 0.5 },
  box_too_small: { enabled: false, threshold: null, reason: "test: off" },
};
const signal = () => new AbortController().signal;

describe("the page layout gate", () => {
  it("turns on only the calibrated gates (text cut off, overlap) for Jev, and none for another model", () => {
    expect(activePageGates(pageGateTerms("typesafe/jev-1.14"))).toEqual(["text_cut_off", "overlap"]);
    expect(PAGE_GATE_THRESHOLDS["typesafe/jev-1.14"].box_too_small.enabled).toBe(false);
    expect(activePageGates(pageGateTerms("some/other-model"))).toEqual([]);
    const other = fakeDecisionClient({ model: "some/other-model", answer: () => { throw new Error("must not be asked"); } });
    expect(pageGateChecker(other)).toBeNull();
    expect(decisionPageGateChecker({ WORKBOOK_OPENROUTER_API_KEY: "synthetic" })?.model).toBe("typesafe/jev-1.14");
  });

  it("sends one scaled page image and only the gates that are on, and flags a page at or above a threshold", async () => {
    const client = fakeDecisionClient({ answer: () => ({ text_cut_off: noul(0.8), overlap: noul(0.1) }) });
    const checker = pageGateChecker(client, on)!;
    const row = await checker.check(7, await page(2550, 3300), signal());
    expect(client.requests).toHaveLength(1);
    const [request] = client.requests;
    expect(Object.keys(request.questions).sort()).toEqual(["overlap", "text_cut_off"]);
    expect(request.input).toHaveLength(1);
    const image = request.input[0];
    if (image.type !== "image") throw new Error("not an image");
    const size = await sharp(image.data).metadata();
    expect(Math.max(size.width!, size.height!)).toBe(PAGE_GATE_MAX_SIDE);
    expect(row).toMatchObject({ callKey: "page:7", questionId: "page-7", outcome: "flag", flags: ["text_cut_off"], probabilities: { text_cut_off: 0.8, overlap: 0.1 } });
    expect(pageGateMark(row)).toMatchObject({ outcome: "flag", flags: ["text_cut_off"], reason: expect.stringContaining("text may be cut off") });
  });

  it("passes a clean page, and never scales a small page up", async () => {
    const client = fakeDecisionClient({ answer: () => ({ text_cut_off: noul(0.1), overlap: noul(0.49) }) });
    const row = await pageGateChecker(client, on)!.check(2, await page(800, 1000), signal());
    expect(row.outcome).toBe("pass");
    expect(pageGateMark(row)).toBeNull();
    const image = client.requests[0].input[0];
    if (image.type !== "image") throw new Error("not an image");
    expect((await sharp(image.data).metadata()).width).toBe(800);
    expect((await sharp(await scaledPage(await page(1000, 4000))).metadata()).height).toBe(PAGE_GATE_MAX_SIDE);
  });

  it("stores an errored request as unknown, which flags the page for review", async () => {
    const client = fakeDecisionClient({ answer: () => { throw new DecisionError("unavailable", "synthetic outage"); } });
    const row = await pageGateChecker(client, on)!.check(3, await page(100, 100), signal());
    expect(row).toMatchObject({ outcome: "unknown", flags: [], callKey: "page:3" });
    expect(pageGateMark(row)?.outcome).toBe("unknown");
  });
});

describe("checking a run's rendered pages", () => {
  const fake = (outcome: (n: number) => StoredPageGate["outcome"]) => {
    const asked: number[] = [];
    const checker: PageGateChecker = {
      model: "typesafe/jev-1.14",
      check: async (n) => {
        asked.push(n);
        const o = outcome(n);
        return { callKey: pageGateKey(n), questionId: `page-${n}`, model: "typesafe/jev-1.14", thresholdVersion: 1, outcome: o, flags: o === "flag" ? ["overlap"] : [], probabilities: {}, reason: null };
      },
    };
    return { checker, asked };
  };
  const pages = (n: number) => Array.from({ length: n }, (_, i) => ({ number: i + 1, png: new Uint8Array([i]) }));

  it("asks each page once, in page order, saves each row, and does not ask a stored page again", async () => {
    const { checker, asked } = fake((n) => (n === 2 ? "flag" : "pass"));
    const saved: string[] = [];
    const stored: StoredPageGate[] = [{ callKey: "page:3", questionId: "page-3", model: "typesafe/jev-1.14", thresholdVersion: 1, outcome: "flag", flags: ["text_cut_off"], probabilities: {}, reason: null }];
    const { rows } = await checkRenderedPages(checker, stored, [...pages(4)].reverse(), async (row) => { saved.push(row.callKey); }, signal());
    expect(asked).toEqual([1, 2, 4]);
    expect(saved).toEqual(["page:1", "page:2", "page:4"]);
    expect([...rows.keys()].sort()).toEqual([1, 2, 3, 4]);
    expect(rows.get(3)?.flags).toEqual(["text_cut_off"]);
    expect(rows.get(2)?.outcome).toBe("flag");
  });

  it("stops asking after 10 requests when more than 20% errored", async () => {
    const { checker, asked } = fake((n) => (n <= 3 ? "unknown" : "pass"));
    const { rows, unavailable } = await checkRenderedPages(checker, [], pages(20), async () => {}, signal());
    expect(asked).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(rows.size).toBe(10);
    expect(unavailable).toBe(true);
  });

  const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
  const slow = (outcome: (n: number) => StoredPageGate["outcome"], ms: (n: number) => number) => {
    const { checker, asked } = fake(outcome);
    const live = { now: 0, most: 0 };
    return { asked, live, checker: { ...checker, check: async (n: number, png: Uint8Array, stop: AbortSignal) => {
      live.most = Math.max(live.most, ++live.now);
      const row = await checker.check(n, png, stop);
      await wait(ms(n));
      live.now -= 1;
      return row;
    } } };
  };
  const timed = async <T>(work: () => Promise<T>) => {
    vi.useFakeTimers();
    try {
      const result = work().then((value) => ({ value, error: undefined }), (error: Error) => ({ value: undefined, error }));
      await vi.runAllTimersAsync();
      return await result;
    } finally {
      vi.useRealTimers();
    }
  };

  it("checks four pages at once and never more", async () => {
    const { checker, asked, live } = slow(() => "pass", (n) => 100 + (n * 37) % 90);
    const { value } = await timed(() => checkRenderedPages(checker, [], pages(84), () => wait(50), signal()));
    expect(live.most).toBe(4);
    expect(asked).toEqual(pages(84).map((p) => p.number));
    expect(value!.rows.size).toBe(84);
    expect(value!.unavailable).toBe(false);
  });

  it("asks and saves the same pages, and decides the same, as one check at a time", async () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let outages = 0;
    for (let round = 0; round < 200; round++) {
      const count = 1 + Math.floor(random() * 84);
      const from = Math.floor(random() * count);
      const [before, after] = [random() * 0.3, random() < 0.3 ? 1 : random() * 0.3];
      const outcomes = pages(count).map((p) => (random() < (p.number > from ? after : before) ? "unknown" as const : "pass" as const));
      const row = (n: number): StoredPageGate => ({ callKey: pageGateKey(n), questionId: `page-${n}`, model: "typesafe/jev-1.14", thresholdVersion: 1, outcome: outcomes[n - 1], flags: [], probabilities: {}, reason: null });
      const stored = pages(count).filter(() => random() < 0.1).map((p) => row(p.number));
      const kept = new Set(stored.map((r) => r.callKey));
      const expected: number[] = [];
      let errored = stored.filter((r) => r.outcome === "unknown").length;
      const down = () => stored.length + expected.length >= 10 && errored / (stored.length + expected.length) > 0.2;
      for (const { number } of pages(count)) {
        if (kept.has(pageGateKey(number)) || down()) continue;
        expected.push(number);
        if (outcomes[number - 1] === "unknown") errored += 1;
      }
      const ms = outcomes.map(() => random() * 400);
      const { checker, asked } = slow((n) => outcomes[n - 1], (n) => ms[n - 1]);
      const saved: string[] = [];
      const { value } = await timed(() => checkRenderedPages(checker, stored, pages(count), async (r) => { await wait(random() * 200); saved.push(r.callKey); }, signal()));
      expect(asked).toEqual(expected);
      expect(saved.sort()).toEqual(expected.map(pageGateKey).sort());
      expect(value!.unavailable).toBe(down());
      expect(value!.rows.size).toBe(expected.length + stored.length);
      if (down()) outages += 1;
    }
    expect(outages).toBeGreaterThan(50);
  });

  it("asks no new page after a save fails, keeps the answers already paid for, and reports the first page's failure", async () => {
    const { checker, asked } = slow(() => "pass", (n) => (n === 2 ? 300 : 100));
    const saved: string[] = [];
    const { error } = await timed(() => checkRenderedPages(checker, [], pages(20), async (row) => {
      if (row.callKey === "page:2" || row.callKey === "page:3") throw new Error(`${row.callKey} was not saved`);
      await wait(500);
      saved.push(row.callKey);
    }, signal()));
    expect(error?.message).toBe("page:2 was not saved");
    expect(asked).toEqual([1, 2, 3, 4]);
    expect(saved).toEqual(["page:1", "page:4"]);
  });

  it("asks no new page after the run is stopped", async () => {
    const { checker, asked } = slow(() => "pass", () => 100);
    const stop = new AbortController();
    const { value } = await timed(() => {
      setTimeout(() => stop.abort(), 150);
      return checkRenderedPages(checker, [], pages(84), async () => {}, stop.signal);
    });
    expect(asked).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(value!.rows.size).toBe(8);
  });
});

describe("calibrating the page layout gate", () => {
  const sources = Array.from({ length: 8 }, (_, i) => `U16-p${i + 3}`);
  const cases = [
    ...sources.map((s) => ({ id: s, source: s, gate: null })),
    ...(["text_cut_off", "overlap"] as const).flatMap((gate, g) => [0, 2, 4, 6].map((i) => sources[i + g]).map((s) => ({ id: `${s}-${gate}`, source: s, gate }))),
  ];
  const rows = (fault: number, clean: number) => cases.map((c) => ({ id: c.id, probabilities: {
    text_cut_off: c.gate === "text_cut_off" ? fault : clean, overlap: c.gate === "overlap" ? fault : clean, box_too_small: clean } }));

  it("keeps a changed copy in its source page's half and puts each gate's copies in both halves", () => {
    const split = splitPageGateCases(cases);
    for (const c of cases) expect(split.get(c.id)).toBe(split.get(c.source));
    expect([0, 1].map((side) => sources.filter((s) => split.get(s) === side).length)).toEqual([4, 4]);
    for (const gate of ["text_cut_off", "overlap"]) {
      const copies = cases.filter((c) => c.gate === gate);
      expect([0, 1].map((side) => copies.filter((c) => split.get(c.id) === side).length)).toEqual([2, 2]);
    }
  });

  it("fits the threshold that catches the most changed pages with at most 5% false flags", () => {
    expect(calibratePageGate([0.1, 0.2, 0.1], [0.9, 0.8])).toMatchObject({ caught: 2, falseFlags: 0 });
    expect(calibratePageGate([0.1, 0.2, 0.1], [0.9, 0.8])!.threshold).toBe(0.51);
    expect(() => calibratePageGate([0.1], [2])).toThrow(/invalid/);
  });

  it("passes a gate whose model separates changed pages on both held-out halves, and fails one that does not", () => {
    const good = evaluatePageGateFolds(cases, rows(0.9, 0.05), "text_cut_off");
    expect(good.map((f) => [f.caught, f.changed, f.falseFlags, f.unchanged])).toEqual([[2, 2, 0, 4], [2, 2, 0, 4]]);
    expect(good.every((f) => f.passed)).toBe(true);
    const blind = evaluatePageGateFolds(cases, rows(0.05, 0.05), "overlap");
    expect(blind.some((f) => f.passed)).toBe(false);
    expect(evaluatePageGateFolds(cases, rows(0.9, 0.05), "box_too_small").every((f) => !f.passed)).toBe(true);
    expect(() => evaluatePageGateFolds(cases, rows(0.9, 0.05).slice(1), "overlap")).toThrow(/missing/);
  });
});
