import { afterEach, describe, expect, it, vi } from "vitest";
import { composeAiObservers, observeAiCall, setAiObserver, type AiObserver } from "@/lib/ai-observe";
import { braintrustConfig, createMayaTracer, mayaTraceEnvironment, mayaTracerFromEnv, NOOP_TRACER, sampleRateOf, type BraintrustEvent, type BraintrustTarget, type BraintrustTransport, type TracerOptions } from "@/lib/maya-braintrust";
import { braintrustHttpTransport } from "@/lib/maya-braintrust-http";

// Maya's Braintrust traces with an in-memory sink: no network, no key.

function memorySink(fail?: () => Promise<void>) {
  const sent: { target: BraintrustTarget; events: BraintrustEvent[] }[] = [];
  const transport: BraintrustTransport = {
    insert: async (target, events) => {
      if (fail) await fail();
      sent.push({ target, events: [...events] });
    },
  };
  const events = () => sent.flatMap((s) => s.events);
  return { sent, transport, events };
}

function tracer(options: Partial<TracerOptions> & { transport: BraintrustTransport }) {
  let id = 0;
  let clock = 1_000_000;
  return createMayaTracer({ environment: "preview", newId: () => `s${++id}`, now: () => (clock += 10), flushDelayMs: 60_000, log: () => {}, ...options });
}

const named = (events: BraintrustEvent[], name: string) => events.filter((e) => e.span_attributes.name === name);

afterEach(() => { setAiObserver(null); vi.useRealTimers(); });

