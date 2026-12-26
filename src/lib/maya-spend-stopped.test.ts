import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openRouterClient } from "@/lib/ai-openrouter";
import type { MayaModel, TurnBrief } from "@/lib/maya-model";
import { preparedReplies, PREPARE_LIMIT_MS, PREPARE_STOP_GRACE_MS } from "@/lib/maya-prepared";
import { preparedAi } from "@/lib/maya-prepared-ai";
import { callSpend, createSpendLedger, spendConfig, usdToMicros, RESERVE_USD, WEEK_MICROS, type Charge, type SpendCall } from "@/lib/maya-spend";
import { meteredAi, SpendRefused, STOPPED_BILL_MS } from "@/lib/maya-spend-ai";
import { BLOCK_ATTEMPTS, BLOCK_DRAIN_MS } from "@/lib/maya-spend-block";
import { memorySpendStore } from "@/lib/maya-spend-memory";
import { stoppedCostUsd } from "@/lib/maya-stopped-cost";

const P = "11111111-1111-4111-8111-111111111111";
const C = "22222222-2222-4222-8222-222222222222";
const voice: SpendCall = { id: "55555555-5555-4555-8555-555555555555", kind: "family", parentId: P, childId: C, budgetKey: "77777777-7777-4777-8777-777777777777" };
const child: Charge = { kind: "child", parentId: P, childId: C };
const SONNET = "anthropic/claude-sonnet-5.5";
const REAL = 0.0051;
const HELD = 210_000;
const request = { name: "t", system: "s", content: [{ type: "text" as const, text: "x" }], schema: {}, maxTokens: 700 };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

type Reply = { afterMs: number | null; cost: number | null; words?: string[]; streamed?: boolean };

function network(replies: Reply[]) {
  const bodies: string[] = [];
  const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const { afterMs, cost, words = [], streamed = false } = replies[Math.min(bodies.length, replies.length - 1)];
    bodies.push(String(init?.body));
    const lost = (fail: (e: Error) => void) => init?.signal?.addEventListener("abort", () => fail(new DOMException("aborted", "AbortError")), { once: true });
    const usage = cost === null ? {} : { usage: { cost } };
    const content = JSON.stringify({ ok: true });
    if (!streamed) {
      await new Promise<void>((done, fail) => { lost(fail); if (afterMs !== null) setTimeout(done, afterMs); });
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }], ...usage }), { status: 200 });
    }
    return new Response(new ReadableStream({
      start(c) {
        const send = (event: unknown) => c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
        lost((e) => c.error(e));
        words.forEach((word, i) => setTimeout(() => { try { send({ choices: [{ delta: { content: word } }] }); } catch { } }, 100 * (i + 1)));
        if (afterMs !== null) setTimeout(() => { send({ choices: [{ delta: {}, finish_reason: "stop" }], ...usage }); c.close(); }, afterMs);
      },
    }), { status: 200, headers: { "content-type": "text/event-stream" } });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, sent: fetch, bodies };
}

async function call(replies: Reply[], options: { left?: number; model?: string } = {}) {
  let n = 0;
  const store = memorySpendStore({ clock: () => Date.now() });
  const config = spendConfig({});
  const ledger = createSpendLedger({ store, clock: () => Date.now(), config, zone: async () => "America/Vancouver", alert: vi.fn(async () => {}) });
  const newId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const week = async () => (await ledger.week({ parentId: P, childId: C })).usedMicros;
  if (options.left !== undefined) await ledger.reserve({ id: newId(), charge: child, what: "model", micros: WEEK_MICROS - options.left }).then(() => ledger.settle(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, WEEK_MICROS - options.left!));
  const budget = callSpend(ledger, { clock: () => Date.now(), newId }).budget(voice);
  await budget.open();
  const net = network(replies);
  const make = (over: { budgetKey?: string; safetyRead?: boolean; callId?: string | null } = {}) => meteredAi((hooks) => openRouterClient({ apiKey: "k", model: options.model ?? SONNET, maxRetries: 1, ...hooks }), { ledger, charge: child, callId: voice.id, budgetKey: voice.budgetKey, newId, ...over }, "model", net.fetch);
  const counted = async () => { await budget.drained(); return week(); };
  return { store, config, ledger, budget, net, make, week, counted };
}