describe("the switch", () => {
  it("is off without the key or without the flag, and on with both", () => {
    expect(braintrustConfig({})).toBeNull();
    expect(braintrustConfig({ BRAINTRUST_API_KEY: "k-123456789" })).toBeNull();
    expect(braintrustConfig({ BRAINTRUST_MAYA_ENABLED: "1" })).toBeNull();
    expect(braintrustConfig({ BRAINTRUST_API_KEY: "k-123456789", BRAINTRUST_MAYA_ENABLED: "yes" })).toBeNull();
    expect(braintrustConfig({ BRAINTRUST_API_KEY: "k-123456789", BRAINTRUST_MAYA_ENABLED: "true" })).toEqual({ apiKey: "k-123456789", project: "maya", sampleRate: 1, environment: "local" });
    expect(braintrustConfig({ BRAINTRUST_API_KEY: "k", BRAINTRUST_MAYA_ENABLED: "1", BRAINTRUST_PROJECT: "maya-test", BRAINTRUST_SAMPLE_RATE: "0.25", VERCEL_ENV: "production" }))
      .toEqual({ apiKey: "k", project: "maya-test", sampleRate: 0.25, environment: "production" });
  });

  it("reads the sample rate and the environment", () => {
    expect([sampleRateOf(undefined), sampleRateOf(""), sampleRateOf("0"), sampleRateOf("0.5"), sampleRateOf("2"), sampleRateOf("x")]).toEqual([1, 1, 0, 0.5, 1, 1]);
    expect([mayaTraceEnvironment({ VERCEL_ENV: "preview" }), mayaTraceEnvironment({ MAYA_VOICE_MONITORING: "production" }), mayaTraceEnvironment({ VERCEL_ENV: "development" })]).toEqual(["preview", "production", "local"]);
  });

  it("off gives the no-op tracer: nothing queued, nothing sent, the request runs as before", async () => {
    const fetch = vi.fn();
    const t = mayaTracerFromEnv({}, { fetch });
    expect(t).toBe(NOOP_TRACER);
    const call = t.startCall({ callId: "c1", isTestFamily: false });
    expect(call.active).toBe(false);
    call.turn().step("maya.llm").end({ input: "x" });
    call.end();
    await expect(t.aiObserver()({ feature: "maya", model: "m", provider: "openrouter" }, async () => 7)).resolves.toBe(7);
    await t.flush();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("a call's trace", () => {
  it("is a root maya.call, its turns and their steps, with the environment and the test-family mark on the root", async () => {
    const sink = memorySink();
    const t = tracer({ transport: sink.transport });
    const call = t.startCall({ callId: "call-1", isTestFamily: true, channel: "voice", childName: "Iris" });
    const turn = call.turn({ input: { heard: "Iris says it is 7" } });
    for (const step of ["maya.llm", "maya.code_check", "maya.talk_review", "maya.math_review", "maya.repair", "maya.fallback", "maya.parent_note"] as const) turn.step(step).end();
    turn.step("maya.error").end({ error: new Error("the model refused") });
    turn.end({ output: { say: ["Well done, Iris."] } });
    call.end();
    await t.flush();
    const events = sink.events();
    expect(sink.sent.every((s) => s.target.kind === "project_logs")).toBe(true);
    const [root] = named(events, "maya.call");
    const [turnEvent] = named(events, "maya.turn");
    expect(root).toMatchObject({ span_id: root.root_span_id, tags: ["preview", "test_family"], metadata: { environment: "preview", is_test_family: true, call_id: "call-1", channel: "voice" } });
    expect(root.metadata).not.toHaveProperty("child_id");
    expect(root.metadata).not.toHaveProperty("parent_id");
    expect(root.span_parents).toBeUndefined();
    expect(turnEvent).toMatchObject({ root_span_id: root.span_id, span_parents: [root.span_id], input: { heard: "{name} says it is 7" }, output: { say: ["Well done, {name}."] } });
    expect(events).toHaveLength(10);
    for (const step of events.filter((e) => !["maya.call", "maya.turn"].includes(e.span_attributes.name))) expect(step.span_parents).toEqual([turnEvent.span_id]);
    expect(named(events, "maya.error")[0]).toMatchObject({ error: "the model refused", span_attributes: { type: "log", log_level: "error" } });
    expect(root.metrics!.end).toBeGreaterThan(root.metrics!.start);
    expect(JSON.stringify(events)).not.toContain("Iris");
  });

  it("an unsampled call records nothing", async () => {
    const sink = memorySink();
    const t = tracer({ transport: sink.transport, sampleRate: 0.5, random: () => 0.9 });
    const call = t.startCall({ callId: "c", isTestFamily: false });
    expect(call.active).toBe(false);
    call.turn().end();
    call.end();
    await t.flush();
    expect(sink.sent).toHaveLength(0);
  });

  it("a span ends once", async () => {
    const sink = memorySink();
    const t = tracer({ transport: sink.transport });
    const call = t.startCall({ callId: "c", isTestFamily: false });
    call.end();
    call.end();
    await t.flush();
    expect(sink.events()).toHaveLength(1);
  });
});

describe("the queue and the flush", () => {
  it("drops the oldest event when full, and counts it", async () => {
    const sink = memorySink();
    const t = tracer({ transport: sink.transport, maxQueue: 3 });
    for (let i = 0; i < 5; i++) t.startCall({ callId: `c${i}`, isTestFamily: false }).end();
    expect(t.dropped()).toBe(2);
    await t.flush();
    expect(sink.events().map((e) => e.metadata!.call_id)).toEqual(["c2", "c3", "c4"]);
  });

  it("sends in batches", async () => {
    const sink = memorySink();
    const t = tracer({ transport: sink.transport, batchSize: 2 });
    for (let i = 0; i < 5; i++) t.startCall({ callId: `c${i}`, isTestFamily: false }).end();
    await t.flush();
    expect(sink.sent.map((s) => s.events.length)).toEqual([2, 2, 1]);
  });

  it("a failed send never throws, is counted, and is logged once with no secret", async () => {
    const log = vi.fn();
    const sink = memorySink(async () => { throw new Error("HTTP 500 for Bearer sk-abcdefghijklmnopqrstuv"); });
    const t = tracer({ transport: sink.transport, log, batchSize: 1 });
    t.startCall({ callId: "a", isTestFamily: false }).end();
    t.startCall({ callId: "b", isTestFamily: false }).end();
    await expect(t.flush()).resolves.toBeUndefined();
    expect(t.dropped()).toBe(2);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).not.toContain("sk-abc");
  });

  it("stops at the hard time limit when the transport hangs", async () => {
    let aborted = false;
    const transport: BraintrustTransport = { insert: (_t, _e, signal) => new Promise<void>(() => { signal.addEventListener("abort", () => { aborted = true; }); }) };
    const t = createMayaTracer({ transport, environment: "local", flushTimeoutMs: 30, flushDelayMs: 60_000, log: () => {} });
    t.startCall({ callId: "a", isTestFamily: false }).end();
    const started = Date.now();
    await t.flush();
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(aborted).toBe(true);
    expect(t.dropped()).toBe(1);
  });

  it("flushes by itself after the delay, and hands the work to retain", async () => {
    vi.useFakeTimers();
    const sink = memorySink();
    const retained: Promise<void>[] = [];
    const t = tracer({ transport: sink.transport, flushDelayMs: 1_000, retain: (w) => retained.push(w) });
    t.startCall({ callId: "a", isTestFamily: false }).end();
    t.startCall({ callId: "b", isTestFamily: false }).end();
    expect(retained).toHaveLength(1);
    expect(sink.sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await retained[0];
    expect(sink.events()).toHaveLength(2);
  });
});

describe("the AI observer", () => {
  const maya = { feature: "maya", model: "anthropic/claude-sonnet-5.5", provider: "openrouter" };

  it("records a Maya request as maya.llm under the given turn: model, tokens and cost, never the prompt or answer", async () => {
    const sink = memorySink();
    const t = tracer({ transport: sink.transport });
    const call = t.startCall({ callId: "c", isTestFamily: false });
    const turn = call.turn();
    setAiObserver(t.aiObserver(() => turn));
    const answer = await observeAiCall(maya, async (onUsage) => { onUsage({ id: "g", inputTokens: 100, outputTokens: 20, costUsd: 0.004 }); return "the answer is 7, Iris"; });
    expect(answer).toBe("the answer is 7, Iris");
    turn.end();
    call.end();
    await t.flush();
    const [llm] = named(sink.events(), "maya.llm");
    expect(llm).toMatchObject({ span_parents: [turn.spanId], metadata: { feature: "maya", model: maya.model }, metrics: { prompt_tokens: 100, completion_tokens: 20, tokens: 120, cost_usd: 0.004 } });
    expect(llm.input).toBeUndefined();
    expect(llm.output).toBeUndefined();
  });

  it("a request outside a call is its own root with the environment; other products are ignored", async () => {
    const sink = memorySink();
    const t = tracer({ transport: sink.transport });
    const observer = t.aiObserver();
    await observer({ ...maya, feature: "maya_review" }, async () => 1);
    await observer({ ...maya, feature: "workbook" }, async () => 1);
    await t.flush();
    expect(sink.events()).toHaveLength(1);
    expect(sink.events()[0]).toMatchObject({ span_attributes: { name: "maya.llm" }, tags: ["preview"], metadata: { feature: "maya_review", environment: "preview", is_test_family: null } });
  });

  it("a failed request is rethrown unchanged and recorded as an error", async () => {
    const sink = memorySink();
    const t = tracer({ transport: sink.transport });
    const failure = new Error("time is up");
    await expect(t.aiObserver()(maya, async () => { throw failure; })).rejects.toBe(failure);
    await t.flush();
    expect(sink.events()[0]).toMatchObject({ error: "time is up", span_attributes: { log_level: "error" } });
  });

  it("composes with another observer: the request runs once and both get each usage reading", async () => {
    const sink = memorySink();
    const t = tracer({ transport: sink.transport });
    const seen: number[] = [];
    const other: AiObserver = (_call, run) => run((u) => { seen.push(u.inputTokens ?? 0); });
    const run = vi.fn(async (onUsage: (u: { id: string | null; inputTokens: number | null; outputTokens: number | null; costUsd: number | null }) => void) => { onUsage({ id: null, inputTokens: 5, outputTokens: 1, costUsd: null }); return "ok"; });
    setAiObserver(composeAiObservers(other, t.aiObserver()));
    await expect(observeAiCall(maya, run)).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([5]);
    await t.flush();
    expect(sink.events()[0].metrics).toMatchObject({ prompt_tokens: 5 });
  });
});

describe("the HTTP transport", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

  it("finds the project once, then inserts project logs and experiment rows", async () => {
    const calls: [string, unknown, string | null][] = [];
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push([String(url), JSON.parse(String(init!.body)), new Headers(init!.headers).get("authorization")]);
      if (String(url).endsWith("/v1/project")) return ok({ id: "p-1" });
      if (String(url).endsWith("/v1/experiment")) return ok({ id: "e-1" });
      return ok({ row_ids: ["r"] });
    });
    const transport = braintrustHttpTransport({ apiKey: "bt-key", project: "maya", fetch });
    const event = { id: "s", span_id: "s", root_span_id: "s", created: "2026-12-08T00:00:00.000Z", span_attributes: { name: "maya.call", type: "task" } };
    const signal = new AbortController().signal;
    await transport.insert({ kind: "project_logs" }, [event], signal);
    await transport.insert({ kind: "project_logs" }, [event], signal);
    await transport.insert({ kind: "experiment", name: "run-1" }, [event], signal);
    expect(calls.map((c) => c[0])).toEqual([
      "https://api.braintrust.dev/v1/project", "https://api.braintrust.dev/v1/project_logs/p-1/insert", "https://api.braintrust.dev/v1/project_logs/p-1/insert",
      "https://api.braintrust.dev/v1/experiment", "https://api.braintrust.dev/v1/experiment/e-1/insert",
    ]);
    expect(calls[0][1]).toEqual({ name: "maya" });
    expect(calls[3][1]).toEqual({ project_id: "p-1", name: "run-1" });
    expect(calls[1][1]).toEqual({ events: [event] });
    expect(calls.every((c) => c[2] === "Bearer bt-key")).toBe(true);
  });

  it("an HTTP error names the status, never the key, and the project lookup is tried again", async () => {
    let n = 0;
    const fetch = vi.fn(async () => (n++ === 0 ? new Response("no", { status: 401 }) : ok({ id: "p-1" })));
    const transport = braintrustHttpTransport({ apiKey: "bt-secret-key", project: "maya", fetch });
    const signal = new AbortController().signal;
    const failed = await transport.insert({ kind: "project_logs" }, [], signal).catch((e: Error) => e.message);
    expect(failed).toBe("braintrust project: HTTP 401");
    await transport.insert({ kind: "project_logs" }, [], signal);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