const stopAfter = async (ai: ReturnType<typeof meteredAi>, ms: number, over: Partial<Parameters<typeof ai.json>[0]> = {}) => {
  const stop = new AbortController();
  const result = ai.json({ ...request, ...over }, stop.signal).then(() => "answered", (e: Error) => e.message);
  await vi.advanceTimersByTimeAsync(ms);
  stop.abort();
  return result;
};

describe("a voice request stopped when the child talks", () => {
  it("stops the answer at once, and counts the real cost that comes later", async () => {
    const t = await call([{ streamed: true, words: ["{\"ok\":", "tr", "ue}"], afterMs: 2_000, cost: REAL }]);
    const seen: string[] = [];
    expect(await stopAfter(t.make(), 150, { onText: (x) => seen.push(x) })).toBe("time is up");
    expect(t.budget.totals().model).toBe(0);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(seen).toEqual(["{\"ok\":"]);
    expect(t.budget.totals().model).toBe(usdToMicros(REAL, t.config));
    expect(await t.counted()).toBe(7_140);
  });

  it("does the same for a safety check that is not streamed", async () => {
    const t = await call([{ afterMs: 1_500, cost: 0.0004 }]);
    await stopAfter(t.make(), 100);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(await t.counted()).toBe(usdToMicros(0.0004, t.config));
  });

  it("counts the estimate, not CAD 0.21, when the answer ends with no cost", async () => {
    const t = await call([{ afterMs: 1_500, cost: null }]);
    await stopAfter(t.make(), 100);
    await vi.advanceTimersByTimeAsync(1_500);
    const estimate = stoppedCostUsd(t.net.bodies[0])!;
    expect(await t.counted()).toBe(usdToMicros(estimate, t.config));
    expect(usdToMicros(estimate, t.config)).toBeLessThan(HELD);
    expect(estimate).toBeGreaterThan(700 * 10 / 1_000_000);
  });

  it.each([true, false])("gives up on a cost that never comes, before the call's own wait ends (streamed: %s)", async (streamed) => {
    const t = await call([{ streamed, afterMs: null, cost: null }]);
    await stopAfter(t.make(), 100, streamed ? { onText: () => {} } : {});
    let ended = false;
    const drained = t.budget.drained().then(() => { ended = true; });
    await vi.advanceTimersByTimeAsync(STOPPED_BILL_MS - 1);
    expect(ended).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await drained;
    expect(await t.week()).toBe(usdToMicros(stoppedCostUsd(t.net.bodies[0])!, t.config));
    expect(STOPPED_BILL_MS).toBeLessThan(BLOCK_DRAIN_MS);
  });

  it("keeps the whole CAD 0.21 for a model whose price it does not know", async () => {
    const t = await call([{ afterMs: 500, cost: null }], { model: "someone/new-model" });
    await stopAfter(t.make(), 100);
    await vi.advanceTimersByTimeAsync(500);
    expect(await t.counted()).toBe(HELD);
  });

  it("sends nothing when it was stopped before it began", async () => {
    const t = await call([{ afterMs: 10, cost: REAL }]);
    await expect(t.make().json(request, AbortSignal.abort())).rejects.toThrow("time is up");
    await vi.advanceTimersByTimeAsync(STOPPED_BILL_MS);
    expect(t.net.sent).not.toHaveBeenCalled();
    expect(await t.counted()).toBe(0);
  });

  it("does not try again after the stop", async () => {
    const t = await call([{ afterMs: 1_000, cost: REAL }]);
    t.net.sent.mockImplementationOnce(async (_url: unknown, init?: RequestInit) => {
      t.net.bodies.push(String(init?.body));
      await new Promise((done) => setTimeout(done, 1_000));
      throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    });
    await stopAfter(t.make(), 100);
    await vi.advanceTimersByTimeAsync(STOPPED_BILL_MS);
    expect(t.net.sent).toHaveBeenCalledTimes(1);
  });
});

describe("the limits while costs are on their way", () => {
  it("holds CAD 0.21 for each stopped request until its cost is known", async () => {
    const t = await call([{ afterMs: 3_000, cost: REAL }], { left: BLOCK_ATTEMPTS * HELD });
    for (let i = 0; i < BLOCK_ATTEMPTS; i++) await stopAfter(t.make(), 10);
    await expect(t.make().json(request, new AbortController().signal)).rejects.toBeInstanceOf(SpendRefused);
    expect(t.net.sent).toHaveBeenCalledTimes(BLOCK_ATTEMPTS);
    expect(await t.week()).toBe(WEEK_MICROS);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await t.budget.ensure()).toBe("open");
  });

  it("still refuses a call when the week is really used", async () => {
    const t = await call([{ afterMs: 10, cost: REAL }], { left: HELD - 1 });
    await expect(t.make().json(request, new AbortController().signal)).rejects.toBeInstanceOf(SpendRefused);
    expect(await t.budget.ensure()).toBe("week_used");
    expect(t.net.sent).not.toHaveBeenCalled();
  });

  it("never counts less than was billed over many interruptions", async () => {
    const costs = [REAL, null, 0.0063, null, 0.0004];
    const t = await call(costs.map((cost) => ({ afterMs: 400, cost })));
    for (let i = 0; i < costs.length; i++) {
      await stopAfter(t.make(), 50);
      await vi.advanceTimersByTimeAsync(400);
    }
    const billed = costs.reduce<number>((sum, cost) => sum + (cost ?? REAL), 0);
    const total = await t.counted();
    expect(total).toBeGreaterThanOrEqual(usdToMicros(billed, t.config));
    expect(total).toBeLessThan(costs.length * HELD / 2);
  });
});

describe("requests that do not wait for a late cost", () => {
  it("ends a typed chat request at the stop and counts the estimate", async () => {
    const t = await call([{ afterMs: 2_000, cost: REAL }]);
    await stopAfter(t.make({ budgetKey: undefined, callId: null }), 100);
    await vi.advanceTimersByTimeAsync(0);
    const row = t.store.rows().at(-1)!;
    expect(row).toMatchObject({ settled: true, cost: usdToMicros(stoppedCostUsd(t.net.bodies[0])!, t.config) });
    expect(row.cost!).toBeLessThan(usdToMicros(RESERVE_USD.model, t.config));
  });
});

const openRouterStream = (wordsMs: number, bill: { ms: number; cost: number } | null, ends: number | null) => vi.fn(async (_url: unknown, init?: RequestInit) => new Response(new ReadableStream({
  start(c) {
    const line = (text: string) => { try { c.enqueue(new TextEncoder().encode(`${text}\n\n`)); } catch { } };
    const chunk = (choice: object, more: object = {}) => line(`data: ${JSON.stringify({ id: "gen-1798300000-AbCdEf", provider: "Azure", model: SONNET, object: "chat.completion.chunk", created: 1798300000, choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null, native_finish_reason: null, logprobs: null, ...choice }], ...more })}`);
    init?.signal?.addEventListener("abort", () => { try { c.error(new DOMException("aborted", "AbortError")); } catch { } }, { once: true });
    line(": OPENROUTER PROCESSING");
    const words = ["{\"ok\"", ":tr", "ue}"];
    words.forEach((content, i) => setTimeout(() => chunk({ delta: { role: "assistant", content } }), (wordsMs * (i + 1)) / words.length));
    setTimeout(() => chunk({ finish_reason: "stop", native_finish_reason: "end_turn" }), wordsMs);
    if (bill) setTimeout(() => chunk({}, { usage: { prompt_tokens: 8241, completion_tokens: 259, total_tokens: 8500, cost: bill.cost, is_byok: false, prompt_tokens_details: { cached_tokens: 7000 } } }), bill.ms);
    if (ends !== null) setTimeout(() => { try { line("data: [DONE]"); c.close(); } catch { } }, ends);
  },
}), { status: 200, headers: { "content-type": "text/event-stream" } })) as unknown as typeof globalThis.fetch;

describe("an OpenRouter stream whose bill comes in its last event", () => {
  const bill = usdToMicros(REAL, spendConfig({}));
  const cases = [
    ["with the end of the dropped answer", 2_000, { ms: 2_010, cost: REAL }, 2_020, bill],
    ["seconds after the words", 2_000, { ms: 5_500, cost: REAL }, 5_510, bill],
    ["never, and the stream ends", 2_000, null, 2_020, null],
    ["never, and the stream stays open", 2_000, null, null, null],
    ["after Maya stopped waiting", 2_000, { ms: 9_500, cost: REAL }, 9_510, null],
  ] as const;

  it.each(cases)("counts a live answer the child cut off when the bill comes %s", async (_name, words, sent, ends, expected) => {
    const t = await call([{ afterMs: 0, cost: null }]);
    const fetch = openRouterStream(words, sent, ends);
    const ai = meteredAi((hooks) => openRouterClient({ apiKey: "k", model: SONNET, ...hooks }), { ledger: t.ledger, charge: child, callId: voice.id, budgetKey: voice.budgetKey, newId: () => "00000000-0000-4000-8000-999999999999" }, "model", fetch);
    await stopAfter(ai, 1_000, { onText: () => {} });
    const drained = t.budget.drained();
    await vi.advanceTimersByTimeAsync(STOPPED_BILL_MS);
    await drained;
    const [[, init]] = vi.mocked(fetch).mock.calls;
    expect(await t.week()).toBe(expected ?? usdToMicros(stoppedCostUsd(init!.body)!, t.config));
    expect(await t.week()).toBeGreaterThanOrEqual(bill);
    expect(await t.week()).toBeLessThan(HELD);
    expect(t.store.rows().every((r) => r.settled)).toBe(true);
  });

  it.each(cases)("counts a thrown-away prepared answer when the bill comes %s", async (_name, words, sent, ends, expected) => {
    const t = await call([{ afterMs: 0, cost: null }]);
    const fetch = openRouterStream(words, sent, ends);
    const handle = t.budget.seam.take("speculative")!;
    const ai = preparedAi((hooks) => openRouterClient({ apiKey: "k", model: SONNET, ...hooks }), t.budget, handle, fetch);
    const model = { id: SONNET, promptVersion: "t", output: 3, propose: (_brief, signal, onText, onCost) => ai.json({ ...request, onText: onText ?? (() => {}), onCost }, signal) } as MayaModel;
    const cache = preparedReplies(model, t.budget.seam, () => Date.now());
    cache.start("k", {} as TurnBrief, { text: "6", reason: "interim" }, handle);
    await vi.advanceTimersByTimeAsync(1_000);
    cache.discard(cache.get("k")!, "not_plain", 0);
    const drained = t.budget.drained();
    await vi.advanceTimersByTimeAsync(PREPARE_LIMIT_MS + PREPARE_STOP_GRACE_MS);
    await drained;
    const [[, init]] = vi.mocked(fetch).mock.calls;
    expect(await t.week()).toBe(expected ?? usdToMicros(stoppedCostUsd(init!.body)!, t.config));
    expect(await t.week()).toBeGreaterThanOrEqual(bill);
    expect(await t.week()).toBeLessThan(HELD);
  });
});
